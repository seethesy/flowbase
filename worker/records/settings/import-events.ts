import { clientEventType, eventInputSchema, type EventStatus } from "../../../shared/core-records";
import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  createsClient,
  describeEventRow,
  eventExternalKey,
  eventImportFields,
  importsAsLead,
  isLeadStatus,
  parseEventRow,
  type EventImportRow,
} from "../../../shared/import-events";
import { eventStatusForLead, type LeadStatus } from "../../../shared/leads";
import { businessTimeToUtc, formatBusinessDate, formatBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { events, leads } from "../../db/schema";
import { ApiError } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { insertClient } from "../sales/clients";
import { changeEventStatus, eventChangedEffects, eventSnapshot, insertEvent, lockEvent } from "../events/events";
import { moveEventDays } from "../events/event-days";
import { defineImportModule } from "./imports";
import { leadSnapshot } from "../leads/lead-audit";
import { createLead } from "../leads/leads";
import { changeLeadStatusTx, lockLead } from "../leads/lead-status";
import { writeLeadToEvent } from "../leads/lead-event";
import { linkEventToMatchingClient, linkMatchingClient } from "../leads/client-link";
import { phoneDigits } from "../core/sync";
import { firstNoteDiffers, writeFirstNote } from "../notes/record-notes";
import { paragraphsDoc } from "../../../shared/rich-text-plain";

// The Events importer, in Company settings › Imports. A row whose status is a lead
// status becomes a lead at that status (its event is made with it at Closing or
// Closed, as in the app), unless it is at Closing or Closed with no lead
// details: like a row whose status is an event status, it becomes an event
// with no lead. The record is linked to the client its contact matches at
// any status; a row at Closing, Closed or Finished with none gets a client from
// the row. The import key points at the record (the lead, or the event with no
// lead), so re-running the file updates the same record and, when nothing in
// the row changed, nothing at all.

const source = "Events import";

type LeadRow = typeof leads.$inferSelect;
type EventRow = typeof events.$inferSelect;

// What a lead holds from the row, by its column.
const leadValues = (row: EventImportRow) => ({
  eventName: row.title,
  name: row.contactName || row.clientName,
  email: row.email,
  phone: row.phone,
  guestCount: row.guestCount,
  location: row.venue,
  // An imported record is a client event: an Internal type reads as none.
  eventType: clientEventType(row.eventType),
  message: row.notes,
  eventDate: row.date as string | null,
  startTime: row.startTime as string | null,
});

// What an event with no lead holds from the row.
const eventValues = (row: EventImportRow) => ({
  title: row.title,
  guestCount: row.guestCount,
  address: row.venue,
  eventType: clientEventType(row.eventType),
});

// The row's notes text, as paragraphs, is the record's first Company note.
const notesOf = (row: EventImportRow) => paragraphsDoc(row.notes);

// The record a row imported before: the lead, or the event with no lead. A key
// that points at an event that has a lead reads as that lead: the row updates
// the lead and, through it, the event.
async function recordOf(db: DbLike, id: string): Promise<{ kind: "lead"; lead: LeadRow } | { kind: "event"; event: EventRow } | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (lead) return { kind: "lead", lead };
  const [event] = await db.select().from(events).where(eq(events.id, id));
  if (!event) return null;
  const [own] = event.leadId ? await db.select().from(leads).where(and(eq(leads.id, event.leadId), isNull(leads.archivedAt))) : [];
  return own ? { kind: "lead", lead: own } : { kind: "event", event };
}
async function requireRecord(db: DbLike, id: string) {
  const record = await recordOf(db, id);
  if (!record) throw new ApiError(409, "IMPORT_RECORD_MISSING", "The record this row imported before is gone.");
  return record;
}

// The status a lead takes from a row: the row's own, or for a row that now
// carries an event status, the lead status that goes with it. Canceled has
// none: a lead's event is canceled by its lead (canceledByLead refuses the row).
const leadStatusOf = (row: EventImportRow): LeadStatus =>
  isLeadStatus(row.status) ? row.status : row.status === "pending" ? "closing" : "closed";
const canceledByLead = "This row's record is a lead, and a lead's event follows it: to cancel the event, give the row a lead status (Lost, or one before Closing).";
// The status an event with no lead takes from a row.
const eventStatusOf = (row: EventImportRow): EventStatus =>
  !isLeadStatus(row.status) ? row.status
    : row.status === "closing" || row.status === "closed" ? eventStatusForLead(row.status) : "canceled";

// The record moves straight to the row's status: the sheet is history, not a
// walk through the pipeline. It is recorded like any status change, so a lead
// row at P Creation starts its proposal and one at Closing or Closed has its
// event. A lead whose row says Finished is Closed with its event Finished.
async function setStatus(tx: DbLike, actor: Actor, key: string, row: EventImportRow) {
  const record = await requireRecord(tx, key);
  if (record.kind === "event") {
    const to = eventStatusOf(row);
    if (record.event.status !== to)
      await changeEventStatus(tx, record.event.id, { to, reason: "Imported", manual: true, actor });
    return;
  }
  const id = record.lead.id;
  if (row.status === "canceled") throw new ApiError(400, "INVALID_ROW", canceledByLead);
  const to = leadStatusOf(row);
  if (record.lead.status !== to) {
    await changeLeadStatusTx(tx, id, {
      to,
      reason: to === "lost" ? record.lead.lostReason || "Imported as Lost." : "Imported",
      manual: true,
      actor,
    });
  }
  if (row.status !== "finished") return;
  const [event] = await tx.select({ id: events.id, status: events.status }).from(events).where(eq(events.leadId, id));
  if (event && event.status !== "finished")
    await changeEventStatus(tx, event.id, { to: "finished", reason: "Imported", manual: true, actor });
}

// The matching client, at any status; else, for a row at Closing, Closed or
// Finished, the client from the row with its contact as primary POC. Runs
// before the status is set, so a lead getting its event, or an event reaching
// Finished, finds its client (and makes none of its own). Created once: a
// re-run finds the record's client.
async function ensureClient(tx: DbLike, actor: Actor, key: string, row: EventImportRow) {
  const record = await requireRecord(tx, key);
  const id = record.kind === "lead" ? record.lead.id : record.event.id;
  const link = record.kind === "lead"
    ? await linkMatchingClient(tx, actor, id)
    : await linkEventToMatchingClient(tx, actor, id, { name: row.contactName || row.clientName, email: row.email, phone: row.phone });
  if (link.outcome === "linked" || link.outcome === "already" || !createsClient(row.status)) return;
  const current = (await requireRecord(tx, id));
  const owner = current.kind === "lead" ? current.lead.assignedSalespersonId : current.event.assignedSalespersonId;
  if ((current.kind === "lead" ? current.lead.clientId : current.event.clientId)) return;
  const hasContact = Boolean(row.contactName || row.email || row.phone);
  const clientId = await insertClient(
    tx,
    actor,
    "all",
    {
      name: row.clientName,
      kind: row.contactName && row.contactName !== row.clientName ? "organization" : "person",
      notes: "",
      tags: [],
      contacts: hasContact
        ? [{
            name: row.contactName || row.clientName,
            role: "primary_poc" as const,
            email: row.email || undefined,
            phone: row.phone || undefined,
            notes: "",
          }]
        : [],
      assignedSalespersonId: owner,
    },
    [],
  );
  if (current.kind === "lead") {
    const prior = await lockLead(tx, id);
    const before = await leadSnapshot(tx, id);
    await tx.update(leads).set({ clientId, updatedBy: actor.userId }).where(eq(leads.id, id));
    await writeAudit(tx, actor, { entityType: "lead", entityId: id, action: "update", before, after: await leadSnapshot(tx, id) });
    await writeLeadToEvent(tx, actor, id, prior);
    return;
  }
  const before = await eventSnapshot(tx, id);
  await tx.update(events).set({ clientId, updatedBy: actor.userId }).where(eq(events.id, id));
  await writeAudit(tx, actor, { entityType: "event", entityId: id, action: "update", before, after: await eventSnapshot(tx, id) });
}

// The row's date and start time as the event's start, keeping its length.
function startFor(event: EventRow, row: EventImportRow) {
  const startsAt = businessTimeToUtc(row.date, row.startTime);
  const endsAt = event.endsAt ? new Date(startsAt.getTime() + (event.endsAt.getTime() - event.startsAt.getTime())) : null;
  return { startsAt, endsAt, dateTbd: false };
}

const eventChanged = (event: EventRow, row: EventImportRow) => {
  const local = utcToBusinessTime(event.startsAt);
  const wanted = eventValues(row);
  return {
    start: event.dateTbd || local.date !== row.date || local.time !== row.startTime,
    details: (Object.keys(wanted) as (keyof typeof wanted)[]).some((field) => event[field] !== wanted[field]),
  };
};
const leadChanged = (lead: LeadRow, row: EventImportRow) => {
  const wanted = leadValues(row);
  return (Object.keys(wanted) as (keyof typeof wanted)[]).some((field) => lead[field] !== wanted[field]);
};

// Writes what the row changed to its record. Answers the lead as it was
// before, when the row changed a lead whose event is Canceled: that event
// isn't written to, so it takes the change once the row's status brings it
// back (catchUpEvent).
async function updateRecord(tx: DbLike, actor: Actor, key: string, row: EventImportRow): Promise<LeadRow | null> {
  const record = await requireRecord(tx, key);
  await writeFirstNote(tx, actor, record.kind, record.kind === "lead" ? record.lead.id : record.event.id, notesOf(row));
  if (record.kind === "lead") {
    if (!leadChanged(record.lead, row)) return null;
    const id = record.lead.id;
    // Lead first, then its event: the order every change of the pair takes.
    const prior = await lockLead(tx, id);
    const before = await leadSnapshot(tx, id);
    const wanted = leadValues(row);
    await tx.update(leads).set({ ...wanted, phoneDigits: phoneDigits(wanted.phone), updatedBy: actor.userId }).where(eq(leads.id, id));
    await writeAudit(tx, actor, { entityType: "lead", entityId: id, action: "update", before, after: await leadSnapshot(tx, id) });
    await emitDomainEvent(tx, { name: "lead.updated", entityId: id, data: { channel: "import", source } });
    // The lead's event takes what the row changed (its name, date, time,
    // guests, location and type), as an edit of the lead does.
    await writeLeadToEvent(tx, actor, id, prior);
    const [event] = prior.eventId ? await tx.select({ status: events.status }).from(events).where(eq(events.id, prior.eventId)) : [];
    return event?.status === "canceled" ? prior : null;
  }
  // Locked, so the days the event moves are counted from the date it has now.
  const event = await lockEvent(tx, record.event.id);
  const id = event.id;
  const { start, details } = eventChanged(event, row);
  if (!start && !details) return null;
  const before = await eventSnapshot(tx, id);
  const times = start ? startFor(event, row) : null;
  await tx
    .update(events)
    .set({ ...eventValues(row), ...times, updatedBy: actor.userId })
    .where(eq(events.id, id));
  if (times) await moveEventDays(tx, actor, id, event.startsAt, times.startsAt);
  await writeAudit(tx, actor, { entityType: "event", entityId: id, action: "update", before, after: await eventSnapshot(tx, id) });
  await emitDomainEvent(tx, { name: "event.updated", entityId: id });
  if (start) await eventChangedEffects(tx, actor, id, "Event date or time changed");
  return null;
}

// A Canceled event that the row's status brought back takes what the row
// changed on its lead (`before`, from updateRecord), so it isn't restored with
// the details it had when it was canceled. One still Canceled is left as it is.
async function catchUpEvent(tx: DbLike, actor: Actor, before: LeadRow | null) {
  if (before) await writeLeadToEvent(tx, actor, before.id, before);
}

export const eventsImporter = defineImportModule<EventImportRow>({
  key: "events",
  label: "Events",
  // Company settings › Imports is Admin only.
  permission: "imports.run",
  fields: eventImportFields,
  parse: parseEventRow,
  externalKey: eventExternalKey,
  describe: describeEventRow,
  check: async (db, _actor, row, recordId) => {
    try {
      businessTimeToUtc(row.date, row.startTime);
    } catch {
      return [`${formatBusinessDate(row.date)}, ${formatBusinessTime(row.startTime)} doesn't exist (a daylight saving change).`];
    }
    const record = recordId && row.status === "canceled" ? await recordOf(db, recordId) : null;
    return record?.kind === "lead" ? [canceledByLead] : [];
  },
  // Same event name on the same day, not imported from this row before: an
  // event, or a lead that has no event yet.
  findDuplicates: async (db, _actor, row) => {
    const start = businessTimeToUtc(row.date, "00:00");
    const end = new Date(start.getTime() + 36 * 3_600_000);
    const matches = await db
      .select({ id: events.id, title: events.title, startsAt: events.startsAt })
      .from(events)
      .where(
        and(
          sql`lower(${events.title}) = lower(${row.title})`,
          gte(events.startsAt, start),
          lt(events.startsAt, end),
          eq(events.dateTbd, false),
          isNull(events.archivedAt),
        ),
      );
    const leadMatches = await db
      .select({ id: leads.id, title: leads.eventName })
      .from(leads)
      .where(and(sql`lower(${leads.eventName}) = lower(${row.title})`, eq(leads.eventDate, row.date), isNull(leads.eventId), isNull(leads.archivedAt)));
    return [
      ...matches.filter((match) => utcToBusinessTime(match.startsAt).date === row.date),
      ...leadMatches,
    ].map((match) => ({ id: match.id, label: `${match.title} on ${formatBusinessDate(row.date)}` }));
  },
  wouldChange: async (db, _actor, id, row) => {
    const record = await recordOf(db, id);
    if (!record) return true;
    if (await firstNoteDiffers(db, record.kind, record.kind === "lead" ? record.lead.id : record.event.id, notesOf(row))) return true;
    if (record.kind === "lead") {
      if (leadChanged(record.lead, row) || record.lead.status !== leadStatusOf(row) || (createsClient(row.status) && !record.lead.clientId)) return true;
      if (row.status !== "finished") return false;
      const [event] = await db.select({ status: events.status }).from(events).where(eq(events.leadId, record.lead.id));
      return Boolean(event && event.status !== "finished");
    }
    const { start, details } = eventChanged(record.event, row);
    return start || details || record.event.status !== eventStatusOf(row) || (createsClient(row.status) && !record.event.clientId);
  },
  create: async (tx, actor, row, context) => {
    let id: string;
    if (importsAsLead(row)) {
      ({ id } = await createLead(
        tx,
        {
          channel: "import",
          source,
          // Ties the lead to its row, so createLead never makes a second one.
          sourceLeadId: eventExternalKey(row),
          name: row.contactName || row.clientName,
          email: row.email,
          phone: row.phone,
          eventDate: row.date,
          guestCount: row.guestCount,
          location: row.venue,
          eventType: row.eventType,
          eventName: row.title,
          message: row.notes,
          rawPayload: { importId: context.importId, fileName: context.fileName },
        },
        { createdBy: actor.userId },
      ));
      await writeAudit(tx, actor, { entityType: "lead", entityId: id, action: "create", before: null, after: await leadSnapshot(tx, id) });
    } else {
      const status = eventStatusOf(row);
      id = await insertEvent(tx, actor, eventInputSchema.parse({
        title: row.title,
        date: row.date,
        startTime: row.startTime,
        guestCount: row.guestCount,
        address: row.venue,
        eventType: clientEventType(row.eventType),
        // Finished is set below, once the row's client is linked or made.
        status: status === "finished" ? "preparation" : status,
      }), "import");
    }
    await updateRecord(tx, actor, id, row);
    await ensureClient(tx, actor, id, row);
    await setStatus(tx, actor, id, row);
    return id;
  },
  update: async (tx, actor, id, row) => {
    const before = await updateRecord(tx, actor, id, row);
    await ensureClient(tx, actor, id, row);
    await setStatus(tx, actor, id, row);
    await catchUpEvent(tx, actor, before);
  },
});
