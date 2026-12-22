import { and, desc, eq, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { DbLike } from "../../db/client";
import { contracts, events, leads, proposals } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { leadTitle } from "../leads/lead-columns";
import { visibleLeads } from "../leads/leads";
import { visibleEvents } from "../events/events";
import type { DrinksRecord } from "../events/drinks";
import { lostLeadRefusal, takesNewVersions } from "../../../shared/proposals";
import { businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// A proposal belongs to a lead. This is what proposal code reads of that lead,
// and how it finds the lead's event: the proposal's facts (title, guests,
// client, salesperson) are the lead's; the event-side work a proposal feeds
// (drinks, linked inventory, staffing, planning) exists only once the lead has
// an event that isn't Canceled.

export type ProposalLead = {
  id: string;
  title: string;
  guestCount: number | null;
  assignedSalespersonId: string | null;
  clientId: string | null;
  status: (typeof leads.$inferSelect)["status"];
  archivedAt: Date | null;
  // The lead's event while it has one that isn't Canceled.
  eventId: string | null;
};

// The lead's event, unless it is Canceled.
export const liveEventOfLeadSql = (leadId: SQL | typeof proposals.leadId | typeof leads.id) =>
  sql<string | null>`(select e.id from ${events} e where e.lead_id = ${leadId} and e.status <> 'canceled' limit 1)`;

export async function liveEventOfLead(db: DbLike, leadId: string): Promise<string | null> {
  const [event] = await db.select({ id: events.id }).from(events).where(and(eq(events.leadId, leadId), ne(events.status, "canceled")));
  return event?.id ?? null;
}

// In a query on `proposals`: the event of the proposal's lead, Canceled or
// not; null while the lead has none.
export const eventOfProposalSql = sql<string | null>`(select e.id from ${events} e where e.lead_id = ${proposals.leadId} limit 1)`;

// In a query on `proposals`: the proposals of these events' leads.
export const proposalsOfEvents = (eventIds: readonly string[]): SQL =>
  eventIds.length
    ? sql`${proposals.leadId} in (select e.lead_id from ${events} e where e.id in (${sql.join(eventIds.map((id) => sql`${id}::uuid`), sql`, `)}))`
    : sql`false`;

// In a query on `proposals`: the proposal's lead isn't Lost. A Lost lead's
// proposals feed no total, event list or BEO, and take no new version.
export const leadNotLost = sql`exists (select 1 from ${leads} l where l.id = ${proposals.leadId} and l.status <> 'lost')`;

// In a query on `proposals`: the order that puts a lead's deciding proposal
// first: the one with a signed contract, else the Active one, else the newest.
export const decidingFirst = [
  sql`exists (select 1 from ${contracts} c where c.proposal_id = ${proposals.id} and c.archived_at is null) desc`,
  desc(proposals.active),
  desc(proposals.createdAt),
];

// Refuses a new version (or its review) for a Lost lead's proposal.
export async function refuseLostLead(db: DbLike, leadId: string) {
  const [lead] = await db.select({ status: leads.status }).from(leads).where(eq(leads.id, leadId));
  if (!lead || !takesNewVersions(lead.status)) throw new ApiError(409, "INVALID_TRANSITION", lostLeadRefusal);
}

// The lead an event was made from; null for an event with no lead (or none found).
export async function leadOfEvent(db: DbLike, eventId: string): Promise<string | null> {
  const [event] = await db.select({ leadId: events.leadId }).from(events).where(eq(events.id, eventId));
  return event?.leadId ?? null;
}

export async function proposalLead(db: DbLike, leadId: string, options: { lock?: boolean } = {}): Promise<ProposalLead | null> {
  const query = db.select().from(leads).where(eq(leads.id, leadId));
  const [lead] = options.lock ? await query.for("update") : await query;
  if (!lead) return null;
  return {
    id: lead.id,
    title: leadTitle(lead.eventName, lead.name),
    guestCount: lead.guestCount,
    assignedSalespersonId: lead.assignedSalespersonId,
    clientId: lead.clientId,
    status: lead.status,
    archivedAt: lead.archivedAt,
    eventId: await liveEventOfLead(db, leadId),
  };
}

// In a query on `proposals`: the actor may see the proposal's lead, or the
// lead's event (its production team works from the proposal too).
export function visibleProposals(actor: Actor): SQL | undefined {
  const lead = visibleLeads(actor);
  const event = visibleEvents(actor);
  if (!lead || !event) return undefined;
  return or(
    sql`exists (select 1 from ${leads} where ${leads.id} = ${proposals.leadId} and ${lead})`,
    sql`exists (select 1 from ${events} where ${events.leadId} = ${proposals.leadId} and ${event})`,
  );
}

// A lead whose proposals the actor may see; otherwise 404 for the proposal.
export async function requireVisibleProposalLead(db: DbLike, actor: Actor, leadId: string) {
  const lead = visibleLeads(actor);
  const event = visibleEvents(actor);
  const [row] = await db.select({ id: leads.id }).from(leads).where(and(
    eq(leads.id, leadId),
    isNull(leads.archivedAt),
    lead && event
      ? or(lead, sql`exists (select 1 from ${events} where ${events.leadId} = ${leads.id} and ${event})`)
      : undefined,
  ));
  if (!row) throw notFound("Proposal");
}

// A lead may have no client before Closing, but nothing is signed for it until
// one is attached.
export async function requireLeadClient(db: DbLike, leadId: string) {
  const [row] = await db.select({ clientId: leads.clientId }).from(leads).where(eq(leads.id, leadId));
  if (!row?.clientId)
    throw new ApiError(409, "CLIENT_REQUIRED", "Attach a client to the lead first.");
}

// What the Drinks calculations read for a proposal's lead: its event while it
// has one that isn't Canceled, else the lead's own guests, date and times (a
// lead with no date counts from today, at noon).
export async function drinksRecordOfLead(db: DbLike, leadId: string): Promise<DrinksRecord & { eventId: string | null }> {
  const [event] = await db.select().from(events).where(and(eq(events.leadId, leadId), ne(events.status, "canceled")));
  if (event) return { ...event, eventId: event.id };
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) throw notFound("Lead");
  const date = lead.eventDate ?? utcToBusinessTime(new Date()).date;
  const instant = (time: string | null, fallback: Date | null) => {
    if (!time) return fallback;
    try {
      return businessTimeToUtc(date, time);
    } catch {
      return fallback;
    }
  };
  const startsAt = instant(lead.startTime, null) ?? businessTimeToUtc(date, "12:00");
  let endsAt = lead.eventDate && lead.startTime ? instant(lead.endTime, null) : null;
  // An end before the start is the next day.
  if (endsAt && endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 86_400_000);
  return { id: lead.id, guestCount: lead.guestCount, servingsCount: null, startsAt, endsAt, eventId: null };
}
