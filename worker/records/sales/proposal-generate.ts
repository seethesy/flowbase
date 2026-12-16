import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { bookedEventStatuses } from "../../../shared/core-records";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { DOCX_TYPE, type ProposalDetail } from "../../../shared/proposals";
import { pricingOf, type proposalGenerateSchema } from "../../../shared/proposal-pricing";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { attachments, events, proposals, proposalVersions } from "../../db/schema";
import { ApiError } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { markPlanningStale } from "../events/planning-stale";
import { addPricingTable, fillDocxTemplate, isPricingPlaceholder } from "./proposal-draft-docx";
import { draftValuesFor, findProposalTemplate } from "./proposal-drafts";
import { findVisibleProposal, getProposal, mayUpload, uploadRefusal } from "./proposals";

// Save on the proposal page's Edit fields. The proposal template is
// filled with the record's details (placeholders) and a pricing table
// of the priced lines and their totals, and stored as a new version (.docx; the
// PDF is made in the browser). Earlier versions are kept. A current version that was uploaded or written in the document editor is
// replaced only once the person confirmed the warning.

export const TEMPLATE_REQUIRED = "Upload a proposal template in Documents › Templates first.";

const fileNameFor = (title: string) =>
  `${title.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "Proposal"}.docx`;

export async function generateProposalVersion(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  input: z.output<typeof proposalGenerateSchema>,
): Promise<ProposalDetail> {
  const proposal = await findVisibleProposal(db, actor, id);
  if (!mayUpload(proposal.stage)) throw uploadRefusal(proposal.stage);
  if (new Set(input.lines.map((line) => line.id)).size !== input.lines.length
    || new Set(input.percentRows.map((row) => row.id)).size !== input.percentRows.length)
    throw new ApiError(400, "VALIDATION_ERROR", "Each line needs its own id.");
  if (proposal.currentVersionId && !input.confirmReplace) {
    const [current] = await db.select({ draft: proposalVersions.draft }).from(proposalVersions)
      .where(eq(proposalVersions.id, proposal.currentVersionId));
    if (current && current.draft === null)
      throw new ApiError(409, "CONFIRM_REPLACE", "The current version's own wording will be replaced by the template. Confirm to continue.");
  }
  const files = env.FILES;
  if (!files?.get || !files.put)
    throw new ApiError(503, "STORAGE_UNAVAILABLE", "File storage isn't available, so the proposal can't be saved yet.");
  const template = await findProposalTemplate(db);
  const object = template ? await files.get(template.key) : null;
  if (!template || !object) throw new ApiError(409, "TEMPLATE_REQUIRED", TEMPLATE_REQUIRED);
  const pricing = pricingOf(input.lines, input.percentRows);
  const values = (await draftValuesFor(db, [proposal.leadId])).get(proposal.leadId) ?? {};
  const filled = fillDocxTemplate(new Uint8Array(await object.arrayBuffer()), values);
  const bytes = addPricingTable(filled.bytes, pricing);
  const unfilled = filled.unfilled.filter((label) => !isPricingPlaceholder(label));
  const versionId = crypto.randomUUID();
  const docx = {
    key: `proposal/${id}/${versionId}/proposal.docx`,
    fileName: fileNameFor(proposal.title),
    contentType: DOCX_TYPE,
    size: bytes.length,
  };
  await files.put(docx.key, Uint8Array.from(bytes).buffer, { httpMetadata: { contentType: DOCX_TYPE } });
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(proposals).where(eq(proposals.id, id)).for("update");
    if (!current) throw new ApiError(404, "NOT_FOUND", "Proposal not found.");
    if (!mayUpload(current.stage)) throw uploadRefusal(current.stage);
    if (current.currentVersionId !== proposal.currentVersionId)
      throw new ApiError(409, "VERSION_CHANGED", "A new version was added meanwhile. Reload the proposal and save again.");
    const [{ last }] = await tx
      .select({ last: sql<number>`coalesce(max(${proposalVersions.number}), 0)::int` })
      .from(proposalVersions)
      .where(eq(proposalVersions.proposalId, id));
    const number = last + 1;
    await tx.insert(proposalVersions).values({
      id: versionId,
      proposalId: id,
      number,
      status: "ready",
      docx,
      completedAt: new Date(),
      // A generated version: a later change to the lead's details redrafts it
      // with the same lines.
      draft: { values, unfilled },
      pricing,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    });
    await tx.update(proposals)
      .set({ currentVersionId: versionId, sentAt: null, sentMethod: null, updatedBy: actor.userId })
      .where(eq(proposals.id, id));
    // The lead's files list it, as an uploaded version.
    const [lastDocument] = await tx.select({ versionNumber: attachments.versionNumber }).from(attachments)
      .where(eq(attachments.documentId, id)).orderBy(desc(attachments.versionNumber)).limit(1);
    await tx.insert(attachments).values({
      recordType: "lead", recordId: current.leadId, group: "generated",
      fileName: docx.fileName, documentId: id, displayName: current.title,
      docType: "proposal", versionNumber: (lastDocument?.versionNumber ?? 0) + 1, status: "ready",
      variants: [{ name: "original", key: docx.key, contentType: docx.contentType, size: docx.size }],
      createdBy: actor.userId, updatedBy: actor.userId,
    });
    if (number > 1) {
      const [event] = await tx.select({ id: events.id, status: events.status }).from(events)
        .where(and(eq(events.leadId, current.leadId), inArray(events.status, [...bookedEventStatuses])));
      if (event) await markPlanningStale(tx, actor, event.id, `Proposal version ${number} saved`);
    }
    await writeAudit(tx, actor, {
      entityType: "proposal",
      entityId: id,
      action: "update",
      before: { currentVersionId: current.currentVersionId },
      after: { currentVersionId: versionId, pricing },
    });
    await emitDomainEvent(tx, { name: "proposal.version_uploaded", entityId: id, data: { versionId, number } });
  });
  return getProposal(db, actor, env, id);
}
