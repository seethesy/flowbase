import { and, asc, eq, gte, isNull, lt } from "drizzle-orm";
import {
  eventOwnerExternalKey,
  eventOwnerImportFields,
  ownerChoiceKey,
  parseEventOwnerRow,
  type EventOwnerImportRow,
} from "../../../shared/import-event-owners";
import { businessTimeToUtc, formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { events, leads, users } from "../../db/schema";
import { ApiError } from "../../hono";
import { writeAudit } from "../../audit/log";
import { emitDomainEvent } from "../../jobs/queue";
import { eventSnapshot, lockEvent } from "../events/events";
import { salespersonIdsOf, salespersonUsers, writeEventSalespeople } from "../sales/salespeople";
import { defineImportModule } from "./imports";

// The Event owners importer, in Developer › Imports. Sets only the
// Owner (the salespeople list, with `events.assigned_salesperson_id`
// as its first entry) of existing Events records from an events export,
// matched by name and date; it never creates an event and changes nothing
// else, whatever the event's status, contract or BEO. The file's owner replaces
// every current salesperson: the list becomes that one person.

type Person = { id: string; name: string };

// The non-archived event with this exact (trimmed) title starting on the row's
// date in New York. Events with no date yet don't match.
async function matchingEvents(db: DbLike, row: EventOwnerImportRow) {
  const start = businessTimeToUtc(row.date, "00:00");
  const end = new Date(start.getTime() + 36 * 3_600_000);
  const found = await db
    .select({ id: events.id, title: events.title, startsAt: events.startsAt, ownerId: events.assignedSalespersonId })
    .from(events)
    .where(and(gte(events.startsAt, start), lt(events.startsAt, end), eq(events.dateTbd, false), isNull(events.archivedAt)));
  return found.filter((event) => event.title.trim() === row.title && utcToBusinessTime(event.startsAt).date === row.date);
}

// People who can own events: the Salesperson picker's people.
const owners = (db: DbLike): Promise<Person[]> =>
  db.select({ id: users.id, name: users.name }).from(users)
    .where(salespersonUsers())
    .orderBy(asc(users.name));

const firstName = (name: string) => name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";

// Each name in the cell as the one owner whose first name it is, or what is wrong.
async function resolveNames(db: DbLike, names: string[]) {
  const people = await owners(db);
  const errors: string[] = [];
  const matched: Person[] = [];
  for (const name of names) {
    const hits = people.filter((person) => firstName(person.name) === name.toLowerCase());
    if (!hits.length) errors.push(`No user named "${name}" can own events.`);
    else if (hits.length > 1) errors.push(`More than one user is named "${name}": ${hits.map((hit) => hit.name).join(", ")}.`);
    else if (!matched.some((person) => person.id === hits[0].id)) matched.push(hits[0]);
  }
  return { errors, matched };
}

// The owner this row sets: its one name, else the user chosen in its Decision
// (null until chosen).
const ownerOf = (row: EventOwnerImportRow, matched: Person[]) =>
  matched.length === 1 ? matched[0] : (matched.find((person) => person.id === row.chosenId) ?? null);

async function currentOwnerName(db: DbLike, id: string | null) {
  if (!id) return "no owner";
  const [person] = await db.select({ name: users.name }).from(users).where(eq(users.id, id));
  return person?.name ?? "Unknown user";
}

export const eventOwnersImporter = defineImportModule<EventOwnerImportRow>({
  key: "event-owners",
  label: "Event owners",
  // Developer › Imports is for a Software Engineer only.
  permission: "imports.run",
  fields: eventOwnerImportFields,
  parse: parseEventOwnerRow,
  externalKey: eventOwnerExternalKey,
  target: async (db, _actor, row) => {
    const matches = await matchingEvents(db, row);
    const day = formatBusinessDate(row.date);
    if (!matches.length) return { errors: [`No event named "${row.title}" on ${day}.`] };
    if (matches.length > 1) return { errors: [`More than one event is named "${row.title}" on ${day}.`] };
    return { recordId: matches[0].id };
  },
  check: async (db, _actor, row) => (await resolveNames(db, row.names)).errors,
  // Current → new owner; a cell with several names asks which one (no default).
  describe: async (row, db) => {
    const { matched } = await resolveNames(db, row.names);
    const [event] = await matchingEvents(db, row);
    const current = await currentOwnerName(db, event?.ownerId ?? null);
    const owner = ownerOf(row, matched);
    return {
      summary: `${row.title} · ${formatBusinessDate(row.date)} · Owner: ${current} → ${owner?.name ?? "choose below"}`,
      notes: [],
      ...(matched.length > 1 && {
        choices: [{
          key: ownerChoiceKey(row),
          label: `Owner of ${row.title} on ${formatBusinessDate(row.date)} ("${row.names.join(", ")}")`,
          options: matched.map((person) => ({ value: person.id, label: person.name })),
          value: null,
        }],
      }),
    };
  },
  wouldChange: async (db, _actor, eventId, row) => {
    const owner = ownerOf(row, (await resolveNames(db, row.names)).matched);
    if (!owner) return true;
    // A list of several people changes to the one owner too.
    return (await salespersonIdsOf(db, eventId)).join(",") !== owner.id;
  },
  // Only the event's owner, recorded in the event's history. The event's lead
  // shares its salespeople, so it takes the same owner, and a person who is new
  // to it is told as for any assignment (lead.assigned).
  update: async (tx, actor, eventId, row) => {
    const owner = ownerOf(row, (await resolveNames(tx, row.names)).matched);
    if (!owner) throw new ApiError(400, "INVALID_ROW", `Choose who owns "${row.title}": ${row.names.join(" or ")}.`);
    const [found] = await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (!found) return;
    const event = await lockEvent(tx, eventId);
    const before = await eventSnapshot(tx, eventId);
    const { previous, next } = await writeEventSalespeople(tx, actor, eventId, [owner.id]);
    if (previous.join(",") === next.join(",")) return;
    await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
    await emitDomainEvent(tx, { name: "event.updated", entityId: eventId });
    const [lead] = event.leadId && !previous.includes(owner.id)
      ? await tx.select({ id: leads.id }).from(leads).where(and(eq(leads.id, event.leadId), isNull(leads.archivedAt)))
      : [];
    if (lead)
      await emitDomainEvent(tx, {
        name: "lead.assigned",
        entityId: lead.id,
        data: { assignedSalespersonId: owner.id, previousSalespersonId: event.assignedSalespersonId, salespeopleIds: next },
      });
  },
});
