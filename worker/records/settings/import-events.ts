import { clientEventType } from "../../../shared/core-records";
import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  createsClient,
  describeEventRow,
  eventExternalKey,
  eventImportFields,
  parseEventRow,
  type EventImportRow,
} from "../../../shared/import-events";
import { businessTimeToUtc, formatBusinessDate, formatBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { events } from "../../db/schema";
import { ApiError } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { insertClient } from "../sales/clients";
import { changeEventStatus, eventChangedEffects, eventSnapshot } from "../events/events";
import { defineImportModule } from "./imports";
import { leadSnapshot } from "../leads/lead-audit";
import { createLead } from "../leads/leads";
import { linkMatchingClient } from "../leads/client-link";
import { phoneDigits } from "../core/sync";
import { paragraphsDoc, sameRichText } from "../../../shared/rich-text-plain";

// The Events importer, in Settings › Imports. Each row
// becomes one Events record (a lead and its event are one record) at
// the row's status. The record is linked to the client its contact
// matches at any status; a Finished row with none gets a client from the row. The
// import key points at the record, so re-running the file updates the same
// record and, when nothing in the row changed, nothing at all.

const source = "Events import";

// What the record holds from the row, by its column.
const rowValues = (row: EventImportRow) => ({
  title: row.title,
  contactName: row.contactName || row.clientName,
  contactEmail: row.email,
  contactPhone: row.phone,
  guestCount: row.guestCount,
  address: row.venue,
  // An imported event is a client event: an Internal type reads as none.
  eventType: clientEventType(row.eventType),
  message: row.notes,
  // The notes text as paragraphs in the event's notes block.
  eventNotes: paragraphsDoc(row.notes),
});

async function eventOf(db: DbLike, id: string) {
  const [event] = await db.select().from(events).where(eq(events.id, id));
  if (!event) throw new ApiError(409, "IMPORT_RECORD_MISSING", "The event this row imported before is gone.");
  return event;
}

// The record moves straight to the row's status: the sheet is history, not a
// walk through the pipeline. It is recorded like any status change, so a row at
// P Creation starts its proposal.
async function setStatus(tx: DbLike, actor: Actor, eventId: string, row: EventImportRow) {
  const event = await eventOf(tx, eventId);
  if (event.status === row.status) return;
  await changeEventStatus(tx, eventId, {
    to: row.status,
    reason: row.status === "lost" ? event.lostReason || "Imported as Lost." : "Imported",
    manual: true,
    actor,
  });
  await emitDomainEvent(tx, {
    name: "lead.status_changed",
    entityId: eventId,
    data: { from: event.status, to: row.status, imported: true },
  });
}

// The matching client, at any status; else, for a Finished row, the client from
// the row with its contact as primary POC. Runs before the status is set, so the
// record reaching Finished finds its client (and makes none of its own). Created
// once: a re-run finds the record's client.
async function ensureClient(tx: DbLike, actor: Actor, eventId: string, row: EventImportRow) {
  const link = await linkMatchingClient(tx, actor, eventId);
  if (link.outcome === "linked" || link.outcome === "already" || !createsClient(row.status)) return;
  const event = await eventOf(tx, eventId);
  if (event.clientId) return;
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
      assignedSalespersonId: event.assignedSalespersonId,
    },
    [],
  );
  const before = await eventSnapshot(tx, eventId);
  await tx.update(events).set({ clientId, updatedBy: actor.userId }).where(eq(events.id, eventId));
  await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
}

// The row's date and start time as the record's start, keeping its length.
function startFor(event: typeof events.$inferSelect, row: EventImportRow) {
  const startsAt = businessTimeToUtc(row.date, row.startTime);
  const endsAt = event.endsAt ? new Date(startsAt.getTime() + (event.endsAt.getTime() - event.startsAt.getTime())) : null;
  return { startsAt, endsAt, dateTbd: false };
}

const changed = (event: typeof events.$inferSelect, row: EventImportRow) => {
  const local = utcToBusinessTime(event.startsAt);
  const wanted = rowValues(row);
  return {
    start: event.dateTbd || local.date !== row.date || local.time !== row.startTime,
    details: (Object.keys(wanted) as (keyof typeof wanted)[]).some((field) =>
      field === "eventNotes" ? !sameRichText(event.eventNotes, wanted.eventNotes) : event[field] !== wanted[field]),
  };
};

async function updateRecord(tx: DbLike, actor: Actor, eventId: string, row: EventImportRow) {
  const event = await eventOf(tx, eventId);
  const { start, details } = changed(event, row);
  if (!start && !details) return;
  const before = await eventSnapshot(tx, eventId);
  const wanted = rowValues(row);
  await tx
    .update(events)
    .set({ ...wanted, contactPhoneDigits: phoneDigits(wanted.contactPhone), ...(start && startFor(event, row)), updatedBy: actor.userId })
    .where(eq(events.id, eventId));
  await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
  await emitDomainEvent(tx, { name: "event.updated", entityId: eventId });
  if (start) await eventChangedEffects(tx, actor, eventId, "Event date or time changed");
}

export const eventsImporter = defineImportModule<EventImportRow>({
  key: "events",
  label: "Events",
  // Settings › Imports is Admin only.
  permission: "imports.run",
  fields: eventImportFields,
  parse: parseEventRow,
  externalKey: eventExternalKey,
  describe: describeEventRow,
  check: async (_db, _actor, row) => {
    try {
      businessTimeToUtc(row.date, row.startTime);
      return [];
    } catch {
      return [`${formatBusinessDate(row.date)}, ${formatBusinessTime(row.startTime)} doesn't exist (a daylight saving change).`];
    }
  },
  // Same event name on the same day, not imported from this row before.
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
    return matches
      .filter((match) => utcToBusinessTime(match.startsAt).date === row.date)
      .map((match) => ({ id: match.id, label: `${match.title} on ${formatBusinessDate(row.date)}` }));
  },
  wouldChange: async (db, _actor, eventId, row) => {
    const [event] = await db.select().from(events).where(eq(events.id, eventId));
    if (!event) return true;
    const { start, details } = changed(event, row);
    return start || details || event.status !== row.status || (createsClient(row.status) && !event.clientId);
  },
  create: async (tx, actor, row, context) => {
    const { id: eventId } = await createLead(
      tx,
      {
        channel: "import",
        source,
        // Ties the record to its row, so createLead never makes a second one.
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
    );
    await writeAudit(tx, actor, { entityType: "lead", entityId: eventId, action: "create", before: null, after: await leadSnapshot(tx, eventId) });
    await updateRecord(tx, actor, eventId, row);
    await ensureClient(tx, actor, eventId, row);
    await setStatus(tx, actor, eventId, row);
    return eventId;
  },
  update: async (tx, actor, eventId, row) => {
    await updateRecord(tx, actor, eventId, row);
    await ensureClient(tx, actor, eventId, row);
    await setStatus(tx, actor, eventId, row);
  },
});
