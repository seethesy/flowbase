import { and, eq, isNull, max, or, sql, sum, type AnyColumn, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { SalesRow } from "../../../shared/sales";
import { utcToBusinessTime } from "../../../shared/time";
import { canSeePayments } from "../../../shared/visibility";
import { among } from "../../db/among";
import type { DbLike } from "../../db/client";
import { auditLog, clients, communications, contracts, events, leads, payments, paymentScheduleItems, proposalMappings, proposals, proposalVersions, tasks, users } from "../../db/schema";
import { clientScope } from "../../policy";
import { visibleEvents } from "../events/events";
import { leadTitle } from "../leads/lead-columns";
import { visibleLeads } from "../leads/leads";
import { visibleClients } from "./clients";
import { revenueOfEvents } from "./event-revenue";
import { leadSalespeopleOf, salespeopleOf } from "./salespeople";

// The rows of the Sales tracker, made here for one portion of it (sales.ts,
// salesPage) and for every record at once (salesDataset), so both say the same.

// What the rows are made of, and no more: a version's document, draft and files,
// the rest of what was read from a proposal's file and a lead's message, notes
// and raw record can be long, and no row shows them.
export const centsIn = (json: AnyColumn) => sql<number | null>`(${json} ->> 'totalCents')::float8`.mapWith(Number);
const clientColumns = {
  id: clients.id, name: clients.name, assignedSalespersonId: clients.assignedSalespersonId, updatedAt: clients.updatedAt, createdAt: clients.createdAt,
};
const leadColumns = {
  id: leads.id, name: leads.name, eventName: leads.eventName, status: leads.status, source: leads.source,
  clientId: leads.clientId, eventId: leads.eventId, eventDate: leads.eventDate, eventType: leads.eventType,
  assignedSalespersonId: leads.assignedSalespersonId, updatedAt: leads.updatedAt, createdAt: leads.createdAt,
};
const eventColumns = {
  id: events.id, title: events.title, status: events.status, leadId: events.leadId, clientId: events.clientId,
  startsAt: events.startsAt, dateTbd: events.dateTbd, eventType: events.eventType, bookedAt: events.bookedAt,
  assignedSalespersonId: events.assignedSalespersonId, updatedAt: events.updatedAt, createdAt: events.createdAt,
};
const proposalColumns = {
  id: proposals.id, leadId: proposals.leadId, title: proposals.title, active: proposals.active,
  assignedSalespersonId: proposals.assignedSalespersonId, updatedAt: proposals.updatedAt,
  // Of its current version: the number, and its price, else the total read from
  // its file, as an event's revenue reads it (event-revenue.ts).
  versionNumber: proposalVersions.number,
  totalCents: sql<number | null>`coalesce(${centsIn(proposalVersions.pricing)}, ${centsIn(proposalMappings.data)})`.mapWith(Number),
};

// The clients, leads and events the person may see. An archived record is none,
// and neither is an internal event.
export const clientsInView = (db: DbLike, actor: Actor, where?: SQL) =>
  db.select(clientColumns).from(clients).where(and(where, visibleClients(actor), isNull(clients.archivedAt)));
export const leadsInView = (db: DbLike, actor: Actor, where?: SQL) =>
  db.select(leadColumns).from(leads).where(and(where, visibleLeads(actor), isNull(leads.archivedAt)));
export const eventsInView = (db: DbLike, actor: Actor, where?: SQL) =>
  db.select(eventColumns).from(events).where(and(where, visibleEvents(actor), isNull(events.archivedAt), eq(events.internal, false)));
export type ClientRecord = Awaited<ReturnType<typeof clientsInView>>[number];
export type LeadRecord = Awaited<ReturnType<typeof leadsInView>>[number];
export type EventRecord = Awaited<ReturnType<typeof eventsInView>>[number];
export type SalesRecords = { clients: ClientRecord[]; leads: LeadRecord[]; events: EventRecord[] };

const idsOf = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
// The rows these ids name; with no id nothing is read.
export async function byIds<T>(ids: readonly (string | null)[], read: (ids: string[]) => PromiseLike<T[]>): Promise<T[]> {
  const each = [...new Set(ids)].filter((id): id is string => id !== null);
  return each.length ? read(each) : [];
}
// What each of these events has in one of its payment tables, added up. An event
// with nothing there has no entry.
const sumOf = async (db: DbLike, table: typeof payments | typeof paymentScheduleItems, eventIds: string[]) =>
  new Map((await byIds(eventIds, (ids) => db.select({ eventId: table.eventId, cents: sum(table.amountCents).mapWith(Number) })
    .from(table).where(and(among(table.eventId, ids), isNull(table.archivedAt))).groupBy(table.eventId))).map((row) => [row.eventId, row.cents]));

// The latest change of each record, and of each logged conversation; the
// earliest open follow-up task is the next follow-up.
async function activityOf(db: DbLike, ids: { client: string[]; lead: string[]; event: string[]; proposal: string[] }) {
  // The history is indexed by the kind of record, then its id.
  const changed = (Object.entries(ids) as [keyof typeof ids, string[]][])
    .filter(([, each]) => each.length).map(([kind, each]) => and(eq(auditLog.entityType, kind), among(auditLog.entityId, each)));
  const logged = [
    ids.client.length ? among(communications.clientId, ids.client) : undefined,
    ids.event.length ? among(communications.eventId, ids.event) : undefined,
    ids.lead.length ? among(communications.leadId, ids.lead) : undefined,
  ].filter((condition): condition is SQL => condition !== undefined);
  const [changes, conversations] = await Promise.all([
    changed.length ? db.select({ kind: auditLog.entityType, id: auditLog.entityId, at: max(auditLog.createdAt) })
      .from(auditLog).where(or(...changed)).groupBy(auditLog.entityType, auditLog.entityId) : [],
    // A conversation is on one lead, client or event.
    logged.length ? db.select({
      leadId: communications.leadId, clientId: communications.clientId, eventId: communications.eventId,
      at: max(communications.occurredAt),
      followUp: sql<Date | null>`min(${tasks.dueAt}) filter (where ${tasks.status} <> 'done' and ${tasks.archivedAt} is null)`.mapWith(tasks.dueAt),
    }).from(communications).leftJoin(tasks, eq(tasks.id, communications.followUpTaskId))
      .where(and(isNull(communications.archivedAt), or(...logged))).groupBy(communications.leadId, communications.clientId, communications.eventId) : [],
  ]);
  // By kind too: a lead and its event can have the same id.
  const audited = new Map(changes.map((row) => [`${row.kind}:${row.id}`, row.at]));
  const latest = new Map(conversations.map((row) => [row.leadId ? `lead:${row.leadId}` : row.clientId ? `client:${row.clientId}` : `event:${row.eventId}`, row]));
  return (kind: keyof typeof ids, { id, updatedAt }: { id: string; updatedAt: Date }) => {
    const key = `${kind}:${id}`, talked = latest.get(key);
    return {
      lastActivity: new Date(Math.max(updatedAt.getTime(), audited.get(key)?.getTime() ?? 0, talked?.at?.getTime() ?? 0)).toISOString(),
      nextFollowUp: talked?.followUp?.toISOString() ?? null,
    };
  };
}

// The proposals of these leads that the person may see (a salesperson their own),
// each lead's last changed first, with what they come to.
async function proposalsOf(db: DbLike, actor: Actor, leadIds: readonly (string | null)[]) {
  const rows = await byIds(leadIds, (ids) => db.select(proposalColumns).from(proposals)
    .leftJoin(proposalVersions, and(eq(proposalVersions.id, proposals.currentVersionId), eq(proposalVersions.status, "ready")))
    .leftJoin(proposalMappings, and(eq(proposalMappings.proposalId, proposals.id), eq(proposalMappings.versionId, proposals.currentVersionId)))
    .where(and(among(proposals.leadId, ids), isNull(proposals.archivedAt), clientScope(actor) === "own" ? eq(proposals.assignedSalespersonId, actor.userId) : undefined)));
  const contracted = await byIds(idsOf(rows), (ids) => db.select({ id: contracts.proposalId }).from(contracts).where(and(among(contracts.proposalId, ids), isNull(contracts.archivedAt))));
  const signed = new Set(contracted.map((row) => row.id));
  const byLead = new Map<string, typeof rows>();
  for (const proposal of rows) byLead.set(proposal.leadId, [...(byLead.get(proposal.leadId) ?? []), proposal]);
  for (const list of byLead.values()) list.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
  return {
    rows,
    ofLead: (leadId: string) => byLead.get(leadId) ?? [],
    // The signed one first, then the Active one, then the most recently changed.
    deciding: (leadId: string) => {
      const choices = byLead.get(leadId) ?? [];
      return choices.find((proposal) => signed.has(proposal.id)) ?? choices.find((proposal) => proposal.active) ?? choices[0] ?? null;
    },
  };
}

// Makes the rows of the records in `of`. `known` holds those records and the ones
// their rows take something from: the client's name, a lead's event and an
// event's lead (a Lost one too). One that isn't there is archived, internal or
// not the person's to see.
export async function salesRowsOf(db: DbLike, actor: Actor, of: SalesRecords, known: SalesRecords) {
  const clientNames = new Map(known.clients.map((row) => [row.id, row.name]));
  const leadById = new Map(known.leads.map((row) => [row.id, row]));
  const eventById = new Map(known.events.map((row) => [row.id, row]));
  const eventPeople = await salespeopleOf(db, idsOf(known.events));
  // The events whose payments the person may see. Of any other the rows hold
  // neither what was received nor what is due, and an event's total is its lead's.
  const paid = new Set(idsOf(known.events.filter((event) => canSeePayments(actor, {
    assignedSalespersonId: event.assignedSalespersonId, salespersonIds: (eventPeople.get(event.id) ?? []).map((person) => person.id),
  }))));
  const openLead = (leadId: string | null) => {
    const lead = leadId ? leadById.get(leadId) : undefined;
    return lead && lead.status !== "lost" ? lead.id : null;
  };
  const leadsPriced = [...idsOf(of.leads), ...of.events.filter((event) => !paid.has(event.id)).map((event) => openLead(event.leadId))];
  const [revenues, offers, scheduled, received, leadPeople] = await Promise.all([
    revenueOfEvents(db, idsOf(of.events.filter((event) => paid.has(event.id)))),
    proposalsOf(db, actor, leadsPriced),
    sumOf(db, paymentScheduleItems, [...paid]),
    sumOf(db, payments, [...paid]),
    leadSalespeopleOf(db, idsOf(of.leads)),
  ]);
  const shownProposals = of.leads.flatMap((lead) => offers.ofLead(lead.id));
  const [activity, people] = await Promise.all([
    activityOf(db, { client: idsOf(of.clients), lead: idsOf(of.leads), event: idsOf(of.events), proposal: idsOf(shownProposals) }),
    byIds([...of.clients, ...of.leads, ...of.events, ...shownProposals].map((row) => row.assignedSalespersonId),
      (ids) => db.select({ id: users.id, name: users.name }).from(users).where(among(users.id, ids))),
  ]);
  const names = new Map(people.map((row) => [row.id, row.name]));
  const owner = ({ assignedSalespersonId: id }: { assignedSalespersonId: string | null }) => ({ ownerId: id, owner: names.get(id ?? "") ?? null });

  // Payments are the event's: a lead with no event has received nothing.
  const money = (eventId: string | null, totalCents: number | null) => {
    if (eventId && !paid.has(eventId)) return { totalCents, receivedCents: null, balanceCents: null };
    const due = eventId ? scheduled.get(eventId) : undefined, got = eventId ? received.get(eventId) ?? 0 : 0;
    return { totalCents, receivedCents: got, balanceCents: due === undefined ? null : due - got };
  };
  const leadTotal = (leadId: string | null) => {
    const selected = openLead(leadId) ? offers.deciding(leadId!) : null;
    return selected ? selected.totalCents : null;
  };
  // An event's revenue, for whoever may see its Financials card; for anyone else,
  // what their own lead's proposal says.
  const eventTotal = (event: EventRecord) => (paid.has(event.id) ? revenues.get(event.id) ?? null : leadTotal(event.leadId));

  const ofLead = (lead: LeadRecord) => {
    const event = lead.eventId ? eventById.get(lead.eventId) ?? null : null;
    return {
      clientId: lead.clientId, client: lead.clientId ? clientNames.get(lead.clientId) ?? lead.name : lead.name,
      eventId: event?.id ?? null, eventDate: lead.eventDate,
      eventType: lead.eventType, source: lead.source || null,
      eventSalespeople: leadPeople.get(lead.id) ?? [],
      bookedAt: event?.bookedAt?.toISOString() ?? null, eventStatus: event?.status ?? null,
      leadStatus: lead.status, stage: lead.status,
    };
  };
  const leadRow = (lead: LeadRecord): SalesRow => {
    const common = ofLead(lead);
    return { ...common, id: lead.id, kind: "lead", title: leadTitle(lead.eventName, lead.name), ...owner(lead),
      ...money(common.eventId, leadTotal(lead.id)), ...activity("lead", lead), versionNumber: null };
  };
  const proposalRows = (lead: LeadRecord) => {
    const common = ofLead(lead);
    return offers.ofLead(lead.id).map((proposal): SalesRow => ({
      ...common, id: proposal.id, kind: "proposal", title: proposal.title, ...owner(proposal),
      ...money(common.eventId, proposal.totalCents), ...activity("proposal", proposal),
      versionNumber: proposal.versionNumber,
    }));
  };
  const clientRow = (client: ClientRecord): SalesRow => ({
    id: client.id, kind: "client", clientId: client.id, client: client.name,
    eventId: null, title: client.name, eventDate: null, eventType: "", stage: "Client", ...owner(client),
    source: null, totalCents: null, receivedCents: null, balanceCents: null, ...activity("client", client),
    bookedAt: null, eventStatus: null, leadStatus: null, versionNumber: null,
  });
  const eventRow = (event: EventRecord): SalesRow => {
    const lead = event.leadId ? leadById.get(event.leadId) ?? null : null;
    return {
      id: event.id, kind: "event", title: event.title, stage: event.status,
      clientId: event.clientId, client: event.clientId ? clientNames.get(event.clientId) ?? "Client" : lead?.name || "",
      eventId: event.id, eventDate: utcToBusinessTime(event.startsAt).date,
      eventType: event.eventType, source: lead?.source || null,
      eventSalespeople: eventPeople.get(event.id) ?? [],
      bookedAt: event.bookedAt?.toISOString() ?? null, eventStatus: event.status, leadStatus: lead?.status ?? null, ...owner(event),
      ...money(event.id, eventTotal(event)), ...activity("event", event), versionNumber: null,
    };
  };
  return { leadRow, proposalRows, clientRow, eventRow, proposals: offers.rows, deciding: offers.deciding, money, eventTotal };
}
