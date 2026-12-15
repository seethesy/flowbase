import { and, eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { can } from "../../../shared/policy";
import { proposalBioSchema, proposalTitleSchema, type ProposalRequestInput } from "../../../shared/staff";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { approvalRequests, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { registerApprovalSubject, requestApproval, withdrawApproval } from "../inventory/approvals";
import { getStaffMember, PROPOSAL_BIO_SUBJECT, toStaffMember } from "./staff";

// A person's proposal title and bio. The Admin edits anyone's through
// PATCH /api/staff/<id>; anyone else submits their own for Admin approval. The
// request proposes { proposalTitle, proposalBio: { from, to } }; approving
// writes the values (or the Admin's edited ones, "Edit, then approve"), and
// proposals keep the live values until then. One pending request per person.
const fields = ["proposalTitle", "proposalBio"] as const;

registerApprovalSubject(PROPOSAL_BIO_SUBJECT, {
  approverRole: "admin",
  readFields: async (tx, subjectId) => {
    const [row] = await tx.select({ proposalTitle: users.proposalTitle, proposalBio: users.proposalBio })
      .from(users).where(eq(users.id, subjectId)).for("update");
    return row ?? null;
  },
  validateEdits: (edits) => {
    const parsed: Record<string, unknown> = {};
    if ("proposalTitle" in edits) {
      const title = proposalTitleSchema.safeParse(edits.proposalTitle);
      if (!title.success) throw new ApiError(400, "INVALID_REQUEST", title.error.issues[0]?.message ?? "Check the title.");
      parsed.proposalTitle = title.data;
    }
    if ("proposalBio" in edits) {
      const bio = proposalBioSchema.safeParse(edits.proposalBio);
      if (!bio.success) throw new ApiError(400, "INVALID_REQUEST", bio.error.issues[0]?.message ?? "Check the bio.");
      parsed.proposalBio = bio.data;
    }
    return parsed;
  },
  applyChange: async (tx, actor, subjectId, values) => {
    const [before] = await tx.select().from(users).where(eq(users.id, subjectId));
    if (!before) throw notFound("Staff member");
    const [after] = await tx.update(users).set({
      ...(typeof values.proposalTitle === "string" && { proposalTitle: values.proposalTitle }),
      ...(typeof values.proposalBio === "string" && { proposalBio: values.proposalBio }),
      updatedBy: actor.userId,
    }).where(eq(users.id, subjectId)).returning();
    await writeAudit(tx, actor, { entityType: "user", entityId: subjectId, action: "update", before: toStaffMember(before), after: toStaffMember(after) });
  },
});

async function withdrawPending(tx: DbLike, actor: Actor, userId: string) {
  const pending = await tx.select({ id: approvalRequests.id }).from(approvalRequests)
    .where(and(eq(approvalRequests.subjectType, PROPOSAL_BIO_SUBJECT), eq(approvalRequests.subjectId, userId), eq(approvalRequests.status, "pending")));
  for (const row of pending) await withdrawApproval(tx, actor, row.id);
}

// The person submits their own title and bio. Submitting again replaces the
// pending request (withdrawn and made again).
export async function requestProposalBio(db: Db, actor: Actor, userId: string, input: ProposalRequestInput) {
  if (userId !== actor.userId) throw forbidden();
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!row) throw notFound("Staff member");
    const wanted = { proposalTitle: input.proposalTitle ?? "", proposalBio: input.proposalBio ?? "" };
    await withdrawPending(tx, actor, userId);
    const change = Object.fromEntries(fields.flatMap((field) =>
      row[field] === wanted[field] ? [] : [[field, { from: row[field], to: wanted[field] }]]));
    if (!Object.keys(change).length)
      throw new ApiError(400, "INVALID_REQUEST", "Nothing changed: these are already your live values.");
    // The engine compares every field, so both go in even when one didn't change.
    for (const field of fields) change[field] ??= { from: row[field], to: row[field] };
    await requestApproval(tx, actor, {
      subjectType: PROPOSAL_BIO_SUBJECT,
      subjectId: userId,
      summary: `Proposal title and bio for ${(row.name || row.email).trim()}`,
      link: `/staff/${userId}`,
      proposedChange: change,
    });
  });
  return getStaffMember(db, actor, userId);
}

// Admins edit directly (PATCH); this guards the self-service path only.
export const mayEditProposalBioDirectly = (actor: Actor) => can(actor, "users.manage");
