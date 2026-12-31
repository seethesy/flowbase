import { and, asc, eq, getTableName, inArray, isNull, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { salespersonRoleKeys } from "../../../shared/role-permissions";
import { among } from "../../db/among";
import type { DbLike } from "../../db/client";
import { clients, clientSalespeople, events, eventSalespeople, leads, leadSalespeople, users } from "../../db/schema";
import { ApiError } from "../../hono";
import { writeAudit } from "../../audit/log";
import { emitDomainEvent } from "../../jobs/queue";

// Who may be picked as a client's, lead's or event's salesperson:
// active people with an account whose role may be a salesperson
// (salespersonRoleKeys in shared/role-permissions.ts: Admin, Sales Manager,
// Salesperson, Marketing, and custom roles based on them).
export const salespersonUsers = () =>
  and(inArray(users.role, salespersonRoleKeys()), eq(users.hasAccount, true),
    eq(users.status, "active"), isNull(users.archivedAt));

export type SalespersonRef = { id: string; name: string };

// An event has a list of salespeople, in order (event_salespeople); the first
// is the lead salesperson, which events.assigned_salesperson_id mirrors. A lead
// has its list too (lead_salespeople and leads.assigned_salesperson_id). A lead
// and its event share one list: the event takes the lead's when it is made, and
// from then on writing either list here writes the other in the same
// transaction, whatever the event's status, so whoever may open the one may
// open the other. These helpers read and write the lists; a row written only
// through the column is brought in step by the events_sync_salespeople and
// leads_sync_salespeople triggers.

// Each event's salespeople, in order, by event id (no entry: none).
export async function salespeopleOf(db: DbLike, eventIds: readonly string[]): Promise<Map<string, SalespersonRef[]>> {
  const result = new Map<string, SalespersonRef[]>();
  if (!eventIds.length) return result;
  const rows = await db
    .select({ eventId: eventSalespeople.eventId, id: eventSalespeople.userId, name: users.name, email: users.email })
    .from(eventSalespeople)
    .leftJoin(users, eq(users.id, eventSalespeople.userId))
    .where(among(eventSalespeople.eventId, [...new Set(eventIds)]))
    .orderBy(asc(eventSalespeople.eventId), asc(eventSalespeople.position), asc(eventSalespeople.createdAt), asc(eventSalespeople.id));
  for (const row of rows) {
    const list = result.get(row.eventId) ?? [];
    // A user without a name shows as their email, as on the roster.
    list.push({ id: row.id, name: row.name?.trim() || row.email || "" });
    result.set(row.eventId, list);
  }
  return result;
}

// The ids of one event's salespeople, in order.
export async function salespersonIdsOf(db: DbLike, eventId: string): Promise<string[]> {
  return (await salespeopleOf(db, [eventId])).get(eventId)?.map((person) => person.id) ?? [];
}

// A column with its table's name in front. Drizzle writes a column bare in the
// select list of a one-table query, and inside a subquery there a bare "id"
// would mean the subquery's own table.
const qualified = (column: AnyColumn): SQL => sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}`;

// In a query on `events`: the event's salespeople as a JSON list of user ids,
// in order (for visibility checks on a row).
export const salespersonIdsSql = sql<string[]>`(select coalesce(json_agg(${qualified(eventSalespeople.userId)} order by ${qualified(eventSalespeople.position)}, ${qualified(eventSalespeople.createdAt)}, ${qualified(eventSalespeople.id)}), '[]'::json) from ${eventSalespeople} where ${qualified(eventSalespeople.eventId)} = ${qualified(events.id)})`;

// In a query on `events`: the row has this person among its salespeople.
export const hasSalesperson = (userId: string): SQL =>
  sql`exists (select 1 from ${eventSalespeople} where ${eventSalespeople.eventId} = ${events.id} and ${eventSalespeople.userId} = ${userId})`;
// ... any of these people.
export const hasAnySalesperson = (userIds: readonly string[]): SQL =>
  userIds.length
    ? sql`exists (select 1 from ${eventSalespeople} where ${eventSalespeople.eventId} = ${events.id} and ${inArray(eventSalespeople.userId, [...userIds])})`
    : sql`false`;
// ... no salesperson at all.
export const noSalesperson: SQL = sql`not exists (select 1 from ${eventSalespeople} where ${eventSalespeople.eventId} = ${events.id})`;
// ... a salesperson whose name holds the text (`match` is a `contains` SQL on users.name).
export const salespersonNamed = (match: (column: typeof users.name) => SQL): SQL =>
  sql`exists (select 1 from ${eventSalespeople} join ${users} on ${users.id} = ${eventSalespeople.userId} where ${eventSalespeople.eventId} = ${events.id} and ${match(users.name)})`;

export const invalidSalesperson = () =>
  new ApiError(400, "INVALID_OWNER", "Choose active people whose role is Admin, Sales Manager, Salesperson or Marketing.");

// Each id once, in the order first seen.
export const distinctIds = (ids: readonly string[]) => [...new Set(ids)];

// Checks that every id may be a salesperson (400 INVALID_OWNER otherwise).
export async function requireSalespeople(db: DbLike, userIds: readonly string[]) {
  const ids = distinctIds(userIds);
  if (!ids.length) return;
  const found = await db.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), salespersonUsers()));
  if (found.length !== ids.length) throw invalidSalesperson();
}

// Replaces the event's list with these people, in this order, and sets the
// column to the first (null for none). Inside the caller's transaction, with
// the event locked. Returns the ids before and after; the caller audits the
// event. The event's lead gets the same list, with its own history row.
// `validate` checks the people against salespersonUsers (off for writes that
// copy an existing salesperson, such as a client's). `linked: false` is the
// lead's own write reaching its event, which doesn't write back.
export async function writeEventSalespeople(
  tx: DbLike,
  actor: Actor | null,
  eventId: string,
  userIds: readonly string[],
  options: { validate?: boolean; linked?: boolean } = {},
): Promise<{ previous: string[]; next: string[] }> {
  const next = distinctIds(userIds);
  if (options.validate) await requireSalespeople(tx, next);
  const previous = await salespersonIdsOf(tx, eventId);
  if (previous.join(",") !== next.join(",")) {
    await tx.delete(eventSalespeople).where(eq(eventSalespeople.eventId, eventId));
    if (next.length)
      await tx.insert(eventSalespeople).values(next.map((userId, position) => ({
        eventId, userId, position, createdBy: actor?.userId ?? null, updatedBy: actor?.userId ?? null,
      })));
  }
  // The column mirrors the first entry; the trigger sees them agree and does
  // nothing. Written even when the list is unchanged, so a stale column heals.
  await tx.update(events).set({ assignedSalespersonId: next[0] ?? null, ...(actor && { updatedBy: actor.userId }) })
    .where(and(eq(events.id, eventId), sql`${events.assignedSalespersonId} is distinct from ${next[0] ?? null}::uuid`));
  if (options.linked !== false) {
    const [event] = await tx.select({ leadId: events.leadId }).from(events).where(eq(events.id, eventId));
    if (event?.leadId) await shareWithLead(tx, actor, event.leadId, next);
  }
  return { previous, next };
}

// The event's list written to its lead, recorded in the lead's history.
async function shareWithLead(tx: DbLike, actor: Actor | null, leadId: string, userIds: readonly string[]) {
  if ((await leadSalespersonIdsOf(tx, leadId)).join(",") === userIds.join(",")) return;
  const { leadSnapshot } = await import("../leads/lead-audit");
  const before = await leadSnapshot(tx, leadId);
  await writeLeadSalespeople(tx, actor, leadId, userIds, { linked: false });
  await writeAudit(tx, actor, { entityType: "lead", entityId: leadId, action: "update", before, after: await leadSnapshot(tx, leadId) });
  await emitDomainEvent(tx, { name: "lead.updated", entityId: leadId, data: { reason: "Salespeople changed on the event" } });
}

// The lead's list written to its event, recorded in the event's history.
async function shareWithEvent(tx: DbLike, actor: Actor | null, eventId: string, userIds: readonly string[]) {
  if ((await salespersonIdsOf(tx, eventId)).join(",") === userIds.join(",")) return;
  const { eventSnapshot } = await import("../events/events");
  const before = await eventSnapshot(tx, eventId);
  await writeEventSalespeople(tx, actor, eventId, userIds, { linked: false });
  await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
  await emitDomainEvent(tx, { name: "event.updated", entityId: eventId, data: { reason: "Salespeople changed on the lead" } });
}

// Makes this person the event's lead salesperson, keeping the others after
// them; null leaves no one.
export async function setFirstEventSalesperson(tx: DbLike, actor: Actor | null, eventId: string, userId: string | null) {
  const current = await salespersonIdsOf(tx, eventId);
  const next = userId === null ? [] : [userId, ...current.filter((id) => id !== userId)];
  return writeEventSalespeople(tx, actor, eventId, next);
}

// A lead's salespeople, in order, by lead id (no entry: none).
export async function leadSalespeopleOf(db: DbLike, leadIds: readonly string[]): Promise<Map<string, SalespersonRef[]>> {
  const result = new Map<string, SalespersonRef[]>();
  if (!leadIds.length) return result;
  const rows = await db
    .select({ leadId: leadSalespeople.leadId, id: leadSalespeople.userId, name: users.name, email: users.email })
    .from(leadSalespeople)
    .leftJoin(users, eq(users.id, leadSalespeople.userId))
    .where(among(leadSalespeople.leadId, [...new Set(leadIds)]))
    .orderBy(asc(leadSalespeople.leadId), asc(leadSalespeople.position), asc(leadSalespeople.createdAt), asc(leadSalespeople.id));
  for (const row of rows) {
    const list = result.get(row.leadId) ?? [];
    list.push({ id: row.id, name: row.name?.trim() || row.email || "" });
    result.set(row.leadId, list);
  }
  return result;
}

export async function leadSalespersonIdsOf(db: DbLike, leadId: string): Promise<string[]> {
  return (await leadSalespeopleOf(db, [leadId])).get(leadId)?.map((person) => person.id) ?? [];
}

// In a query on `leads`: the lead's salespeople as a JSON list of user ids, in order.
export const leadSalespersonIdsSql = sql<string[]>`(select coalesce(json_agg(${qualified(leadSalespeople.userId)} order by ${qualified(leadSalespeople.position)}, ${qualified(leadSalespeople.createdAt)}, ${qualified(leadSalespeople.id)}), '[]'::json) from ${leadSalespeople} where ${qualified(leadSalespeople.leadId)} = ${qualified(leads.id)})`;

// In a query on `leads`: the lead has this person among its salespeople.
export const leadHasSalesperson = (userId: string): SQL =>
  sql`exists (select 1 from ${leadSalespeople} where ${leadSalespeople.leadId} = ${leads.id} and ${leadSalespeople.userId} = ${userId})`;
// ... any of these people.
export const leadHasAnySalesperson = (userIds: readonly string[]): SQL =>
  userIds.length
    ? sql`exists (select 1 from ${leadSalespeople} where ${leadSalespeople.leadId} = ${leads.id} and ${inArray(leadSalespeople.userId, [...userIds])})`
    : sql`false`;
// ... no salesperson at all.
export const leadNoSalesperson: SQL = sql`not exists (select 1 from ${leadSalespeople} where ${leadSalespeople.leadId} = ${leads.id})`;

// Replaces the lead's list with these people, in this order, and sets the
// column to the first (null for none). Inside the caller's transaction, with
// the lead locked. Returns the ids before and after; the caller audits the
// lead. The lead's event gets the same list, with its own history row
// (`linked: false` is the event's own write reaching its lead).
export async function writeLeadSalespeople(
  tx: DbLike,
  actor: Actor | null,
  leadId: string,
  userIds: readonly string[],
  options: { validate?: boolean; linked?: boolean } = {},
): Promise<{ previous: string[]; next: string[] }> {
  const next = distinctIds(userIds);
  if (options.validate) await requireSalespeople(tx, next);
  const previous = await leadSalespersonIdsOf(tx, leadId);
  if (previous.join(",") !== next.join(",")) {
    await tx.delete(leadSalespeople).where(eq(leadSalespeople.leadId, leadId));
    if (next.length)
      await tx.insert(leadSalespeople).values(next.map((userId, position) => ({
        leadId, userId, position, createdBy: actor?.userId ?? null, updatedBy: actor?.userId ?? null,
      })));
  }
  await tx.update(leads).set({ assignedSalespersonId: next[0] ?? null, ...(actor && { updatedBy: actor.userId }) })
    .where(and(eq(leads.id, leadId), sql`${leads.assignedSalespersonId} is distinct from ${next[0] ?? null}::uuid`));
  if (options.linked !== false) {
    const [lead] = await tx.select({ eventId: leads.eventId }).from(leads).where(eq(leads.id, leadId));
    if (lead?.eventId) await shareWithEvent(tx, actor, lead.eventId, next);
  }
  return { previous, next };
}

// Makes this person the lead's first salesperson, keeping the others after
// them (a proposal's Salesperson); null leaves no one.
export async function setLeadSalesperson(tx: DbLike, actor: Actor | null, leadId: string, userId: string | null) {
  const current = await leadSalespersonIdsOf(tx, leadId);
  const next = userId === null ? [] : [userId, ...current.filter((id) => id !== userId)];
  return writeLeadSalespeople(tx, actor, leadId, next);
}

// A client has a list of salespeople too (client_salespeople), in
// order; the first is the lead salesperson, which clients.assigned_salesperson_id
// mirrors for one release (migration 0192's clients_sync_salespeople trigger
// keeps a row written only through the column in step). Everyone listed counts
// as the client's salesperson: own-scope access, client matching, duplicates.

// Each client's salespeople, in order, by client id (no entry: none).
export async function clientSalespeopleOf(db: DbLike, clientIds: readonly string[]): Promise<Map<string, SalespersonRef[]>> {
  const result = new Map<string, SalespersonRef[]>();
  if (!clientIds.length) return result;
  const rows = await db
    .select({ clientId: clientSalespeople.clientId, id: clientSalespeople.userId, name: users.name, email: users.email })
    .from(clientSalespeople)
    .leftJoin(users, eq(users.id, clientSalespeople.userId))
    .where(inArray(clientSalespeople.clientId, [...new Set(clientIds)]))
    .orderBy(asc(clientSalespeople.clientId), asc(clientSalespeople.position), asc(clientSalespeople.createdAt), asc(clientSalespeople.id));
  for (const row of rows) {
    const list = result.get(row.clientId) ?? [];
    list.push({ id: row.id, name: row.name?.trim() || row.email || "" });
    result.set(row.clientId, list);
  }
  return result;
}

// The ids of one client's salespeople, in order.
export async function clientSalespersonIdsOf(db: DbLike, clientId: string): Promise<string[]> {
  return (await clientSalespeopleOf(db, [clientId])).get(clientId)?.map((person) => person.id) ?? [];
}

// In a query on `clients`: the client's salespeople as a JSON list of user ids, in order.
export const clientSalespersonIdsSql = sql<string[]>`(select coalesce(json_agg(${qualified(clientSalespeople.userId)} order by ${qualified(clientSalespeople.position)}, ${qualified(clientSalespeople.createdAt)}, ${qualified(clientSalespeople.id)}), '[]'::json) from ${clientSalespeople} where ${qualified(clientSalespeople.clientId)} = ${qualified(clients.id)})`;

// In a query on `clients`: the client has this person among its salespeople.
export const clientHasSalesperson = (userId: string): SQL =>
  sql`exists (select 1 from ${clientSalespeople} where ${clientSalespeople.clientId} = ${clients.id} and ${clientSalespeople.userId} = ${userId})`;

// Replaces the client's list with these people, in this order, and sets the
// column to the first (null for none). Inside the caller's transaction, with
// the client locked; the caller audits. `validate` checks the people against
// salespersonUsers (off for a copy of an event's salespeople by the system).
export async function writeClientSalespeople(
  tx: DbLike,
  actor: Actor | null,
  clientId: string,
  userIds: readonly string[],
  options: { validate?: boolean } = {},
): Promise<{ previous: string[]; next: string[] }> {
  const next = distinctIds(userIds);
  if (options.validate) await requireSalespeople(tx, next);
  const previous = await clientSalespersonIdsOf(tx, clientId);
  if (previous.join(",") !== next.join(",")) {
    await tx.delete(clientSalespeople).where(eq(clientSalespeople.clientId, clientId));
    if (next.length)
      await tx.insert(clientSalespeople).values(next.map((userId, position) => ({
        clientId, userId, position, createdBy: actor?.userId ?? null, updatedBy: actor?.userId ?? null,
      })));
  }
  await tx.update(clients).set({ assignedSalespersonId: next[0] ?? null, ...(actor && { updatedBy: actor.userId }) })
    .where(and(eq(clients.id, clientId), sql`${clients.assignedSalespersonId} is distinct from ${next[0] ?? null}::uuid`));
  return { previous, next };
}
