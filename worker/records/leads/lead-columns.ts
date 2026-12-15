import { sql } from "drizzle-orm";
import { BUSINESS_TIME_ZONE, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { events } from "../../db/schema";

// A lead is an Events record from its first inquiry. The lead API keeps
// its shape by reading the record's columns under the lead's names:
// name/email/phone are the person who inquired, eventName the record's title,
// location its address, and the event date the record's date unless no date was
// given yet (date_tbd).
export const leadEventDate = sql<string | null>`case when ${events.dateTbd} then null else to_char(${events.startsAt} at time zone ${BUSINESS_TIME_ZONE}, 'YYYY-MM-DD') end`;

export const leadColumns = {
  id: events.id,
  receivedAt: events.receivedAt,
  channel: events.channel,
  source: events.source,
  sourceLeadId: events.sourceLeadId,
  sourceLeadUrl: events.sourceLeadUrl,
  purchased: events.purchased,
  name: events.contactName,
  email: events.contactEmail,
  phone: events.contactPhone,
  phoneDigits: events.contactPhoneDigits,
  eventDate: leadEventDate,
  guestCount: events.guestCount,
  location: events.address,
  eventType: events.eventType,
  eventName: events.title,
  notes: events.notes,
  budget: events.budget,
  message: events.message,
  // Their social handle.
  socialHandle: events.socialHandle,
  rawPayload: events.rawPayload,
  status: events.status,
  lostReason: events.lostReason,
  firstRespondedAt: events.firstRespondedAt,
  assignedSalespersonId: events.assignedSalespersonId,
  clientId: events.clientId,
  startsAt: events.startsAt,
  endsAt: events.endsAt,
  dateTbd: events.dateTbd,
  // Internal events are never leads (no warnings, not listed).
  internal: events.internal,
  mergedIntoLeadId: events.mergedIntoEventId,
  mergedAt: events.mergedAt,
  mergedBy: events.mergedBy,
  archivedAt: events.archivedAt,
  createdAt: events.createdAt,
  updatedAt: events.updatedAt,
};

export const selectLeads = (db: DbLike) => db.select(leadColumns).from(events);
export type LeadRow = Awaited<ReturnType<typeof selectLeads>>[number];

// The record's title when the lead gives no event name: the person's name, else
// a placeholder (an Events record always has a title).
export const leadTitle = (eventName: string, name: string) =>
  (eventName.trim() || name.trim() || "New inquiry").slice(0, 200);

// The record's start for a lead's event date. A known date keeps the record's
// current start time (noon for a new record); no date keeps the current start, or
// uses noon on the received date, and marks the date as not known yet.
export function leadDateValues(
  eventDate: string | null,
  receivedAt: Date,
  current?: { startsAt: Date; endsAt: Date | null; dateTbd: boolean },
) {
  if (eventDate === null) {
    if (current) return { startsAt: current.startsAt, endsAt: current.endsAt, dateTbd: true };
    return { startsAt: businessTimeToUtc(utcToBusinessTime(receivedAt).date, "12:00"), endsAt: null, dateTbd: true };
  }
  const time = current && !current.dateTbd ? utcToBusinessTime(current.startsAt).time : "12:00";
  let startsAt: Date;
  try {
    startsAt = businessTimeToUtc(eventDate, time);
  } catch {
    // The kept time doesn't exist that day (clocks spring forward): noon instead.
    startsAt = businessTimeToUtc(eventDate, "12:00");
  }
  const endsAt = current?.endsAt
    ? new Date(startsAt.getTime() + (current.endsAt.getTime() - current.startsAt.getTime()))
    : null;
  return { startsAt, endsAt, dateTbd: false };
}
