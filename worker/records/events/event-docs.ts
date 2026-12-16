import { and, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { CreatableEventDocType, EventDocLink, EventDocs } from "../../../shared/event-hub";
import { proposalPath } from "../../../shared/proposals";
import { can } from "../../../shared/policy";
import { canSeePayments } from "../../../shared/visibility";
import type { Db, DbLike } from "../../db/client";
import {
  attachments,
  beos,
  contracts,
  events,
  invoices,
  paymentScheduleItems,
  payments,
  proposals,
  proposalVersions,
} from "../../db/schema";
import { writeAudit } from "../../audit/log";
import { ApiError, forbidden } from "../../hono";
import { ensureBeoDraft } from "../beo/beo";
import { ensureEventInvoice } from "../sales/invoices";
import { ensureLeadProposal } from "../sales/proposals";
import { getEvent, lockVisibleEvent } from "./events";

// The Event Details Documents buttons: this event's Active
// proposal page, its latest signed contract in the document view, its payments
// (the event page's Payments card) and its BEO. Every link is an app
// page, so opening never downloads. A type the viewer may not see is hidden.
const none = (allowed: boolean, creatable = false): EventDocLink => ({ allowed, url: null, external: false, ...(creatable && { creatable }) });

// Who may make each document from the Documents menu: whoever could
// make it today (a new proposal, Generate BEO, an invoice).
type EventForDocs = { assignedSalespersonId: string | null; salespersonIds?: readonly string[] | null };
const mayCreate: Record<CreatableEventDocType, (actor: Actor, event: EventForDocs) => boolean> = {
  proposal: (actor) => can(actor, "proposals.read") && can(actor, "proposals.write"),
  beo: (actor) => can(actor, "beos.read") && can(actor, "events.write"),
  invoice: (actor, event) => invoiceAllowed(actor, event),
};
const invoiceAllowed = (actor: Actor, event: EventForDocs) =>
  can(actor, "payments.record") && canSeePayments(actor, { assignedSalespersonId: event.assignedSalespersonId, salespersonIds: event.salespersonIds });

const beoUrl = (eventId: string, id: string) => `/events/${eventId}/beo/${id}`;
const invoiceUrl = (id: string) => `/sales/invoices/${id}`;
// A proposal with no version yet opens in the structured editor, filled from
// the default template and the record's current fields (New from
// template); one with a version opens its page.
const proposalUrl = (id: string, hasVersion: boolean) => (hasVersion ? proposalPath(id) : `${proposalPath(id)}/edit?new=template`);

export async function getEventDocs(db: Db, actor: Actor, eventId: string): Promise<EventDocs> {
  const event = await getEvent(db, actor, eventId);
  // An internal event's Documents menu has its BEO only.
  if (event.internal)
    return { proposal: none(false), contract: none(false), payment: none(false), beo: await beoLink(db, actor, event), invoice: none(false) };
  const proposalAllowed = can(actor, "proposals.read");
  // A proposal belongs to the event's lead: an event made without a lead has
  // none, and none can be made for it.
  const leadId = event.lead?.id ?? null;
  let proposal = none(proposalAllowed, leadId !== null && mayCreate.proposal(actor, event));
  let contract = none(proposalAllowed);
  if (proposalAllowed) {
    // The lead's Active proposal's page (its newest proposal when none is
    // marked).
    const ofLead = leadId ? and(eq(proposals.leadId, leadId), isNull(proposals.archivedAt)) : sql`false`;
    const [active] = await db
      .select({ id: proposals.id, updatedAt: proposals.updatedAt })
      .from(proposals)
      .where(ofLead)
      .orderBy(desc(proposals.active), desc(proposals.createdAt), desc(proposals.id))
      .limit(1);
    const [proposalCount] = await db.select({ total: count() }).from(proposals).where(ofLead);
    if (active) {
      // Its newest version and when it was made.
      const [latest] = await db.select({ number: proposalVersions.number, createdAt: proposalVersions.createdAt }).from(proposalVersions)
        .where(and(eq(proposalVersions.proposalId, active.id), isNull(proposalVersions.archivedAt), isNotNull(proposalVersions.number)))
        .orderBy(desc(proposalVersions.number)).limit(1);
      proposal = {
        allowed: true, url: proposalPath(active.id), external: false, more: Math.max(0, proposalCount.total - 1),
        version: latest ? `v${latest.number}` : null, at: (latest?.createdAt ?? active.updatedAt).toISOString(),
      };
    }
    // The latest signed contract's file in the full-page
    // document view, which shows it inline and never downloads.
    const [signedContract] = await db
      .select({ id: attachments.id, documentId: attachments.documentId })
      .from(contracts)
      .innerJoin(attachments, eq(attachments.id, contracts.attachmentId))
      .where(and(
        eq(contracts.eventId, eventId),
        isNull(contracts.archivedAt),
        isNotNull(contracts.attachmentId),
        isNull(attachments.archivedAt),
        eq(attachments.status, "ready"),
      ))
      .orderBy(desc(contracts.signedAt))
      .limit(1);
    if (signedContract) contract = { allowed: true, url: `/documents/${signedContract.documentId ?? signedContract.id}`, external: false };
  }

  const paymentAllowed = canSeePayments(actor, { assignedSalespersonId: event.assignedSalespersonId, salespersonIds: event.salespeople?.map((person) => person.id) });
  let payment = none(paymentAllowed);
  if (paymentAllowed) {
    const [scheduled] = await db.select({ id: paymentScheduleItems.id }).from(paymentScheduleItems)
      .where(and(eq(paymentScheduleItems.eventId, eventId), isNull(paymentScheduleItems.archivedAt))).limit(1);
    const [received] = scheduled ? [] : await db.select({ id: payments.id }).from(payments)
      .where(and(eq(payments.eventId, eventId), isNull(payments.archivedAt))).limit(1);
    if (scheduled || received) payment = { allowed: true, url: `/events/${eventId}?tab=payments`, external: false };
  }

  const beo = await beoLink(db, actor, event);

  // The event's invoice (one per event), for those who see invoices.
  const invoiceVisible = invoiceAllowed(actor, event);
  let invoice = none(invoiceVisible, invoiceVisible);
  if (invoiceVisible) {
    const [row] = await db.select({ id: invoices.id, archivedAt: invoices.archivedAt, number: invoices.number, updatedAt: invoices.updatedAt }).from(invoices)
      .where(eq(invoices.eventId, eventId)).limit(1);
    if (row && !row.archivedAt) invoice = { allowed: true, url: invoiceUrl(row.id), external: false, version: row.number, at: row.updatedAt.toISOString() };
    // An archived invoice still holds the event's one invoice: nothing to make.
    else if (row) invoice = none(true);
  }
  return { proposal, contract, payment, beo, invoice };
}

async function beoLink(db: Db, actor: Actor, event: EventForDocs & { id: string }): Promise<EventDocLink> {
  const beoAllowed = can(actor, "beos.read");
  if (!beoAllowed) return none(false, mayCreate.beo(actor, event));
  const [row] = await db.select({ id: beos.id, updatedAt: beos.updatedAt }).from(beos)
    .where(and(eq(beos.eventId, event.id), isNull(beos.archivedAt)))
    .orderBy(desc(beos.createdAt)).limit(1);
  // A BEO has no versions: its state is when it last changed.
  return row ? { allowed: true, url: beoUrl(event.id, row.id), external: false, version: null, at: row.updatedAt.toISOString() }
    : none(true, mayCreate.beo(actor, event));
}

// The Documents menu's "Not created yet" row. Makes the event's
// Proposal, BEO or Invoice from its default template and the record's current
// fields, unless one is there already, and answers the link to open. The event
// row is locked first, so a double click, two menus or two people never make a
// second one: the later call opens the one the first made. Each one made is
// written to the event's History as made from the Documents menu.
export async function ensureEventDoc(db: Db, actor: Actor, eventId: string, type: CreatableEventDocType): Promise<EventDocLink> {
  return db.transaction(async (tx) => {
    const event = await lockVisibleEvent(tx, actor, eventId);
    // An internal event has no proposal or invoice.
    if (event.internal && type !== "beo")
      throw new ApiError(400, "INTERNAL_EVENT", `An internal event has no ${type}.`);
    if (!mayCreate[type](actor, event)) throw forbidden();
    const { url, created } = await ensureOne(tx, actor, eventId, type);
    if (created)
      await writeAudit(tx, actor, {
        entityType: "event",
        entityId: eventId,
        action: "update",
        before: { [type]: null },
        after: { [type]: "Created from the Documents menu" },
      });
    return { allowed: true, url, external: false };
  });
}

async function ensureOne(tx: DbLike, actor: Actor, eventId: string, type: CreatableEventDocType) {
  if (type === "proposal") {
    const [event] = await tx.select({ leadId: events.leadId }).from(events).where(eq(events.id, eventId));
    if (!event?.leadId) throw new ApiError(400, "NO_LEAD", "A proposal belongs to a lead. This event was made without one.");
    const proposal = await ensureLeadProposal(tx, actor, event.leadId);
    return { url: proposalUrl(proposal.id, proposal.hasVersion), created: proposal.created };
  }
  if (type === "beo") {
    const created = await ensureBeoDraft(tx, actor.userId, eventId);
    const [row] = await tx.select({ id: beos.id }).from(beos)
      .where(and(eq(beos.eventId, eventId), isNull(beos.archivedAt)))
      .orderBy(desc(beos.createdAt)).limit(1);
    return { url: beoUrl(eventId, row.id), created };
  }
  const [existing] = await tx.select({ id: invoices.id, archivedAt: invoices.archivedAt }).from(invoices).where(eq(invoices.eventId, eventId));
  if (existing?.archivedAt) throw new ApiError(409, "INVOICE_ARCHIVED", "This event's invoice was archived. Restore it from Sales › Invoices.");
  const row = existing ?? (await ensureEventInvoice(tx, actor, eventId));
  return { url: invoiceUrl(row.id), created: !existing };
}
