import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { eventStatusLabels, type EventStatus } from "../../../shared/core-records";
import { eventStatusForLead, hasEventAt, leadStatusLabels, type LeadStatus } from "../../../shared/leads";
import type { PaymentMethod } from "../../../shared/payments";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { beos, eventStatusHistory, events, leads, leadSalespeople, proposalMappings, proposals, proposalVersions } from "../../db/schema";
import { emitDomainEvent } from "../../jobs/queue";
import { ensureBeoDraft, findBeo } from "../beo/beo";
import { buildBeoFromMapping } from "../beo/beo-from-proposal";
import { currentStructuredVersion, generateStructuredBeo } from "../beo/beo-structured";
import { changeEventStatus, eventSnapshot, instants, lockEvent, savePaymentMethod } from "../events/events";
import { syncEventHolds } from "../events/holds";
import { startEventPreparation } from "../events/planning";
import { requestEventRecompute } from "../inventory/allocations";
import { applyMappingToEvent } from "../sales/proposal-mapping";
import { applyDocumentToEvent } from "../sales/proposals";
import { writeEventSalespeople } from "../sales/salespeople";
import { ensureLeadClient } from "./client-link";
import { leadTitle, type LeadRow } from "./lead-columns";
import { changeLeadStatusTx, lockLead, type LeadEventCreated } from "./lead-status";

// A lead's event. The first time a lead reaches Closing or Closed, its event is
// made with it, linked both ways, with its BEO: Pending for Closing,
// Preparation for Closed. From then on the two move together. Closing and
// Closed are Pending and Preparation, either way round; a lead moved back
// before Closing, or to Lost, cancels its event (the BEO, staffing, pull list
// and payments stay); a lead that returns to Closing or Closed gets the same
// event back. A Finished event is over and stays Finished whatever its lead
// does. There is never a second event, or a second BEO.

// The lead's status change moves its event, inside the same transaction.
// Answers the event when this change made it.
export async function syncLeadEvent(
  tx: DbLike,
  leadId: string,
  change: { to: LeadStatus; actor: Actor | null; paymentMethod?: PaymentMethod | null },
): Promise<LeadEventCreated | null> {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) return null;
  const { to, actor } = change;
  const paymentMethod = to === "closing" ? change.paymentMethod : null;
  if (!lead.eventId) {
    if (!hasEventAt(to)) return null;
    const created = await makeEvent(tx, lead, eventStatusForLead(to), actor);
    if (paymentMethod) await savePaymentMethod(tx, actor, created.id, paymentMethod);
    return created;
  }
  const event = await lockEvent(tx, lead.eventId);
  const want: EventStatus = hasEventAt(to) ? eventStatusForLead(to) : "canceled";
  if (event.status !== want && event.status !== "finished")
    await changeEventStatus(tx, event.id, {
      to: want,
      reason: `Lead moved to ${leadStatusLabels[to]}`,
      manual: false,
      actor,
      fromLead: true,
    });
  if (paymentMethod) await savePaymentMethod(tx, actor, event.id, paymentMethod);
  return null;
}

// A linked event moved to Pending or Preparation: its lead moves to Closing or
// Closed with it. A person's change moves the lead's proposals too, as a
// change on the lead does.
export async function followEventStatus(
  tx: DbLike,
  leadId: string,
  to: "pending" | "preparation",
  change: { reason: string; manual: boolean; actor: Actor | null },
) {
  const lead = await lockLead(tx, leadId);
  const want: LeadStatus = to === "pending" ? "closing" : "closed";
  if (lead.status === want) return;
  await changeLeadStatusTx(tx, leadId, {
    to: want,
    reason: change.reason || `Event moved to ${eventStatusLabels[to]}`,
    manual: change.manual,
    actor: change.actor,
    fromEvent: true,
  });
}

// The proposal the lead's BEO is built from: its signed (Closed) proposal, else
// its Active one, else its newest. A lost proposal is never the source.
async function beoProposal(tx: DbLike, leadId: string) {
  const [row] = await tx
    .select({ id: proposals.id, title: proposals.title, currentVersionId: proposals.currentVersionId })
    .from(proposals)
    .where(and(eq(proposals.leadId, leadId), isNull(proposals.archivedAt), ne(proposals.stage, "lost")))
    .orderBy(sql`(${proposals.stage} = 'closed') desc`, desc(proposals.active), desc(proposals.createdAt))
    .limit(1);
  return row ?? null;
}

async function makeEvent(tx: DbLike, lead: LeadRow, status: EventStatus, actor: Actor | null): Promise<LeadEventCreated> {
  const name = leadTitle(lead.eventName, lead.name);
  // The matched client, else one made from the lead's contact.
  const clientId = await ensureLeadClient(tx, actor, lead.id);
  const [linked] = await tx.select({ pocContactId: leads.pocContactId }).from(leads).where(eq(leads.id, lead.id));
  // A lead with no date yet makes an event with no date yet.
  const date = lead.eventDate ?? utcToBusinessTime(lead.receivedAt).date;
  const [event] = await tx
    .insert(events)
    .values({
      title: name,
      ...instants({ date, startTime: lead.startTime ?? "12:00", endTime: lead.endTime }),
      dateTbd: lead.eventDate === null,
      eventType: lead.eventType,
      guestCount: lead.guestCount,
      address: lead.location,
      venueId: lead.venueId,
      clientId,
      pocContactId: linked?.pocContactId ?? null,
      leadId: lead.id,
      status,
      channel: lead.channel,
      receivedAt: lead.receivedAt,
      createdBy: actor?.userId ?? null,
      updatedBy: actor?.userId ?? null,
    })
    .returning({ id: events.id });
  await tx.update(leads).set({ eventId: event.id }).where(eq(leads.id, lead.id));
  const salespeople = await tx
    .select({ userId: leadSalespeople.userId })
    .from(leadSalespeople)
    .where(eq(leadSalespeople.leadId, lead.id))
    .orderBy(asc(leadSalespeople.position), asc(leadSalespeople.createdAt));
  await writeEventSalespeople(tx, actor, event.id, salespeople.length ? salespeople.map((row) => row.userId) : lead.assignedSalespersonId ? [lead.assignedSalespersonId] : []);
  // History and audit: made from the lead, by Flowbase.
  const origin = `From lead ${name}`;
  await tx.insert(eventStatusHistory).values({ eventId: event.id, fromStatus: null, toStatus: status, reason: origin, manual: false });
  await writeAudit(tx, null, {
    entityType: "event",
    entityId: event.id,
    action: "create",
    before: null,
    after: { ...(await eventSnapshot(tx, event.id)), origin },
  });
  await emitDomainEvent(tx, { name: "event.created", entityId: event.id });
  await emitDomainEvent(tx, { name: "lead.event_created", entityId: lead.id, data: { eventId: event.id, status } });

  // What the proposal held for the event (drinks, linked inventory, staffing)
  // is written to it, and the BEO is made, once. These steps act as the person
  // who moved the lead; when the system moved it, as the lead's salesperson.
  const ownerId = actor?.userId ?? lead.assignedSalespersonId ?? lead.createdBy;
  if (ownerId) {
    const owner: Actor = { userId: ownerId, role: "admin" };
    const proposal = await beoProposal(tx, lead.id);
    if (proposal) await applyProposal(tx, owner, event.id, proposal);
    await makeBeo(tx, owner, event.id, proposal);
  }
  await syncEventHolds(tx, event.id, { reevaluateAll: true });
  await requestEventRecompute(tx, event.id);
  // Automatic tasks and the other preparation steps run the first time the
  // event is in Preparation.
  if (status === "preparation") await startEventPreparation(tx, event.id, actor);
  return { id: event.id, name };
}

type SourceProposal = NonNullable<Awaited<ReturnType<typeof beoProposal>>>;

const confirmedMapping = async (tx: DbLike, proposal: SourceProposal) => {
  const [mapped] = await tx.select().from(proposalMappings)
    .where(and(eq(proposalMappings.proposalId, proposal.id), isNull(proposalMappings.archivedAt)));
  return proposal.currentVersionId && mapped?.versionId === proposal.currentVersionId ? mapped.data : null;
};

async function applyProposal(tx: DbLike, owner: Actor, eventId: string, proposal: SourceProposal) {
  if (!proposal.currentVersionId) return;
  const [version] = await tx.select({ document: proposalVersions.document }).from(proposalVersions)
    .where(eq(proposalVersions.id, proposal.currentVersionId));
  if (version?.document) await applyDocumentToEvent(tx, owner, eventId, structuredDocumentSchema.parse(version.document));
  const mapping = await confirmedMapping(tx, proposal);
  if (mapping) {
    // Staffing slots need the event's end time; without one they wait for it.
    const [event] = await tx.select({ endsAt: events.endsAt }).from(events).where(eq(events.id, eventId));
    await applyMappingToEvent(tx, owner, proposal.id, eventId, event?.endsAt ? mapping : { ...mapping, staffing: [] });
  }
}

// The event's BEO, made with the event: from the proposal's structured
// version or its confirmed mapping, else a draft of the event as it stands
// (blank when the lead has no proposal).
async function makeBeo(tx: DbLike, owner: Actor, eventId: string, proposal: SourceProposal | null) {
  if (await findBeo(tx, eventId, true)) return;
  if (proposal) {
    const structured = await currentStructuredVersion(tx, proposal.id);
    if (structured) return generateStructuredBeo(tx, owner, eventId, structured);
    const mapping = await confirmedMapping(tx, proposal);
    if (mapping) return buildBeoFromMapping(tx, owner, eventId, proposal, mapping);
  }
  await ensureBeoDraft(tx, owner.userId, eventId);
  if (proposal?.currentVersionId)
    await tx.update(beos)
      .set({ sourceProposalId: proposal.id, sourceVersionId: proposal.currentVersionId })
      .where(eq(beos.eventId, eventId));
}
