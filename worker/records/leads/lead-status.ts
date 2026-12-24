import { eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { leadStatusLabels, type LeadStatus, type LostDetails } from "../../../shared/leads";
import type { StatusRecordsInput } from "../../../shared/contracts";
import type { PaymentMethod } from "../../../shared/payments";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { leads, leadStatusHistory } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { leadSnapshot } from "./lead-audit";

// A lead's status changes. Every change, a person's or the system's, records
// who, when and why in lead_status_history, writes the lead's audit row and
// emits lead.status_changed, all in the caller's transaction. The lead's event
// is made or moved in the same transaction.

export type LeadStatusMove = {
  to: LeadStatus;
  reason: string;
  manual: boolean;
  // null when the system made the change.
  actor: Actor | null;
  // Picked with a move to Closing; kept for the lead's event.
  paymentMethod?: PaymentMethod | null;
  // Entered with a move to Lost; what is left out stays as the lead has it.
  lost?: LostDetails;
  // The lead's event made the change: the event isn't moved back.
  fromEvent?: boolean;
  // What the person's move records on the lead's Active proposal: when it was
  // sent (P Sent, Closed) and its signed contract (Closed).
  records?: StatusRecordsInput;
};

// The event a status change just made, for the "Event created" notice.
export type LeadEventCreated = { id: string; name: string };

// Locked so two changes to the same lead can't both succeed.
export async function lockLead(tx: DbLike, id: string) {
  const [row] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
  if (!row) throw notFound("Lead");
  return row;
}

const sameStatus = (status: LeadStatus) =>
  new ApiError(409, "INVALID_TRANSITION", `The lead is already ${leadStatusLabels[status]}.`);

export { mayOverrideLeadStatus } from "../../../shared/policy";

export async function changeLeadStatusTx(tx: DbLike, id: string, change: LeadStatusMove): Promise<{ from: LeadStatus; eventCreated: LeadEventCreated | null }> {
  const current = await lockLead(tx, id);
  if (current.status === change.to) throw sameStatus(change.to);
  const from = current.status;
  const { to, reason, manual, actor } = change;
  if (actor && change.records?.sent && (to === "p_sent" || to === "closed")) {
    const { recordSentOnMove } = await import("../sales/contracts");
    await recordSentOnMove(tx, actor, id, change.records.sent);
  }
  const before = await leadSnapshot(tx, id);
  await tx
    .update(leads)
    .set({
      status: to,
      // Lost keeps its reason as the lead's note, with what else was entered.
      ...(to === "lost" && { ...(reason && { lostReason: reason }), ...change.lost }),
      // The first move on from Inquiry is the first response.
      ...(from === "inquiry" && to !== "lost" && !current.firstRespondedAt && { firstRespondedAt: new Date() }),
      updatedBy: actor?.userId ?? null,
    })
    .where(eq(leads.id, id));
  await tx.insert(leadStatusHistory).values({
    leadId: id,
    fromStatus: from,
    toStatus: to,
    reason,
    manual,
    createdBy: actor?.userId ?? null,
    updatedBy: actor?.userId ?? null,
  });
  await writeAudit(tx, actor, { entityType: "lead", entityId: id, action: "update", before, after: await leadSnapshot(tx, id) });
  await emitDomainEvent(tx, {
    name: "lead.status_changed",
    entityId: id,
    data: { from, to, manual, ...(to === "lost" && { reason }) },
  });
  // Reaching P Creation by any path starts the lead's proposal, unless it
  // already has one.
  if (to === "p_creation") {
    const { startProposalAtPCreation } = await import("../sales/proposals");
    await startProposalAtPCreation(tx, actor, id);
  }
  // The lead's event is made the first time the lead reaches Closing or Closed
  // and follows it from then on (lead-event.ts).
  let eventCreated: LeadEventCreated | null = null;
  if (!change.fromEvent) {
    const { syncLeadEvent } = await import("./lead-event");
    eventCreated = await syncLeadEvent(tx, id, { to, actor, paymentMethod: change.paymentMethod });
  }
  if (actor && change.records?.contract && to === "closed") {
    const { recordContractOnMove } = await import("../sales/contracts");
    await recordContractOnMove(tx, actor, id, change.records.contract);
  }
  return { from, eventCreated };
}
