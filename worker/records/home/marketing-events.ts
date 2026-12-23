import { and, asc, count, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { MarketingEventRow, marketingEventsFilterSchema } from "../../../shared/marketing-events";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { toAttachment } from "../../attachments/records";
import { supabaseStorageTarget } from "../../attachments/s3";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { attachments, canvaDesigns, events, eventTimelineEntries, kitchenMenuLines, kitchenMenus, venues } from "../../db/schema";
import { visibleEvents } from "../events/events";
import type { z } from "zod";
import { tabKept } from "../events/event-tabs";

// Marketing › Events: the events flagged "Show on Marketing ›
// Events", each with its poster, its kitchen menu's dish count, its timeline
// entries and the Canva designs tagged with it. Read with marketing.read; the
// viewer's event scope still applies (visibleEvents).

type Filter = z.output<typeof marketingEventsFilterSchema>;

export async function listMarketingEvents(db: Db, actor: Actor, env: Partial<Bindings>, filter: Filter, now = new Date()): Promise<MarketingEventRow[]> {
  const todayStart = businessTimeToUtc(utcToBusinessTime(now).date, "00:00");
  const rows = await db
    .select({ event: events, venueName: venues.name })
    .from(events)
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(
      and(
        visibleEvents(actor),
        eq(events.marketing, true),
        isNull(events.archivedAt),
        filter.past ? lt(events.startsAt, todayStart) : gte(events.startsAt, todayStart),
        filter.statuses?.length ? inArray(events.status, filter.statuses) : undefined,
        filter.internal === "hidden" ? eq(events.internal, false) : filter.internal === "only" ? eq(events.internal, true) : undefined,
        filter.from ? gte(events.startsAt, businessTimeToUtc(filter.from, "00:00")) : undefined,
        filter.to ? lt(events.startsAt, businessTimeToUtc(addLocalDays(filter.to, 1), "00:00")) : undefined,
      ),
    )
    // Upcoming: soonest first. Past: the most recent first.
    .orderBy(filter.past ? desc(events.startsAt) : asc(events.startsAt), asc(events.id));
  if (!rows.length) return [];
  const ids = rows.map(({ event }) => event.id);
  const posterIds = rows.map(({ event }) => event.posterAttachmentId).filter((id): id is string => Boolean(id));
  const [posters, menus, schedule, designs] = await Promise.all([
    posterIds.length
      ? db.select().from(attachments).where(and(inArray(attachments.id, posterIds), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
      : [],
    db
      .select({ eventId: kitchenMenus.eventId, dishes: count(kitchenMenuLines.id) })
      .from(kitchenMenus)
      .leftJoin(kitchenMenuLines, and(eq(kitchenMenuLines.menuId, kitchenMenus.id), isNull(kitchenMenuLines.archivedAt)))
      .where(and(inArray(kitchenMenus.eventId, ids), isNull(kitchenMenus.archivedAt), tabKept(kitchenMenus.eventId, "food")))
      .groupBy(kitchenMenus.eventId),
    db
      .select({ eventId: eventTimelineEntries.eventId, entries: count() })
      .from(eventTimelineEntries)
      .where(and(inArray(eventTimelineEntries.eventId, ids), isNull(eventTimelineEntries.archivedAt)))
      .groupBy(eventTimelineEntries.eventId),
    db
      .select({ eventId: canvaDesigns.eventId, designs: count() })
      .from(canvaDesigns)
      .where(and(inArray(canvaDesigns.eventId, ids), isNull(canvaDesigns.archivedAt)))
      .groupBy(canvaDesigns.eventId),
  ]);
  const posterById = new Map(posters.map((row) => [row.id, row]));
  // Without file storage (a test database) the poster is named but has no link.
  const signed = supabaseStorageTarget(env) !== null;
  const menuByEvent = new Map(menus.map((row) => [row.eventId, Number(row.dishes)]));
  const scheduleByEvent = new Map(schedule.map((row) => [row.eventId, Number(row.entries)]));
  const designsByEvent = new Map(designs.map((row) => [row.eventId, Number(row.designs)]));
  return Promise.all(rows.map(async ({ event, venueName }): Promise<MarketingEventRow> => {
    const start = utcToBusinessTime(event.startsAt);
    const posterRow = event.posterAttachmentId ? posterById.get(event.posterAttachmentId) : undefined;
    const poster = posterRow && signed ? await toAttachment(posterRow, env, now) : null;
    const url = poster ? poster.urls.thumb ?? poster.urls.display ?? poster.urls.original ?? null : null;
    const posterKind = posterRow?.variants.some((variant) => variant.name === "original") ? "document" : "photo";
    return {
      id: event.id,
      title: event.title,
      date: start.date,
      startTime: start.time,
      endTime: event.endsAt ? utcToBusinessTime(event.endsAt).time : null,
      status: event.status,
      internal: event.internal,
      venue: event.venueId ? { id: event.venueId, name: venueName ?? "" } : null,
      address: event.address,
      guestCount: event.guestCount,
      poster: posterRow ? { attachmentId: posterRow.id, kind: posterKind, url, fileName: posterRow.fileName } : null,
      menuDishes: menuByEvent.get(event.id) ?? null,
      scheduleCount: scheduleByEvent.get(event.id) ?? 0,
      designCount: designsByEvent.get(event.id) ?? 0,
      updatedAt: event.updatedAt.toISOString(),
    };
  }));
}
