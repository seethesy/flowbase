import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { eventStatusLabels, type EventStatus } from "../../../shared/core-records";
import { eventStatusForLead, hasEventAt, leadStatusLabels, type LeadStatus } from "../../../shared/leads";
import type { StatusRecordsInput } from "../../../shared/contracts";
import type { PaymentMethod } from "../../../shared/payments";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { beos, eventStatusHistory, events, leads, leadSalespeople, proposalMappings, proposals, proposalVersionMappings, proposalVersions } from "../../db/schema";
import { ApiError } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { ensureBeoDraft, findBeo, syncBeo } from "../beo/beo";
import { buildBeoFromMapping } from "../beo/beo-from-proposal";
import { currentStructuredVersion, generateStructuredBeo } from "../beo/beo-structured";
import { changeEventStatus, eventSnapshot, getEvent, instants, lockEvent, savePaymentMethod, updateEvent } from "../events/events";
import { syncEventHolds } from "../events/holds";
import { startEventPreparation } from "../events/planning";
import { requestEventRecompute } from "../inventory/allocations";
import { holdSentProposalRentals } from "../inventory/reservations";
import { applyMappingToEvent } from "../sales/proposal-mapping";
import { applyDocumentToEvent } from "../sales/proposals";
import { decidingFirst } from "../sales/proposal-lead";
import { writeEventSalespeople } from "../sales/salespeople";
import { ensureLeadClient } from "./client-link";
import { leadTitle, type LeadRow } from "./lead-columns";
import { writeSharedToEvent } from "./shared-details";
import { changeLeadStatusTx, lockLead, type LeadEventCreated } from "./lead-status";

// A lead's event. The first time a lead reaches Closing or Closed, its event is
// made with it, linked both ways, with its BEO: Pending for Closing,
// Confirmed for Closed. From then on the two move together. Closing and
// Closed are Pending and Confirmed, either way round; a lead moved back
// before Closing, or to Lost, cancels its event (the BEO, staffing, pull list
// and payments stay), and an event a person cancels moves its lead to Lost; a
// lead that returns to Closing or Closed gets the same event back. A Finished event is over and stays Finished whatever its lead
// does. There is never a second event, or a second BEO. The BEO, with what the
// lead's proposal holds for the event, is made with the event, whoever or
// whatever made the move; an event that comes back from Canceled without ever
// having had a BEO (a record that held event details before it was ever at
// Closing) gets it then.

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
  // Back from Canceled: the BEO it never had is made now.
  if (event.status === "canceled" && want !== "canceled") {
    await makeBeoOnce(tx, lead, event.id, actor);
    await syncEventHolds(tx, event.id, { reevaluateAll: true });
    await requestEventRecompute(tx, event.id);
  }
  if (paymentMethod) await savePaymentMethod(tx, actor, event.id, paymentMethod);
  return null;
}

// A linked event moved to Pending or Confirmed: its lead moves to Closing or
// Closed with it, recording on its Active proposal what the same move of the
// lead would. A lead at any other status stays where it is: its event was
// brought back after it was canceled.
export async function followEventStatus(
  tx: DbLike,
  leadId: string,
  to: "pending" | "preparation",
  change: { reason: string; manual: boolean; actor: Actor | null; records?: StatusRecordsInput },
) {
  const lead = await lockLead(tx, leadId);
  if (!hasEventAt(lead.status)) return;
  const want: LeadStatus = to === "pending" ? "closing" : "closed";
  if (lead.status === want) return;
  await changeLeadStatusTx(tx, leadId, {
    to: want,
    reason: change.reason || `Event moved to ${eventStatusLabels[to]}`,
    manual: change.manual,
    actor: change.actor,
    fromEvent: true,
    records: change.records,
  });
}

// The proposal the lead's BEO is built from: its signed proposal, else its
// Active one, else its newest.
async function beoProposal(tx: DbLike, leadId: string) {
  const [row] = await tx
    .select({ id: proposals.id, title: proposals.title, currentVersionId: proposals.currentVersionId, createdBy: proposals.createdBy })
    .from(proposals)
    .where(and(eq(proposals.leadId, leadId), isNull(proposals.archivedAt)))
    .orderBy(...decidingFirst)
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
      foodServiceStyle: lead.foodServiceStyle,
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

  await makeBeoOnce(tx, lead, event.id, actor);
  await holdSentRentals(tx, lead, event.id, actor);
  await syncEventHolds(tx, event.id, { reevaluateAll: true });
  await requestEventRecompute(tx, event.id);
  // The preparation steps run the first time the event is Confirmed.
  if (status === "preparation") await startEventPreparation(tx, event.id, actor);
  return { id: event.id, name };
}

type SourceProposal = NonNullable<Awaited<ReturnType<typeof beoProposal>>>;

// Who the steps made with the event act as: the person who moved the lead,
// else the lead's salesperson, whoever added the lead,
// or whoever made the proposal.
function stepOwner(lead: LeadRow, doer: Actor | null, proposalBy: string | null): Actor | null {
  const ownerId = doer?.userId ?? lead.assignedSalespersonId ?? lead.createdBy ?? proposalBy;
  return ownerId ? { userId: ownerId, role: "admin" } : null;
}

// What the proposal held for the event (drinks, linked inventory, staffing)
// is written to it, and the BEO is made: once, for an event that never had a
// BEO (a deleted one counts). These steps act as the person who moved the
// lead, else as the lead's salesperson, whoever
// added the lead, or whoever made the proposal. With nobody at all, the BEO is
// still made, as a draft of the event that nobody owns.
async function makeBeoOnce(tx: DbLike, lead: LeadRow, eventId: string, doer: Actor | null) {
  const [had] = await tx.select({ id: beos.id }).from(beos).where(eq(beos.eventId, eventId)).limit(1);
  if (had) return;
  const proposal = await beoProposal(tx, lead.id);
  const owner = stepOwner(lead, doer, proposal?.createdBy ?? null);
  if (owner && proposal) await applyProposal(tx, owner, eventId, proposal);
  await makeBeo(tx, owner, eventId, proposal);
}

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
    // Staffing slots need the event's end time (a mapping with staffing isn't
    // saved before the lead has one); an end time cleared since leaves them out.
    const [event] = await tx.select({ endsAt: events.endsAt }).from(events).where(eq(events.id, eventId));
    await applyMappingToEvent(tx, owner, proposal.id, eventId, event?.endsAt ? mapping : { ...mapping, staffing: [] });
  }
}

// The rentals the lead's sent proposal holds, held on its new event: sending
// holds rentals only on an event that exists, so a proposal sent before the
// lead had one has held nothing yet. Of the lead's sent proposals, the one the
// BEO would be built from (signed, else Active, else newest)
// holds what its newest sent version's confirmed mapping holds, as sending it
// would have.
async function holdSentRentals(tx: DbLike, lead: LeadRow, eventId: string, doer: Actor | null) {
  const [sent] = await tx
    .select({ proposalId: proposals.id, versionId: proposalVersions.id, createdBy: proposals.createdBy })
    .from(proposalVersions)
    .innerJoin(proposals, eq(proposals.id, proposalVersions.proposalId))
    .where(and(eq(proposals.leadId, lead.id), isNull(proposals.archivedAt), isNotNull(proposalVersions.sentAt)))
    .orderBy(...decidingFirst, desc(proposalVersions.number))
    .limit(1);
  if (!sent) return;
  const owner = stepOwner(lead, doer, sent.createdBy);
  const mapping = await versionMapping(tx, sent.proposalId, sent.versionId);
  if (owner && mapping) await holdSentProposalRentals(tx, owner, eventId, mapping);
}

// A version's confirmed mapping: its own copy, else the proposal's mapping
// when it is that version's.
async function versionMapping(tx: DbLike, proposalId: string, versionId: string) {
  const [own] = await tx.select({ data: proposalVersionMappings.data }).from(proposalVersionMappings)
    .where(and(eq(proposalVersionMappings.versionId, versionId), isNull(proposalVersionMappings.archivedAt)));
  if (own) return own.data;
  const [current] = await tx.select({ data: proposalMappings.data }).from(proposalMappings)
    .where(and(eq(proposalMappings.proposalId, proposalId), eq(proposalMappings.versionId, versionId), isNull(proposalMappings.archivedAt)));
  return current?.data ?? null;
}

// The event's BEO, made with the event: from the proposal's structured
// version or its confirmed mapping, else a draft of the event as it stands
// (blank when the lead has no proposal).
async function makeBeo(tx: DbLike, owner: Actor | null, eventId: string, proposal: SourceProposal | null) {
  if (await findBeo(tx, eventId, true)) return;
  if (proposal && owner) {
    const structured = await currentStructuredVersion(tx, proposal.id);
    if (structured) return generateStructuredBeo(tx, owner, eventId, structured);
    const mapping = await confirmedMapping(tx, proposal);
    if (mapping) return buildBeoFromMapping(tx, owner, eventId, proposal, mapping);
  }
  await ensureBeoDraft(tx, owner?.userId ?? null, eventId);
  if (proposal?.currentVersionId)
    await tx.update(beos)
      .set({ sourceProposalId: proposal.id, sourceVersionId: proposal.currentVersionId })
      .where(eq(beos.eventId, eventId));
}

// The name a lead shows and its service style are its event's too, on any event
// it has, a Canceled one included. `prior` is the lead as it was before the
// save, and `foodServiceStyle` the one the save sets, if it does: only what the
// save changed is written, so a change made on the event since stays.
export async function writeLeadDetailsToEvent(tx: DbLike, actor: Actor, leadId: string, prior: LeadRow, foodServiceStyle?: string) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
  if (!lead?.eventId) return;
  const title = leadTitle(lead.eventName, lead.name);
  const renamed = title !== leadTitle(prior.eventName, prior.name);
  if (!renamed && foodServiceStyle === undefined) return;
  await lockEvent(tx, lead.eventId);
  if (await writeSharedToEvent(tx, actor, lead.eventId, { ...(renamed && { title }), foodServiceStyle }))
    await syncBeoAfterEdit(tx as unknown as Db, actor, lead.eventId);
}

// As after any edit of the event: its BEO is compared with its last
// snapshot. A failed check never fails the save (it is undone on its own).
async function syncBeoAfterEdit(db: Db, actor: Actor, eventId: string) {
  try {
    await db.transaction((inner) => syncBeo(inner, actor, eventId));
  } catch (error) {
    console.error(JSON.stringify({ event: "beo_sync_failed", eventId, message: error instanceof Error ? error.message : String(error) }));
  }
}

// The event details a proposal's editor changes (its header fields and Edit
// fields) are saved on the lead and, when the lead has an event that isn't
// Canceled or archived, on that event too: an edit of the event by the same
// person, with its history, planning and BEO checks, inside the transaction
// that saves the lead, so the two are saved together or not at all. `prior` is
// the lead as it was before the save; only what the save changed is written,
// so anything edited on the event since stays. An event the person can't open
// is left as it is, and a lead's date or start time cleared leaves the event's.
export async function writeProposalDetailsToEvent(tx: DbLike, actor: Actor, leadId: string, prior: LeadRow) {
  const db = tx as unknown as Db;
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead?.eventId) return;
  const [row] = await db
    .select({ id: events.id, status: events.status })
    .from(events)
    .where(and(eq(events.id, lead.eventId), isNull(events.archivedAt)));
  if (!row || row.status === "canceled") return;
  // The name is written with every save of the lead (writeLeadDetailsToEvent).
  const changes = {
    ...(lead.eventType !== prior.eventType && { eventType: lead.eventType }),
    ...(lead.eventDate !== prior.eventDate && lead.eventDate && { date: lead.eventDate }),
    ...(lead.startTime !== prior.startTime && lead.startTime && { startTime: lead.startTime }),
    ...(lead.endTime !== prior.endTime && { endTime: lead.endTime }),
    ...(lead.guestCount !== prior.guestCount && { guestCount: lead.guestCount }),
    ...(lead.location !== prior.location && { address: lead.location }),
    ...(lead.venueId !== prior.venueId && { venueId: lead.venueId }),
    ...(lead.clientId !== prior.clientId && { clientId: lead.clientId }),
    ...(lead.pocContactId !== prior.pocContactId && { pocContactId: lead.pocContactId }),
  };
  if (!Object.keys(changes).length) return;
  let event;
  try {
    event = await getEvent(db, actor, row.id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return;
    throw error;
  }
  await updateEvent(db, actor, row.id, {
    title: event.title,
    date: event.date,
    startTime: event.startTime,
    endTime: event.endTime,
    clientId: event.client?.id ?? null,
    pocContactId: event.pocContactId,
    venueId: event.venue?.id ?? null,
    address: event.address,
    eventType: event.eventType,
    serviceType: event.serviceType,
    foodServiceStyle: event.foodServiceStyle,
    guestCount: event.guestCount,
    servingsCount: event.servingsCount,
    dressCode: event.dressCode,
    arrivalTime: event.arrivalTime,
    status: event.status,
    ...changes,
    updatedAt: event.updatedAt,
  });
  await syncBeoAfterEdit(db, actor, row.id);
}
