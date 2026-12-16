import { eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { leadStatusLabels, type LeadStatus } from "../../../shared/leads";
import type { PaymentMethod } from "../../../shared/payments";
import { pipelineStatuses } from "../../../shared/pipeline";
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
  // The lead's event made the change: the event isn't moved back.
  fromEvent?: boolean;
  // The person whose action set off a change the system made (moving or
  // signing a proposal): what the change makes for the event is theirs.
  by?: Actor | null;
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
  const before = await leadSnapshot(tx, id);
  await tx
    .update(leads)
    .set({
      status: to,
      // Lost keeps its reason; the first move on from Inquiry is the first response.
      ...(to === "lost" && reason && { lostReason: reason }),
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
  // A person's change moves the lead's proposals with it; an automatic change
  // (a proposal, contract or payment moving the lead) never syncs back, so
  // nothing loops. Reaching P Creation by any path starts the lead's proposal,
  // unless it already has an open one.
  if (manual && actor) {
    const { syncProposalsFromLead } = await import("../sales/proposals");
    await syncProposalsFromLead(tx, actor, id, { to, reason });
  }
  if (to === "p_creation") {
    const { startProposalAtPCreation } = await import("../sales/proposals");
    await startProposalAtPCreation(tx, actor, id);
  }
  // The lead's event is made the first time the lead reaches Closing or Closed
  // and follows it from then on (lead-event.ts).
  if (change.fromEvent) return { from, eventCreated: null };
  const { syncLeadEvent } = await import("./lead-event");
  const eventCreated = await syncLeadEvent(tx, id, { to, actor, by: change.by, paymentMethod: change.paymentMethod });
  return { from, eventCreated };
}

// The system moving a lead along the forward chain, for the features that drive
// it (proposals, contracts, payments): the next status, or Lost from any status
// before Closed. Anything else is refused.
const chain: LeadStatus[] = pipelineStatuses.filter((status) => status !== "lost");
export const automaticNextLeadStatuses = (from: LeadStatus): LeadStatus[] => {
  const index = chain.indexOf(from);
  if (index < 0 || from === "closed") return [];
  return [chain[index + 1], "lost"];
};

export async function advanceLeadStatus(tx: DbLike, id: string, to: LeadStatus, reason = "", by: Actor | null = null) {
  const current = await lockLead(tx, id);
  const allowed = automaticNextLeadStatuses(current.status);
  if (!allowed.includes(to)) {
    if (current.status === to) throw sameStatus(to);
    throw new ApiError(
      409,
      "INVALID_TRANSITION",
      `A lead can't move automatically from ${leadStatusLabels[current.status]} to ${leadStatusLabels[to]}. ` +
        (allowed.length
          ? `Allowed next statuses: ${allowed.map((status) => leadStatusLabels[status]).join(", ")}.`
          : `${leadStatusLabels[current.status]} is final.`),
      { allowed },
    );
  }
  return changeLeadStatusTx(tx, id, { to, reason, manual: false, actor: null, by });
}
