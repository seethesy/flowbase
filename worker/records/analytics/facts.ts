import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Facts } from "../../../shared/analytics";
import { datedFacts, type BookedEvent } from "../../../shared/analytics-clients";
import { bookedEventStatuses } from "../../../shared/core-records";
import type { DateRange } from "../../../shared/report-periods";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { clients, eventCostLines, eventFinancials, events, leads, leadStatusHistory, venues } from "../../db/schema";
import { eventRevenueCents, leadRevenueCents } from "../sales/event-revenue";

// The records behind every business figure, one row per event or booking with
// what the figures read of it. Totals are worked out from these rows by
// shared/analytics.ts, so a report that needs event money asks for a figure and
// never adds up its own.

const start = (date: string) => businessTimeToUtc(date, "00:00").toISOString();
// A New York day starts and ends at New York midnight.
const during = (instant: SQL | typeof events.startsAt, { from, to }: DateRange) =>
  sql`(${instant} >= ${start(from)}::timestamptz and ${instant} < ${start(addLocalDays(to, 1))}::timestamptz)`;

// Null with nothing entered.
const costCents = sql<number | null>`(select sum(c.amount_cents)::float8 from ${eventCostLines} c
  where c.event_id = ${events.id} and c.archived_at is null)`.mapWith(Number);

// When a lead was first booked: the first time it moved to Closed. One that
// started out Closed (an imported past record) never moved there, and the day it
// was imported is not the day it was booked: it takes the day its event's
// contract was signed, else its booking day isn't known.
const bookedAt = sql<Date | null>`coalesce((select min(h.created_at) from ${leadStatusHistory} h
  where h.lead_id = ${leads.id} and h.to_status = 'closed' and h.from_status is not null), ${events.bookedAt})`.mapWith(leadStatusHistory.createdAt);

// Confirmed and Finished events with what a report groups them by: the ones whose
// date falls in the range, and the ones with no date yet, which fall in none.
// With no range, every one of them.
export async function bookedEvents(db: DbLike, range: DateRange | null, where?: SQL): Promise<BookedEvent[]> {
  const rows = await db.select({
    id: events.id,
    title: events.title,
    startsAt: events.startsAt,
    dateTbd: events.dateTbd,
    eventType: events.eventType,
    status: events.status,
    revenueCents: eventRevenueCents,
    costCents,
    costsComplete: eventFinancials.costsComplete,
    client: { id: clients.id, name: clients.name },
    venue: { id: venues.id, name: venues.name },
    source: leads.source,
    bookedAt,
  }).from(events)
    .leftJoin(eventFinancials, eq(eventFinancials.eventId, events.id))
    .leftJoin(clients, eq(clients.id, events.clientId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(leads, eq(leads.id, events.leadId))
    .where(and(
      isNull(events.archivedAt),
      eq(events.internal, false),
      inArray(events.status, [...bookedEventStatuses]),
      range ? or(events.dateTbd, during(events.startsAt, range)) : undefined,
      where,
    ));
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    date: row.dateTbd ? null : utcToBusinessTime(row.startsAt).date,
    eventType: row.eventType,
    finished: row.status === "finished",
    revenueCents: row.revenueCents,
    costCents: row.costCents ?? (row.costsComplete ? 0 : null),
    costsComplete: row.costsComplete ?? false,
    client: row.client,
    venue: row.venue,
    source: row.source ?? "",
    bookedOn: row.bookedAt ? utcToBusinessTime(row.bookedAt).date : null,
  }));
}

export const eventFacts = async (db: DbLike, range: DateRange, where?: SQL): Promise<Pick<Facts, "events" | "undated">> =>
  datedFacts(await bookedEvents(db, range, where));

// The leads booked in the range and still booked: Closed now, each counted once,
// on the day it was first booked. A lead that reopened and was lost is no
// booking; one that closed again keeps its first day. The ones whose booking day
// isn't known fall in no range. `where` narrows the leads (a salesperson's own).
export async function bookingFacts(db: DbLike, range: DateRange, where?: SQL): Promise<Pick<Facts, "bookings" | "undatedBookings">> {
  const rows = await db.select({
    bookedAt,
    leadType: leads.eventType,
    eventType: events.eventType,
    valueCents: leadRevenueCents,
  }).from(leads)
    .leftJoin(events, eq(events.leadId, leads.id))
    .leftJoin(eventFinancials, eq(eventFinancials.eventId, events.id))
    .where(and(
      eq(leads.status, "closed"),
      isNull(leads.archivedAt),
      or(isNull(events.id), and(isNull(events.archivedAt), eq(events.internal, false), ne(events.status, "canceled"))),
      or(sql`${bookedAt} is null`, during(bookedAt, range)),
      where,
    ));
  const bookings: Facts["bookings"][number][] = [];
  const undatedBookings: Facts["undatedBookings"][number][] = [];
  for (const row of rows) {
    // The event's type once it has one, else the lead's.
    const eventType = row.eventType || row.leadType;
    if (row.bookedAt) bookings.push({ date: utcToBusinessTime(row.bookedAt).date, eventType, valueCents: row.valueCents });
    else undatedBookings.push({ eventType });
  }
  return { bookings, undatedBookings };
}
