import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Facts } from "../../../shared/analytics";
import { datedFacts, type BookedEvent } from "../../../shared/analytics-clients";
import { datedBookings, type BookedLead, type ReceivedLead } from "../../../shared/analytics-partners";
import { bookedEventStatuses } from "../../../shared/core-records";
import { isOpenLeadStatus } from "../../../shared/leads";
import type { DateRange } from "../../../shared/report-periods";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { clients, eventCostLines, eventFinancials, events, leads, leadStatusHistory, venues } from "../../db/schema";
import { leadTitle } from "../leads/lead-columns";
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

// In a query on `events`: one a booking still stands on.
const stillOn = and(isNull(events.archivedAt), eq(events.internal, false), ne(events.status, "canceled"))!;

// Booked now: Closed, with an event that is neither canceled, deleted nor internal.
export const stillBooked = and(eq(leads.status, "closed"), isNull(leads.archivedAt), or(isNull(events.id), stillOn));

// The leads booked in the range and still booked: Closed now, each counted once,
// on the day it was first booked. A lead that reopened and was lost is no
// booking; one that closed again keeps its first day. The ones whose booking day
// isn't known fall in no range and come too, unless `undated` is off. `where`
// narrows the leads (a salesperson's own). With what reports group them by.
export async function bookedLeads(db: DbLike, range: DateRange, where?: SQL, { undated = true } = {}): Promise<BookedLead[]> {
  const rows = await db.select({
    id: leads.id,
    name: leads.name,
    eventName: leads.eventName,
    bookedAt,
    leadType: leads.eventType,
    source: leads.source,
    event: { id: events.id, title: events.title, eventType: events.eventType },
    venue: { id: venues.id, name: venues.name },
    valueCents: leadRevenueCents,
  }).from(leads)
    .leftJoin(events, eq(events.leadId, leads.id))
    .leftJoin(eventFinancials, eq(eventFinancials.eventId, events.id))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(stillBooked, undated ? or(sql`${bookedAt} is null`, during(bookedAt, range)) : during(bookedAt, range), where));
  return rows.map((row) => ({
    id: row.id,
    name: leadTitle(row.eventName, row.name),
    date: row.bookedAt ? utcToBusinessTime(row.bookedAt).date : null,
    // The event's type once it has one, else the lead's.
    eventType: row.event?.eventType || row.leadType,
    valueCents: row.valueCents,
    event: row.event && { id: row.event.id, title: row.event.title },
    venue: row.venue,
    source: row.source,
  }));
}

export async function bookingFacts(db: DbLike, range: DateRange, where?: SQL, options?: { undated?: boolean }): Promise<Pick<Facts, "bookings" | "undatedBookings">> {
  return datedBookings(await bookedLeads(db, range, where, options));
}

// The leads that came in during the range, and where each stands today. A lead
// whose event is internal is no lead; one that was booked and whose event was
// then canceled or archived is no booking, and wasn't lost either.
export async function receivedLeads(db: DbLike, range: DateRange, where?: SQL): Promise<ReceivedLead[]> {
  const rows = await db.select({
    id: leads.id,
    name: leads.name,
    eventName: leads.eventName,
    receivedAt: leads.receivedAt,
    leadType: leads.eventType,
    eventType: events.eventType,
    source: leads.source,
    status: leads.status,
    booked: sql<boolean>`(${leads.status} = 'closed' and (${events.id} is null or ${stillOn}))`,
  }).from(leads)
    .leftJoin(events, eq(events.leadId, leads.id))
    .where(and(
      isNull(leads.archivedAt),
      or(isNull(events.id), eq(events.internal, false)),
      during(leads.receivedAt, range),
      where,
    ));
  return rows.map((row) => ({
    id: row.id,
    name: leadTitle(row.eventName, row.name),
    date: utcToBusinessTime(row.receivedAt).date,
    eventType: row.eventType || row.leadType,
    source: row.source,
    outcome: isOpenLeadStatus(row.status) ? "open" : row.status === "lost" ? "lost" : row.booked ? "booked" : "canceled",
  }));
}
