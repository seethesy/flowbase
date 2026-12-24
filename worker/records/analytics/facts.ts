import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Facts } from "../../../shared/analytics";
import { bookedEventStatuses } from "../../../shared/core-records";
import type { DateRange } from "../../../shared/report-periods";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { eventCostLines, eventFinancials, events, leads, leadStatusHistory } from "../../db/schema";
import { eventRevenueCents, leadRevenueCents } from "../sales/event-revenue";

// The records behind every business figure, one row per event or booking with
// what the figures read of it. Totals are worked out from these rows by
// shared/analytics.ts, so a report that needs event money asks for a figure and
// never adds up its own.

const dayStart = (date: string) => businessTimeToUtc(date, "00:00").toISOString();
// A New York day starts and ends at New York midnight.
export const during = (instant: SQL | typeof events.startsAt | typeof leads.receivedAt, { from, to }: DateRange) =>
  sql`(${instant} >= ${dayStart(from)}::timestamptz and ${instant} < ${dayStart(addLocalDays(to, 1))}::timestamptz)`;

// Null with nothing entered.
const costCents = sql<number | null>`(select sum(c.amount_cents)::float8 from ${eventCostLines} c
  where c.event_id = ${events.id} and c.archived_at is null)`.mapWith(Number);

// Confirmed and Finished events whose date falls in the range, and the ones
// with no date yet, which fall in none.
export async function eventFacts(db: DbLike, range: DateRange, where?: SQL): Promise<Pick<Facts, "events" | "undated">> {
  const rows = await db.select({
    startsAt: events.startsAt,
    dateTbd: events.dateTbd,
    eventType: events.eventType,
    status: events.status,
    revenueCents: eventRevenueCents,
    costCents,
    costsComplete: eventFinancials.costsComplete,
  }).from(events)
    .leftJoin(eventFinancials, eq(eventFinancials.eventId, events.id))
    .where(and(
      isNull(events.archivedAt),
      eq(events.internal, false),
      inArray(events.status, [...bookedEventStatuses]),
      or(events.dateTbd, during(events.startsAt, range)),
      where,
    ));
  return {
    events: rows.filter((row) => !row.dateTbd).map((row) => ({
      date: utcToBusinessTime(row.startsAt).date,
      eventType: row.eventType,
      finished: row.status === "finished",
      revenueCents: row.revenueCents,
      costCents: row.costCents ?? (row.costsComplete ? 0 : null),
      costsComplete: row.costsComplete ?? false,
    })),
    undated: rows.filter((row) => row.dateTbd).map((row) => ({ eventType: row.eventType, finished: row.status === "finished" })),
  };
}

// Whether a row `h` of a lead's status history is a move made since it arrived.
// An import adds a past record and sets its status in one change: as the lead's
// first status, or as a move at the very instant it arrived. Neither is a day
// anything happened on.
export const movedSince = sql`(h.from_status is not null and not exists (select 1 from ${leadStatusHistory} a
  where a.lead_id = h.lead_id and a.from_status is null and a.created_at = h.created_at))`;

// When a lead was first booked: the first time it moved to Closed. The day an
// import added one already Closed is not the day it was booked: that one takes
// the day its event's contract was signed, else its booking day isn't known.
export const bookedAt = sql<Date | null>`coalesce((select min(h.created_at) from ${leadStatusHistory} h
  where h.lead_id = ${leads.id} and h.to_status = 'closed' and ${movedSince}), ${events.bookedAt})`.mapWith(leadStatusHistory.createdAt);

// Booked now: Closed, with an event that is neither canceled, deleted nor internal.
export const stillBooked = and(
  eq(leads.status, "closed"),
  isNull(leads.archivedAt),
  or(isNull(events.id), and(isNull(events.archivedAt), eq(events.internal, false), ne(events.status, "canceled"))),
);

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
    .where(and(stillBooked, or(sql`${bookedAt} is null`, during(bookedAt, range)), where));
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
