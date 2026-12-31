import { and, asc, eq, gte, inArray, isNull, lt, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS } from "../../../shared/attachments";
import { LIST_PAGE } from "../../../shared/list-pages";
import type { MarketingEventRow, marketingEventsFilterSchema } from "../../../shared/marketing-events";
import { addLocalDays, BUSINESS_TIME_ZONE, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { supabaseStorageTarget } from "../../attachments/s3";
import { fileStorage } from "../../attachments/storage";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { attachments, canvaDesigns, events, eventTimelineEntries, kitchenMenuLines, kitchenMenus, venues } from "../../db/schema";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { visibleEvents } from "../events/events";
import type { z } from "zod";
import { tabKept } from "../events/event-tabs";

// Marketing › Events: the events flagged "Show on Marketing ›
// Events", each with its poster, its kitchen menu's dish count, its timeline
// entries and the Canva designs tagged with it. Read with marketing.read; the
// viewer's event scope still applies (visibleEvents).

type Filter = z.output<typeof marketingEventsFilterSchema>;
type Env = Partial<Bindings>;

// The day and time of day in New York ("2026-12-11 19:00"), read from the database
// as working it out here for every row costs far more.
const wallTime = (at: AnyColumn) => sql<string>`to_char(${at} at time zone ${sql.raw(`'${BUSINESS_TIME_ZONE}'`)}, 'YYYY-MM-DD HH24:MI')`;

// A row with everything it shows, in one statement.
const eventRows = (db: Db, actor: Actor, filter: Filter, when: SQL | undefined) =>
  db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      starts: wallTime(events.startsAt),
      ends: sql<string | null>`${wallTime(events.endsAt)}`,
      status: events.status,
      internal: events.internal,
      venueId: events.venueId,
      venueName: venues.name,
      address: events.address,
      guestCount: events.guestCount,
      poster: { id: attachments.id, fileName: attachments.fileName, variants: attachments.variants },
      menuId: kitchenMenus.id,
      dishes: sql<number>`(select count(*) from ${kitchenMenuLines} where ${kitchenMenuLines.menuId} = ${kitchenMenus.id} and ${kitchenMenuLines.archivedAt} is null)`.mapWith(Number),
      entries: sql<number>`(select count(*) from ${eventTimelineEntries} where ${eventTimelineEntries.eventId} = ${events.id} and ${eventTimelineEntries.archivedAt} is null)`.mapWith(Number),
      designs: sql<number>`(select count(*) from ${canvaDesigns} where ${canvaDesigns.eventId} = ${events.id} and ${canvaDesigns.archivedAt} is null)`.mapWith(Number),
      updatedAt: events.updatedAt,
    })
    .from(events)
    .leftJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(attachments, and(eq(attachments.id, events.posterAttachmentId), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
    .leftJoin(kitchenMenus, and(eq(kitchenMenus.eventId, events.id), isNull(kitchenMenus.archivedAt), tabKept(events.id, "food")))
    .where(
      and(
        visibleEvents(actor),
        eq(events.marketing, true),
        isNull(events.archivedAt),
        when,
        filter.statuses?.length ? inArray(events.status, filter.statuses) : undefined,
        filter.internal === "hidden" ? eq(events.internal, false) : filter.internal === "only" ? eq(events.internal, true) : undefined,
        filter.from ? gte(events.startsAt, businessTimeToUtc(filter.from, "00:00")) : undefined,
        filter.to ? lt(events.startsAt, businessTimeToUtc(addLocalDays(filter.to, 1), "00:00")) : undefined,
      ),
    );
type Row = Awaited<ReturnType<typeof eventRows>>[number];
const todayStart = (now: Date) => businessTimeToUtc(utcToBusinessTime(now).date, "00:00");

// Every coming event, from today on, the soonest first.
export async function listComingMarketingEvents(db: Db, actor: Actor, env: Env, filter: Filter, now = new Date()): Promise<MarketingEventRow[]> {
  const rows = await eventRows(db, actor, filter, gte(events.startsAt, todayStart(now))).orderBy(asc(events.startsAt), asc(events.id));
  return toRows(env, rows, now);
}

// A page of the past events, the most recent first.
export async function listPastMarketingEvents(
  db: Db, actor: Actor, env: Env, filter: Filter, request: PageRequest = {}, now = new Date(),
): Promise<Page<MarketingEventRow>> {
  const list = keyset<Row>([
    { column: events.startsAt, type: "timestamp", desc: true, of: (row) => row.startsAt },
    { column: events.id, type: "uuid", of: (row) => row.id },
  ], request, LIST_PAGE.pastMarketingEvents);
  const rows = await eventRows(db, actor, filter, and(lt(events.startsAt, todayStart(now)), list.where)).orderBy(...list.orderBy).limit(list.limit);
  return list.page(rows, (kept) => toRows(env, kept, now));
}

function toRows(env: Env, rows: Row[], now: Date): Promise<MarketingEventRow[]> {
  // Without file storage (a test database) the poster is named but has no link.
  const storage = supabaseStorageTarget(env) ? fileStorage(env) : null;
  const urlsExpireAt = new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString();
  // A row gets one link at most: the smallest size of a photo. A document shows
  // as a file icon, which needs none.
  const posterOf = async (poster: Row["poster"]): Promise<MarketingEventRow["poster"]> => {
    if (!poster) return null;
    const { id, fileName, variants } = poster;
    const kind = variants.some((variant) => variant.name === "original") ? "document" : "photo";
    const shown = kind === "photo" ? variants.find((variant) => variant.name === "thumb") ?? variants.find((variant) => variant.name === "display") : undefined;
    const url = shown && storage ? await storage.downloadUrl(shown.key, DOWNLOAD_URL_SECONDS, now) : null;
    return { attachmentId: id, kind, url, urlsExpireAt: url ? urlsExpireAt : null, fileName };
  };
  return Promise.all(rows.map(async (event): Promise<MarketingEventRow> => {
    const [date, startTime] = event.starts.split(" ");
    return {
      id: event.id,
      title: event.title,
      date,
      startTime,
      endTime: event.ends?.split(" ")[1] ?? null,
      status: event.status,
      internal: event.internal,
      venue: event.venueId ? { id: event.venueId, name: event.venueName ?? "" } : null,
      address: event.address,
      guestCount: event.guestCount,
      poster: await posterOf(event.poster),
      menuDishes: event.menuId ? event.dishes : null,
      scheduleCount: event.entries,
      designCount: event.designs,
      updatedAt: event.updatedAt.toISOString(),
    };
  }));
}
