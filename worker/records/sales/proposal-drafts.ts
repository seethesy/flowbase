import { eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  durationText,
  longDate,
  twelveHour,
  type DraftValues,
} from "../../../shared/proposal-drafts";
import { utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import {
  clientContacts,
  clients,
  events,
  leads,
  users,
  venues,
} from "../../db/schema";
import { leadTitle } from "../leads/lead-columns";

// What a proposal, a BEO and an invoice are filled with from their record: the
// values of their template's [placeholders] (shared/proposal-drafts.ts).

// What each lead's proposal is filled with: its details, the point of contact's
// name, phone and email (else the person who inquired), and no date while the
// lead has none yet.
export async function draftValuesFor(db: DbLike, leadIds: string[]) {
  const values = new Map<string, DraftValues>();
  if (!leadIds.length) return values;
  const poc = alias(clientContacts, "poc");
  const rows = await db
    .select({
      id: leads.id,
      eventName: leads.eventName,
      eventDate: leads.eventDate,
      startTime: leads.startTime,
      endTime: leads.endTime,
      location: leads.location,
      guestCount: leads.guestCount,
      venue: venues.name,
      client: clients.name,
      pocName: poc.name,
      pocPhone: poc.phone,
      pocEmail: poc.email,
      contactName: leads.name,
      contactPhone: leads.phone,
      contactEmail: leads.email,
      eventType: leads.eventType,
      budget: leads.budget,
      salesperson: users.name,
    })
    .from(leads)
    .leftJoin(venues, eq(venues.id, leads.venueId))
    .leftJoin(clients, eq(clients.id, leads.clientId))
    .leftJoin(poc, eq(poc.id, leads.pocContactId))
    .leftJoin(users, eq(users.id, leads.assignedSalespersonId))
    .where(inArray(leads.id, leadIds));
  const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  for (const row of rows) {
    const start = row.eventDate ? row.startTime : null;
    const end = start ? row.endTime : null;
    // An end before the start is the next day.
    const minutes = start && end ? (minutesOf(end) - minutesOf(start) + 1440) % 1440 : 0;
    const guests = row.guestCount;
    values.set(row.id, {
      eventTitle: leadTitle(row.eventName, row.contactName),
      clientName: row.pocName || row.client || row.contactName || "",
      phone: row.pocPhone || row.contactPhone || "",
      email: row.pocEmail || row.contactEmail || "",
      location: row.location || row.venue || "",
      guestCount: guests === null || guests === undefined ? "" : String(guests),
      date: row.eventDate ? longDate(row.eventDate) : "",
      duration: minutes > 0 ? durationText(minutes) : "",
      startTime: start ? twelveHour(start) : "",
      endTime: end ? twelveHour(end) : "",
      time: !start ? "" : end ? `${twelveHour(start)} – ${twelveHour(end)}` : twelveHour(start),
      eventType: row.eventType,
      // The budget text as typed.
      budget: row.budget,
      salesperson: row.salesperson ?? "",
    });
  }
  return values;
}

// The same values for an event's own documents (its BEO and invoice), from the
// event: its title, times, address, guests, client and point of contact. The
// inquiring person and the budget are its lead's, when it has one.
export async function eventDocumentValuesFor(db: DbLike, eventIds: string[]) {
  const values = new Map<string, DraftValues>();
  if (!eventIds.length) return values;
  const poc = alias(clientContacts, "poc");
  const rows = await db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      address: events.address,
      guestCount: events.guestCount,
      venue: venues.name,
      client: clients.name,
      pocName: poc.name,
      pocPhone: poc.phone,
      pocEmail: poc.email,
      contactName: leads.name,
      contactPhone: leads.phone,
      contactEmail: leads.email,
      dateTbd: events.dateTbd,
      eventType: events.eventType,
      budget: leads.budget,
      salesperson: users.name,
    })
    .from(events)
    .leftJoin(leads, eq(leads.id, events.leadId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(clients, eq(clients.id, events.clientId))
    .leftJoin(poc, eq(poc.id, events.pocContactId))
    .leftJoin(users, eq(users.id, events.assignedSalespersonId))
    .where(inArray(events.id, eventIds));
  for (const row of rows) {
    const start = utcToBusinessTime(row.startsAt);
    const end = row.endsAt ? utcToBusinessTime(row.endsAt) : null;
    const minutes = row.endsAt ? Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / 60_000) : 0;
    const guests = row.guestCount;
    const timed = !row.dateTbd;
    values.set(row.id, {
      eventTitle: row.title || "",
      clientName: row.pocName || row.client || row.contactName || "",
      phone: row.pocPhone || row.contactPhone || "",
      email: row.pocEmail || row.contactEmail || "",
      location: row.address || row.venue || "",
      guestCount: guests === null || guests === undefined ? "" : String(guests),
      date: timed ? longDate(start.date) : "",
      duration: minutes > 0 ? durationText(minutes) : "",
      startTime: timed ? twelveHour(start.time) : "",
      endTime: timed && end ? twelveHour(end.time) : "",
      time: !timed ? "" : end ? `${twelveHour(start.time)} – ${twelveHour(end.time)}` : twelveHour(start.time),
      eventType: row.eventType,
      budget: row.budget ?? "",
      salesperson: row.salesperson ?? "",
    });
  }
  return values;
}
