import { and, asc, count, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { BeoListQuery, BeoListRow } from "../../../shared/beo-list";
import { businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { attachments, beos, events, users } from "../../db/schema";
import { stopAt, type Limited } from "../core/paging";
import { visibleEvents } from "../events/events";

// The BEOs tab: the BEO of every event the viewer may open
// (visibleEvents), newest event last for Upcoming and All and first for Past.
// Upcoming starts today in New York time.

// A guard against an unbounded response; far more than a season of events. All
// keeps the newest events, which New BEO and the BEO file import look for.
const MAX_ROWS = 500;

// The BEOs the person may open.
const openBeos = (actor: Actor) => and(isNull(beos.archivedAt), isNull(events.archivedAt), visibleEvents(actor));

export async function countBeos(db: DbLike, actor: Actor): Promise<number> {
  const [row] = await db.select({ count: count() }).from(beos).innerJoin(events, eq(events.id, beos.eventId)).where(openBeos(actor));
  return row.count;
}

export async function listBeos(
  db: DbLike,
  actor: Actor,
  query: BeoListQuery,
  now = new Date(),
): Promise<Limited<BeoListRow>> {
  const today = businessTimeToUtc(utcToBusinessTime(now).date, "00:00");
  const latestFirst = query.when !== "upcoming";
  const { rows, more } = stopAt(await db
    .select({
      id: beos.id,
      updatedAt: beos.updatedAt,
      updatedBy: beos.updatedBy,
      eventId: events.id,
      eventTitle: events.title,
      eventStatus: events.status,
      startsAt: events.startsAt,
      guestCount: events.guestCount,
      ownerId: events.assignedSalespersonId,
    })
    .from(beos)
    .innerJoin(events, eq(events.id, beos.eventId))
    .where(
      and(
        openBeos(actor),
        query.when === "upcoming" ? gte(events.startsAt, today) : undefined,
        query.when === "past" ? lt(events.startsAt, today) : undefined,
        query.owner ? eq(events.assignedSalespersonId, query.owner) : undefined,
      ),
    )
    .orderBy(latestFirst ? desc(events.startsAt) : asc(events.startsAt), query.when === "all" ? desc(beos.id) : asc(beos.id))
    .limit(MAX_ROWS + 1), MAX_ROWS);
  if (!rows.length) return { rows: [], more };
  // All is listed earliest first, though the BEOs it leaves out are the oldest.
  if (query.when === "all") rows.reverse();

  const userIds = [
    ...new Set(rows.flatMap((row) => [row.ownerId, row.updatedBy]).filter((id): id is string => Boolean(id))),
  ];
  const people = userIds.length
    ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, userIds))
    : [];
  // A user without a name shows as their email, as on the roster.
  const names = new Map(people.map((person) => [person.id, person.name || person.email]));
  const person = (id: string | null) => (id && names.has(id) ? { id, name: names.get(id)! } : null);

  // The PDF each BEO keeps in Documents (document id = event id), the newest ready one.
  const pdfs = await db
    .select({
      documentId: attachments.documentId,
      displayName: attachments.displayName,
      fileName: attachments.fileName,
      versionNumber: attachments.versionNumber,
    })
    .from(attachments)
    .where(
      and(
        eq(attachments.docType, "beo"),
        eq(attachments.status, "ready"),
        isNull(attachments.archivedAt),
        inArray(attachments.documentId, rows.map((row) => row.eventId)),
      ),
    )
    .orderBy(desc(attachments.versionNumber));
  const pdfByEvent = new Map<string, { documentId: string; name: string }>();
  for (const pdf of pdfs)
    if (pdf.documentId && !pdfByEvent.has(pdf.documentId))
      pdfByEvent.set(pdf.documentId, { documentId: pdf.documentId, name: pdf.displayName ?? pdf.fileName });

  return { more, rows: rows.map((row) => ({
    id: row.id,
    eventId: row.eventId,
    eventTitle: row.eventTitle,
    eventStatus: row.eventStatus,
    eventStartsAt: row.startsAt.toISOString(),
    guestCount: row.guestCount,
    owner: person(row.ownerId),
    lastEditedBy: person(row.updatedBy),
    updatedAt: row.updatedAt.toISOString(),
    pdf: pdfByEvent.get(row.eventId) ?? null,
  })) };
}
