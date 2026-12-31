import { and, asc, eq, inArray, isNull, max, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { bookedEventStatuses } from "../../../shared/core-records";
import type { SalesRow } from "../../../shared/sales";
import type { DbLike } from "../../db/client";
import { auditLog, clients, communications, contracts, events, leads, payments, tasks, paymentScheduleItems, proposalMappings, proposals, proposalVersionMappings, proposalVersions, users, salesViews } from "../../db/schema";
import { forbidden, notFound, ApiError } from "../../hono";
import { visibleClients } from "./clients";
import { revenueOfEvents } from "./event-revenue";
import { leadSalespeopleOf, salespeopleOf } from "./salespeople";
import { leadTitle } from "../leads/lead-columns";
import { visibleLeads } from "../leads/leads";
import { visibleEvents } from "../events/events";
import { clientScope } from "../../policy";
import { salesFilterSchema, type SalesFilter } from "../../../shared/sales";
import { utcToBusinessTime } from "../../../shared/time";
import { canSeePayments } from "../../../shared/visibility";

const authorized = (actor: Actor) => {
  if (clientScope(actor) !== "all" && clientScope(actor) !== "own") throw forbidden();
};
// What the rows are made of, and no more: a version's document, draft and files,
// the rest of what was read from a proposal's file and a lead's message, notes
// and raw record can be long, and no row shows them.
const centsIn = (json: AnyColumn) => sql<number | null>`(${json} ->> 'totalCents')::float8`.mapWith(Number);
const clientColumns = { id: clients.id, name: clients.name, assignedSalespersonId: clients.assignedSalespersonId, updatedAt: clients.updatedAt };
const leadColumns = {
  id: leads.id, name: leads.name, eventName: leads.eventName, status: leads.status, source: leads.source,
  clientId: leads.clientId, eventId: leads.eventId, eventDate: leads.eventDate, eventType: leads.eventType,
  assignedSalespersonId: leads.assignedSalespersonId, updatedAt: leads.updatedAt,
};
const eventColumns = {
  id: events.id, title: events.title, status: events.status, leadId: events.leadId, clientId: events.clientId,
  startsAt: events.startsAt, dateTbd: events.dateTbd, eventType: events.eventType, bookedAt: events.bookedAt,
  assignedSalespersonId: events.assignedSalespersonId, updatedAt: events.updatedAt,
};
const proposalColumns = {
  id: proposals.id, leadId: proposals.leadId, title: proposals.title, active: proposals.active,
  currentVersionId: proposals.currentVersionId, assignedSalespersonId: proposals.assignedSalespersonId, updatedAt: proposals.updatedAt,
};
const versionColumns = { id: proposalVersions.id, proposalId: proposalVersions.proposalId, number: proposalVersions.number, totalCents: centsIn(proposalVersions.pricing) };
const sumBy = <T>(rows: T[], id: (row: T) => string, cents: (row: T) => number) => {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(id(row), (totals.get(id(row)) ?? 0) + cents(row));
  return totals;
};

// Query each owned root before loading children. This also scopes every export and
// aggregate because both consume this same dataset, never an unscoped browser cache.
// A lead is one row with its proposals under it, each at the lead's status; an
// event is its own row, with the revenue its Financials card shows
// (event-revenue.ts). Lost leads and their proposals are left out of the rows;
// the reports count them (lostProposals).
// With a client: only that client, its leads and events, and the leads its
// events came from.
export async function salesDataset(db: DbLike, actor: Actor, clientId?: string) {
  authorized(actor);
  const ofClient = clientId === undefined ? undefined : {
    client: eq(clients.id, clientId),
    leads: or(eq(leads.clientId, clientId), inArray(leads.id, db.select({ id: events.leadId }).from(events).where(eq(events.clientId, clientId)))),
    events: eq(events.clientId, clientId),
  };
  const [clientRows, allLeadRows, eventRows, people] = await Promise.all([
    db.select(clientColumns).from(clients).where(and(ofClient?.client, visibleClients(actor), isNull(clients.archivedAt))),
    db.select(leadColumns).from(leads).where(and(ofClient?.leads, visibleLeads(actor), isNull(leads.archivedAt))),
    db.select(eventColumns).from(events).where(and(ofClient?.events, visibleEvents(actor), isNull(events.archivedAt), eq(events.internal, false))),
    db.select({ id: users.id, name: users.name }).from(users),
  ]);
  const leadRows = allLeadRows.filter((row) => row.status !== "lost");
  const leadById = new Map(allLeadRows.map((row) => [row.id, row]));
  const eventIds = eventRows.map((row) => row.id);
  const leadIds = allLeadRows.map((row) => row.id);
  const [revenues, proposalRows, scheduleRows, paymentRows] = await Promise.all([
    revenueOfEvents(db, eventIds),
    leadIds.length ? db.select(proposalColumns).from(proposals).where(and(inArray(proposals.leadId, leadIds), isNull(proposals.archivedAt), clientScope(actor) === "own" ? eq(proposals.assignedSalespersonId, actor.userId) : undefined)) : [],
    eventIds.length ? db.select({ eventId: paymentScheduleItems.eventId, amountCents: paymentScheduleItems.amountCents }).from(paymentScheduleItems).where(and(inArray(paymentScheduleItems.eventId, eventIds), isNull(paymentScheduleItems.archivedAt))) : [],
    eventIds.length ? db.select({ eventId: payments.eventId, amountCents: payments.amountCents }).from(payments).where(and(inArray(payments.eventId, eventIds), isNull(payments.archivedAt))) : [],
  ]);
  const proposalIds = proposalRows.map((row) => row.id);
  const [mappingRows, versionRows, signedRows] = await Promise.all([
    proposalIds.length ? db.select({ proposalId: proposalMappings.proposalId, versionId: proposalMappings.versionId, totalCents: centsIn(proposalMappings.data) }).from(proposalMappings).where(inArray(proposalMappings.proposalId, proposalIds)) : [],
    proposalIds.length ? db.select(versionColumns).from(proposalVersions).where(and(inArray(proposalVersions.proposalId, proposalIds), eq(proposalVersions.status, "ready"))) : [],
    proposalIds.length ? db.select({ id: contracts.proposalId }).from(contracts).where(and(inArray(contracts.proposalId, proposalIds), isNull(contracts.archivedAt))) : [],
  ]);
  const signed = new Set(signedRows.map((row) => row.id));
  const visibleIds = [...clientRows, ...eventRows, ...leadRows, ...proposalRows].map((row) => row.id);
  const activities = visibleIds.length ? await db.select({ entityType: auditLog.entityType, entityId: auditLog.entityId, at: max(auditLog.createdAt) })
    .from(auditLog).where(inArray(auditLog.entityId, visibleIds)).groupBy(auditLog.entityType, auditLog.entityId) : [];
  const lastActivities = new Map(activities.map((row) => [`${row.entityType}:${row.entityId}`, row.at]));
  // Logged conversations: the latest one counts as activity, and the
  // earliest open follow-up task is the next follow-up.
  const logged = new Map<string, { at: Date; followUp: Date | null }>();
  const loggedFor = [
    clientRows.length ? inArray(communications.clientId, clientRows.map((row) => row.id)) : undefined,
    eventRows.length ? inArray(communications.eventId, eventIds) : undefined,
    leadRows.length ? inArray(communications.leadId, leadRows.map((row) => row.id)) : undefined,
  ].filter((condition): condition is SQL => condition !== undefined);
  const communicationRows = loggedFor.length ? await db
    .select({ leadId: communications.leadId, clientId: communications.clientId, eventId: communications.eventId,
      at: communications.occurredAt, dueAt: tasks.dueAt, status: tasks.status, taskArchivedAt: tasks.archivedAt })
    .from(communications).leftJoin(tasks, eq(tasks.id, communications.followUpTaskId))
    .where(and(isNull(communications.archivedAt), or(...loggedFor))) : [];
  for (const row of communicationRows) {
    const key = row.leadId ? `lead:${row.leadId}` : row.clientId ? `client:${row.clientId}` : `event:${row.eventId}`;
    const open = row.dueAt && row.status !== "done" && !row.taskArchivedAt ? row.dueAt : null;
    const current = logged.get(key);
    logged.set(key, {
      at: current && current.at > row.at ? current.at : row.at,
      followUp: open && (!current?.followUp || open < current.followUp) ? open : current?.followUp ?? null,
    });
  }
  const last = (kind: string, id: string, updated: Date) => {
    const audit = lastActivities.get(`${kind}:${id}`);
    const conversation = logged.get(`${kind}:${id}`);
    return new Date(Math.max(updated.getTime(), audit?.getTime() ?? 0, conversation?.at.getTime() ?? 0)).toISOString();
  };
  const nextFollowUp = (kind: string, id: string) => logged.get(`${kind}:${id}`)?.followUp?.toISOString() ?? null;
  const clientNames = new Map(clientRows.map((row) => [row.id, row.name]));
  const owners = new Map(people.map((row) => [row.id, row.name]));
  const scheduled = sumBy(scheduleRows, (row) => row.eventId, (row) => row.amountCents);
  const received = sumBy(paymentRows, (row) => row.eventId, (row) => row.amountCents);
  const mappings = new Map(mappingRows.map((row) => [row.proposalId, row]));
  const currentVersions = new Map(versionRows.map((row) => [row.id, row]));
  const proposalsByLead = new Map<string, typeof proposalRows>();
  for (const proposal of proposalRows) proposalsByLead.set(proposal.leadId, [...(proposalsByLead.get(proposal.leadId) ?? []), proposal]);
  for (const list of proposalsByLead.values()) list.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  // Payments are the event's: a lead with no event has received nothing.
  const money = (eventId: string | null, total: number | null) => ({
    totalCents: total, receivedCents: eventId ? received.get(eventId) ?? 0 : 0,
    balanceCents: eventId && scheduled.has(eventId) ? scheduled.get(eventId)! - (received.get(eventId) ?? 0) : null,
  });
  // A proposal's total: its current version's price, else the total read from
  // its file, as an event's revenue reads it (event-revenue.ts).
  const proposalTotal = (proposal: typeof proposalRows[number]) => {
    const mapping = mappings.get(proposal.id);
    return currentVersions.get(proposal.currentVersionId ?? "")?.totalCents
      ?? (mapping?.versionId === proposal.currentVersionId ? mapping.totalCents : null);
  };
  // A lead's deciding proposal: the signed one first, then the Active one,
  // then the most recently changed.
  const decidingProposal = (leadId: string) => {
    const choices = proposalsByLead.get(leadId) ?? [];
    return choices.find((proposal) => signed.has(proposal.id)) ?? choices.find((proposal) => proposal.active) ?? choices[0] ?? null;
  };
  const decidingIds = new Set([...proposalsByLead.keys()].flatMap((leadId) => decidingProposal(leadId)?.id ?? []));
  const leadTotal = (leadId: string | null) => {
    const selected = leadId && leadById.get(leadId)?.status !== "lost" ? decidingProposal(leadId) : null;
    return selected ? proposalTotal(selected) : null;
  };
  const eventById = new Map(eventRows.map((row) => [row.id, row]));
  const [leadPeople, eventPeople] = await Promise.all([
    leadSalespeopleOf(db, leadRows.map((row) => row.id)),
    salespeopleOf(db, eventIds),
  ]);
  // An event's revenue, for whoever may see its Financials card; for anyone else,
  // what their own lead's proposal says.
  const eventTotal = (event: typeof eventRows[number]) => {
    const salespersonIds = (eventPeople.get(event.id) ?? []).map((person) => person.id);
    return canSeePayments(actor, { assignedSalespersonId: event.assignedSalespersonId, salespersonIds })
      ? revenues.get(event.id) ?? null : leadTotal(event.leadId);
  };
  const rows: SalesRow[] = [];
  const leadCommon = (lead: typeof allLeadRows[number]) => {
    const event = lead.eventId ? eventById.get(lead.eventId) ?? null : null;
    return {
      clientId: lead.clientId, client: lead.clientId ? clientNames.get(lead.clientId) ?? lead.name : lead.name,
      eventId: event?.id ?? null, eventDate: lead.eventDate,
      eventType: lead.eventType, source: lead.source || null,
      eventSalespeople: leadPeople.get(lead.id) ?? [],
      bookedAt: event?.bookedAt?.toISOString() ?? null, eventStatus: event?.status ?? null,
      leadStatus: lead.status,
    };
  };
  const proposalRowsOf = (lead: typeof allLeadRows[number]) => {
    const common = leadCommon(lead);
    return (proposalsByLead.get(lead.id) ?? []).map((proposal): SalesRow => ({
      ...common, nextFollowUp: null, id: proposal.id, kind: "proposal", title: proposal.title,
      stage: lead.status, ownerId: proposal.assignedSalespersonId,
      owner: owners.get(proposal.assignedSalespersonId ?? "") ?? null,
      ...money(common.eventId, proposalTotal(proposal)), lastActivity: last("proposal", proposal.id, proposal.updatedAt),
      versionNumber: currentVersions.get(proposal.currentVersionId ?? "")?.number ?? null,
    }));
  };
  for (const lead of leadRows) {
    const common = leadCommon(lead);
    rows.push({ ...common, id: lead.id, kind: "lead", title: leadTitle(lead.eventName, lead.name), stage: lead.status,
      ownerId: lead.assignedSalespersonId, owner: owners.get(lead.assignedSalespersonId ?? "") ?? null,
      ...money(common.eventId, leadTotal(lead.id)), lastActivity: last("lead", lead.id, lead.updatedAt),
      nextFollowUp: nextFollowUp("lead", lead.id), versionNumber: null });
    rows.push(...proposalRowsOf(lead));
  }
  for (const client of clientRows) rows.push({
    id: client.id, kind: "client", clientId: client.id, client: client.name,
    eventId: null, title: client.name, eventDate: null, eventType: "", stage: "Client",
    ownerId: client.assignedSalespersonId, owner: owners.get(client.assignedSalespersonId ?? "") ?? null,
    source: null, totalCents: null, receivedCents: null, balanceCents: null,
    lastActivity: last("client", client.id, client.updatedAt), nextFollowUp: nextFollowUp("client", client.id), bookedAt: null,
    eventStatus: null, leadStatus: null, versionNumber: null,
  });
  for (const event of eventRows) {
    const lead = event.leadId ? leadById.get(event.leadId) ?? null : null;
    rows.push({
      id: event.id, kind: "event", title: event.title, stage: event.status,
      clientId: event.clientId, client: event.clientId ? clientNames.get(event.clientId) ?? "Client" : lead?.name || "",
      eventId: event.id, eventDate: utcToBusinessTime(event.startsAt).date,
      eventType: event.eventType, source: lead?.source || null,
      eventSalespeople: eventPeople.get(event.id) ?? [],
      bookedAt: event.bookedAt?.toISOString() ?? null, eventStatus: event.status, leadStatus: lead?.status ?? null,
      ownerId: event.assignedSalespersonId, owner: owners.get(event.assignedSalespersonId ?? "") ?? null,
      ...money(event.id, eventTotal(event)), lastActivity: last("event", event.id, event.updatedAt), nextFollowUp: nextFollowUp("event", event.id),
      versionNumber: null,
    });
  }
  return {
    rows, clientRows, eventRows, proposalRows, versionRows, money, eventTotal,
    lostProposals: allLeadRows.filter((lead) => lead.status === "lost").flatMap(proposalRowsOf),
    leadStatusOf: (leadId: string) => leadById.get(leadId)!.status,
    isDeciding: (proposal: SalesRow) => decidingIds.has(proposal.id),
  };
}

export async function salesClient(db: DbLike, actor: Actor, clientId: string) {
  const data = await salesDataset(db, actor, clientId);
  if (!data.clientRows.length) throw notFound("Client");
  const clientEvents = [...data.eventRows].sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
  const ids = data.versionRows.map((version) => version.id);
  const snapshots = ids.length ? await db.select({ versionId: proposalVersionMappings.versionId, totalCents: centsIn(proposalVersionMappings.data) }).from(proposalVersionMappings).where(inArray(proposalVersionMappings.versionId, ids)) : [];
  const totals = new Map(snapshots.map((snapshot) => [snapshot.versionId, snapshot.totalCents]));
  const eventList = clientEvents.map((event) => ({
    eventId: event.id, title: event.title, status: event.status,
    eventDate: utcToBusinessTime(event.startsAt).date, bookedAt: event.bookedAt?.toISOString() ?? null,
    ...data.money(event.id, data.eventTotal(event)),
    proposals: data.proposalRows.filter((proposal) => event.leadId !== null && proposal.leadId === event.leadId).map((proposal) => ({
      id: proposal.id, title: proposal.title, leadStatus: data.leadStatusOf(proposal.leadId),
      versions: data.versionRows.filter((version) => version.proposalId === proposal.id).map((version) => ({
        id: version.id, number: version.number!, totalCents: version.totalCents ?? totals.get(version.id) ?? null,
      })).sort((a, b) => b.number - a.number),
    })),
  }));
  return { clientId, events: eventList, eventCount: eventList.length,
    lifetimeBookedCents: eventList.filter((event) => (bookedEventStatuses as readonly string[]).includes(event.status))
      .reduce((sum, event) => sum + (event.totalCents ?? 0), 0) };
}

export async function salesReport(db: DbLike, actor: Actor, range: { from?: string; to?: string }) {
  const data = await salesDataset(db, actor);
  const within = (date: string) => (!range.from || date >= range.from) && (!range.to || date <= range.to);
  // The proposals of every lead, Lost ones included, at their lead's status.
  const proposalRows = [...data.rows.filter((row) => row.kind === "proposal"), ...data.lostProposals]
    .filter((row) => row.eventDate && within(row.eventDate));
  // Booked events with a date: one still to be dated belongs to no month.
  const undated = new Set(data.eventRows.filter((event) => event.dateTbd).map((event) => event.id));
  const eventRows = data.rows.filter((row) => row.kind === "event" && row.eventDate && !undated.has(row.id) && within(row.eventDate)
    && (bookedEventStatuses as readonly string[]).includes(row.eventStatus ?? ""));
  const pipeline = [...new Set(proposalRows.map((row) => row.leadStatus!))].sort().map((status) => {
    const rows = proposalRows.filter((row) => row.leadStatus === status);
    return { status, count: rows.length, totalCents: rows.reduce((sum, row) => sum + (row.totalCents ?? 0), 0) };
  });
  const months = [...new Set(eventRows.map((row) => row.eventDate!.slice(0, 7)))].sort();
  const bookedByMonth = months.map((month) => {
    const rows = eventRows.filter((row) => row.eventDate!.startsWith(month));
    return { month, count: rows.length, totalCents: rows.reduce((sum, row) => sum + (row.totalCents ?? 0), 0) };
  });
  // One win or loss for each lead, however many proposals it has.
  const decided = proposalRows.filter((row) => (row.leadStatus === "closed" || row.leadStatus === "lost") && data.isDeciding(row));
  const win = (key: "owner" | "source") => [...new Set(decided.map((row) => row[key] ?? "Unassigned"))].sort().map((value) => {
    const rows = decided.filter((row) => (row[key] ?? "Unassigned") === value);
    const wins = rows.filter((row) => row.leadStatus === "closed").length;
    return { [key]: value, wins, decided: rows.length, rate: rows.length ? wins / rows.length : null };
  });
  return { pipeline, bookedByMonth, winBySalesperson: win("owner"), winBySource: win("source") };
}

export async function listSalesViews(db: DbLike, actor: Actor) {
  authorized(actor);
  const rows = await db.select().from(salesViews).where(and(eq(salesViews.userId, actor.userId), isNull(salesViews.archivedAt))).orderBy(asc(salesViews.createdAt));
  return rows.map((row) => ({ id: row.id, name: row.name, filter: salesFilterSchema.parse(row.filter), createdAt: row.createdAt.toISOString() }));
}
export async function createSalesView(db: DbLike, actor: Actor, input: { name: string; filter: SalesFilter }) {
  authorized(actor);
  const existing = await listSalesViews(db, actor);
  if (existing.length >= 20) throw new ApiError(400, "VIEW_LIMIT", "You can save up to 20 sales views.");
  const [row] = await db.insert(salesViews).values({ userId: actor.userId, name: input.name, filter: input.filter, createdBy: actor.userId, updatedBy: actor.userId }).returning();
  return { id: row.id, name: row.name, filter: salesFilterSchema.parse(row.filter), createdAt: row.createdAt.toISOString() };
}
export async function deleteSalesView(db: DbLike, actor: Actor, id: string) {
  authorized(actor);
  const [row] = await db.update(salesViews).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(and(eq(salesViews.id, id), eq(salesViews.userId, actor.userId), isNull(salesViews.archivedAt))).returning({ id: salesViews.id });
  if (!row) throw notFound("View");
}
