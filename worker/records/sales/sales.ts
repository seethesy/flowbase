import { and, asc, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { bookedEventStatuses } from "../../../shared/core-records";
import { LIST_PAGE } from "../../../shared/list-pages";
import { salesFilterSchema, salesPortionKinds, type SalesFilter, type SalesPortionKind, type SalesRow } from "../../../shared/sales";
import { utcToBusinessTime } from "../../../shared/time";
import { among } from "../../db/among";
import type { DbLike } from "../../db/client";
import { clients, events, leads, proposalVersionMappings, proposalVersions, salesViews } from "../../db/schema";
import { forbidden, notFound, ApiError } from "../../hono";
import { clientScope } from "../../policy";
import { invalidCursor, keyset, type Page, type PageRequest } from "../core/paging";
import { byIds, centsIn, clientsInView, eventsInView, leadsInView, salesRowsOf, type ClientRecord, type EventRecord, type LeadRecord, type SalesRecords } from "./sales-rows";

const authorized = (actor: Actor) => {
  if (clientScope(actor) !== "all" && clientScope(actor) !== "own") throw forbidden();
};

// Newest created first, then by id: an order no later change to a record alters,
// so a walk through the portions neither misses one nor gives it twice.
const newestFirst = (table: typeof leads | typeof clients | typeof events) => [
  { column: table.createdAt, type: "timestamp" as const, desc: true, of: (row: { createdAt: Date }) => row.createdAt },
  { column: table.id, type: "uuid" as const, desc: true, of: (row: { id: string }) => row.id },
];

const none: SalesRecords = { clients: [], leads: [], events: [] };
// One portion of the Sales tracker: records of one kind, up to `limit` of them,
// the leads each with all its proposals. Lost leads are left out. Each portion
// reads what its own rows need: the records it names, and by their ids what
// belongs to them.
const portions: Record<SalesPortionKind, (db: DbLike, actor: Actor, request: PageRequest) => Promise<Page<SalesRow>>> = {
  async lead(db, actor, request) {
    const list = keyset<LeadRecord>(newestFirst(leads), request, LIST_PAGE.salesLeads);
    const found = await leadsInView(db, actor, and(ne(leads.status, "lost"), list.where)).orderBy(...list.orderBy).limit(list.limit);
    return list.page(found, async (rows) => {
      const [theirClients, theirEvents] = await Promise.all([
        byIds(rows.map((lead) => lead.clientId), (ids) => clientsInView(db, actor, among(clients.id, ids))),
        byIds(rows.map((lead) => lead.eventId), (ids) => eventsInView(db, actor, among(events.id, ids))),
      ]);
      const make = await salesRowsOf(db, actor, { ...none, leads: rows }, { clients: theirClients, leads: rows, events: theirEvents });
      return rows.flatMap((lead) => [make.leadRow(lead), ...make.proposalRows(lead)]);
    });
  },
  async client(db, actor, request) {
    const list = keyset<ClientRecord>(newestFirst(clients), request, LIST_PAGE.salesClients);
    const found = await clientsInView(db, actor, list.where).orderBy(...list.orderBy).limit(list.limit);
    return list.page(found, async (rows) => {
      const make = await salesRowsOf(db, actor, { ...none, clients: rows }, { ...none, clients: rows });
      return rows.map(make.clientRow);
    });
  },
  async event(db, actor, request) {
    const list = keyset<EventRecord>(newestFirst(events), request, LIST_PAGE.salesEvents);
    const found = await eventsInView(db, actor, list.where).orderBy(...list.orderBy).limit(list.limit);
    return list.page(found, async (rows) => {
      const [theirClients, theirLeads] = await Promise.all([
        byIds(rows.map((event) => event.clientId), (ids) => clientsInView(db, actor, among(clients.id, ids))),
        byIds(rows.map((event) => event.leadId), (ids) => leadsInView(db, actor, among(leads.id, ids))),
      ]);
      const make = await salesRowsOf(db, actor, { ...none, events: rows }, { clients: theirClients, leads: theirLeads, events: rows });
      return rows.map(make.eventRow);
    });
  },
};

// GET /api/sales: the leads with their proposals, then the clients, then the
// events, one portion at a time. A portion's cursor is the kind the next one
// holds, a dot, and that kind's own cursor (empty at its start), so a kind's last
// portion, which may be short or empty, says that more follow. `kind` asks for
// one kind alone.
export async function salesPage(db: DbLike, actor: Actor, request: PageRequest & { kind?: SalesPortionKind } = {}): Promise<Page<SalesRow>> {
  authorized(actor);
  const dot = request.cursor?.indexOf(".") ?? -1;
  const kind = request.cursor === undefined ? request.kind ?? salesPortionKinds[0] : salesPortionKinds.find((each) => each === request.cursor!.slice(0, dot));
  if (!kind || (request.kind && kind !== request.kind)) throw invalidCursor();
  const { rows, next } = await portions[kind](db, actor, { cursor: request.cursor?.slice(dot + 1) || undefined, limit: request.limit });
  const following = request.kind ? undefined : salesPortionKinds[salesPortionKinds.indexOf(kind) + 1];
  return { rows, next: next ? `${kind}.${next}` : following ? `${following}.` : null };
}

// Every record at once, for what adds up or picks from all of them on the
// server (the reports, a card on all proposals). Each root is read as the
// person may see it before anything that belongs to it.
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
  const [clientRows, leadRows, eventRows] = await Promise.all([
    clientsInView(db, actor, ofClient?.client), leadsInView(db, actor, ofClient?.leads), eventsInView(db, actor, ofClient?.events),
  ]);
  const all: SalesRecords = { clients: clientRows, leads: leadRows, events: eventRows };
  const make = await salesRowsOf(db, actor, all, all);
  const lost = leadRows.filter((lead) => lead.status === "lost");
  const rows: SalesRow[] = [
    ...leadRows.filter((lead) => lead.status !== "lost").flatMap((lead) => [make.leadRow(lead), ...make.proposalRows(lead)]),
    ...clientRows.map(make.clientRow),
    ...eventRows.map(make.eventRow),
  ];
  return {
    rows, clientRows, eventRows, proposalRows: make.proposals, money: make.money, eventTotal: make.eventTotal,
    lostProposals: lost.flatMap(make.proposalRows),
    leadStatusOf: new Map(leadRows.map((lead) => [lead.id, lead.status])),
    // The proposal that decides each lead: its win or loss, and its total.
    deciding: new Set(leadRows.flatMap((lead) => make.deciding(lead.id)?.id ?? [])),
  };
}

export async function salesClient(db: DbLike, actor: Actor, clientId: string) {
  const data = await salesDataset(db, actor, clientId);
  if (!data.clientRows.length) throw notFound("Client");
  const clientEvents = [...data.eventRows].sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
  // Every version of the proposals, the earlier ones too.
  const versionRows = await byIds(data.proposalRows.map((proposal) => proposal.id), (ids) =>
    db.select({ id: proposalVersions.id, proposalId: proposalVersions.proposalId, number: proposalVersions.number, totalCents: centsIn(proposalVersions.pricing) })
      .from(proposalVersions).where(and(inArray(proposalVersions.proposalId, ids), eq(proposalVersions.status, "ready"))).orderBy(desc(proposalVersions.number)));
  const snapshots = await byIds(versionRows.map((version) => version.id), (ids) =>
    db.select({ versionId: proposalVersionMappings.versionId, totalCents: centsIn(proposalVersionMappings.data) }).from(proposalVersionMappings).where(inArray(proposalVersionMappings.versionId, ids)));
  const totals = new Map(snapshots.map((snapshot) => [snapshot.versionId, snapshot.totalCents]));
  const eventList = clientEvents.map((event) => ({
    eventId: event.id, title: event.title, status: event.status,
    eventDate: utcToBusinessTime(event.startsAt).date, bookedAt: event.bookedAt?.toISOString() ?? null,
    ...data.money(event.id, data.eventTotal(event)),
    proposals: data.proposalRows.filter((proposal) => event.leadId !== null && proposal.leadId === event.leadId).map((proposal) => ({
      id: proposal.id, title: proposal.title, leadStatus: data.leadStatusOf.get(proposal.leadId)!,
      versions: versionRows.filter((version) => version.proposalId === proposal.id).map((version) => ({
        id: version.id, number: version.number!, totalCents: version.totalCents ?? totals.get(version.id) ?? null,
      })),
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
  const decided = proposalRows.filter((row) => (row.leadStatus === "closed" || row.leadStatus === "lost") && data.deciding.has(row.id));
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
