import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { UPLOAD_URL_SECONDS } from "../../../shared/attachments";
import { generatedFileName } from "../../../shared/file-names";
import { isForward } from "../../../shared/pipeline";
import { PDF_TYPE } from "../../../shared/proposals";
import { isOutForSignature, movesForward, type EnvelopeStatus, type SignatureTicket, type signatureStartSchema } from "../../../shared/signatures";
import { writeFileHistory } from "../../attachments/file-history";
import { fileStorage } from "../../attachments/storage";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, proposalSignatures, proposalVersions, proposals } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { publishPing } from "../../realtime";
import { DocusignError, signingProvider } from "../../signing/docusign";
import { changeLeadStatusTx } from "../leads/lead-status";
import { insertSignedContract } from "./contracts";
import { proposalLead } from "./proposal-lead";
import { findVisibleProposal, getProposal, lockProposal, markProposalSent } from "./proposals";
import { maySendForSignature, refusalOf, signerOf } from "./signature-view";

// Sending a proposal's current version to the client to sign with DocuSign, and
// what comes back. Going out marks the version sent and moves its lead to P
// Sent; once the client has signed, the signed PDF is filed as the lead's
// contract and the lead moves to Closed. Declined and voided change nothing else.

type SignatureRow = typeof proposalSignatures.$inferSelect;

// A send that was cut off is given up on after this long, so it can be sent again.
const SENDING_MS = 2 * 60_000;

const requireProvider = (env: Partial<Bindings>) => {
  const provider = signingProvider(env);
  if (!provider) throw new ApiError(503, "SIGNING_UNAVAILABLE", "DocuSign isn't set up yet, so proposals can't be sent for signature.");
  return provider;
};
const refuse = (message: string) => new ApiError(409, "INVALID_TRANSITION", message);
const versionChanged = "This proposal has a newer version. Reload the page and send that one.";

async function auditSignature(tx: DbLike, actor: Actor | null, before: SignatureRow, after: SignatureRow) {
  await writeAudit(tx, actor, { entityType: "proposal", entityId: after.proposalId, action: "update",
    before: { signatureStatus: before.status }, after: { signatureStatus: after.status } });
  await emitDomainEvent(tx, { name: "proposal.updated", entityId: after.proposalId, data: { signature: after.status } });
}

// Starts a request for the version the person is looking at: who signs, where,
// and a signed URL that takes the PDF.
export async function startSignature(
  db: Db, actor: Actor, env: Partial<Bindings>, id: string, input: z.output<typeof signatureStartSchema>, now = new Date(),
): Promise<SignatureTicket> {
  if (!maySendForSignature(actor)) throw forbidden();
  const storage = fileStorage(env);
  requireProvider(env);
  const proposal = await findVisibleProposal(db, actor, id);
  const refusal = await refusalOf(db, proposal);
  if (refusal) throw refuse(refusal);
  if (proposal.currentVersionId !== input.versionId) throw refuse(versionChanged);
  const signer = await signerOf(db, proposal.leadId);
  if (!signer) throw new ApiError(409, "EMAIL_REQUIRED", "The client has no email. Add one first.");
  const [version] = await db.select({ number: proposalVersions.number }).from(proposalVersions).where(eq(proposalVersions.id, input.versionId));
  const lead = await proposalLead(db, proposal.leadId);
  const signatureId = crypto.randomUUID();
  const file = {
    key: `proposal/${id}/signatures/${signatureId}/proposal.pdf`,
    fileName: generatedFileName(lead?.title ?? proposal.title, `Proposal v${version.number}`, PDF_TYPE),
    contentType: PDF_TYPE,
    size: input.size,
  };
  await db.insert(proposalSignatures).values({
    id: signatureId, proposalId: id, versionId: input.versionId, signerName: signer.name, signerEmail: signer.email,
    file, fields: input.fields, createdBy: actor.userId, updatedBy: actor.userId,
  });
  return {
    id: signatureId,
    url: await storage.uploadUrl(file.key, PDF_TYPE, file.size, UPLOAD_URL_SECONDS, now),
    headers: { "Content-Type": PDF_TYPE },
  };
}

// The request, locked with its proposal and lead in the order every change of
// them takes.
async function lockSignature(tx: DbLike, id: string) {
  const [found] = await tx.select({ proposalId: proposalSignatures.proposalId, leadId: proposals.leadId }).from(proposalSignatures)
    .innerJoin(proposals, eq(proposals.id, proposalSignatures.proposalId)).where(eq(proposalSignatures.id, id));
  if (!found) throw notFound("Signature request");
  const lead = await proposalLead(tx, found.leadId, { lock: true });
  const proposal = await lockProposal(tx, found.proposalId);
  const [row] = await tx.select().from(proposalSignatures).where(eq(proposalSignatures.id, id)).for("update");
  return { lead: lead!, proposal, row };
}

// Sends the request's PDF to the client, once it is in storage. A version of
// the proposal still waiting for the client is voided first, so there is never
// more than one to sign.
export async function sendForSignature(db: Db, actor: Actor, env: Partial<Bindings>, id: string, signatureId: string) {
  if (!maySendForSignature(actor)) throw forbidden();
  const provider = requireProvider(env);
  await findVisibleProposal(db, actor, id);
  const [request] = await db.select().from(proposalSignatures)
    .where(and(eq(proposalSignatures.id, signatureId), eq(proposalSignatures.proposalId, id)));
  if (!request || request.createdBy !== actor.userId) throw notFound("Signature request");
  if (env.FILES && (await env.FILES.head(request.file.key))?.size !== request.file.size) throw notFound(`Uploaded file ${request.file.fileName}`);
  const open = await db.transaction(async (tx) => {
    const { proposal, row } = await lockSignature(tx, signatureId);
    if (row.status !== "preparing") throw refuse("This was already sent.");
    const refusal = await refusalOf(tx, proposal);
    if (refusal) throw refuse(refusal);
    if (proposal.currentVersionId !== row.versionId) throw refuse(versionChanged);
    const others = await tx.select().from(proposalSignatures).where(and(eq(proposalSignatures.proposalId, id),
      ne(proposalSignatures.id, signatureId), inArray(proposalSignatures.status, ["sending", "sent", "delivered"])));
    if (others.some((other) => other.status === "sending" && Date.now() - other.updatedAt.getTime() < SENDING_MS))
      throw refuse("This proposal is being sent already.");
    await tx.update(proposalSignatures).set({ status: "sending", updatedAt: new Date(), updatedBy: actor.userId }).where(eq(proposalSignatures.id, signatureId));
    return others.filter((other) => isOutForSignature(other.status));
  });
  try {
    const envelopeId = (await provider.createDraft({
      subject: `Please sign: ${request.file.fileName.replace(/\.pdf$/i, "")}`,
      fileName: request.file.fileName,
      signer: { name: request.signerName, email: request.signerEmail },
      fields: request.fields,
      pdf: async () => {
        const stored = await env.FILES?.get?.(request.file.key);
        if (!stored) throw new Error("The proposal's PDF isn't in storage.");
        return stored.arrayBuffer();
      },
    })).toLowerCase();
    // Stored before it goes out: the webhook finds the request by it.
    await db.update(proposalSignatures).set({ envelopeId }).where(eq(proposalSignatures.id, signatureId));
    for (const older of open) {
      await provider.void(older.envelopeId!, "A newer version of this proposal was sent.");
      await applyStatus(db, older.id, "voided", new Date(), { actor });
    }
    await provider.send(envelopeId);
  } catch (error) {
    // A request DocuSign did send after all still moves on with its webhook.
    await db.update(proposalSignatures).set({ status: "failed", updatedBy: actor.userId })
      .where(and(eq(proposalSignatures.id, signatureId), eq(proposalSignatures.status, "sending")));
    console.error(JSON.stringify({ event: "docusign_send_failed", signatureId,
      ...(error instanceof DocusignError ? { status: error.status, code: error.code } : { message: error instanceof Error ? error.message : String(error) }) }));
    if (error instanceof ApiError) throw error;
    // DocuSign's answer when the client signed or declined the older one just now.
    if (error instanceof DocusignError && error.code === "ENVELOPE_CANNOT_VOID_INVALID_STATE")
      throw refuse("The client just answered the version sent before. Reload the page to see it.");
    // DocuSign's own code (consent_required, for one) says what to fix.
    const code = error instanceof DocusignError && error.code ? ` (${error.code})` : "";
    throw new ApiError(502, "SIGNING_FAILED", `DocuSign couldn't send the proposal${code}. Try again in a few minutes.`);
  }
  await applyStatus(db, signatureId, "sent", new Date(), { actor });
  return getProposal(db, actor, env, id);
}

// Moves a request to a status it hasn't reached yet, with what the status
// brings, all in one transaction. Answers whether anything changed.
async function applyStatus(
  db: Db, signatureId: string, status: EnvelopeStatus, at: Date,
  { actor = null, signed }: { actor?: Actor | null; signed?: { key: string; size: number } } = {},
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { lead, proposal, row } = await lockSignature(tx, signatureId);
    if (!movesForward(row.status, status)) return false;
    const live = !proposal.archivedAt && !lead.archivedAt;
    // Whoever sent it, for what a sent or signed proposal does.
    const sender: Actor = actor ?? { userId: row.createdBy!, role: "admin" };
    if (live && !isOutForSignature(row.status) && status !== "voided") await recordSent(tx, sender, proposal, row, lead.status, at);
    let attachmentId: string | null = null;
    if (status === "completed" && signed) {
      attachmentId = crypto.randomUUID();
      const fileName = row.file.fileName.replace(/(\.pdf)?$/i, " (signed).pdf");
      const [contract] = await tx.insert(attachments).values({
        id: attachmentId, documentId: attachmentId, recordType: "lead", recordId: proposal.leadId, group: "contract",
        fileName, displayName: fileName.replace(/\.pdf$/i, ""), docType: "contract", status: "ready",
        variants: [{ name: "original", key: signed.key, contentType: PDF_TYPE, size: signed.size }],
        createdBy: row.createdBy, updatedBy: row.createdBy,
      }).returning();
      // DocuSign sent it back: nobody added it.
      await writeFileHistory(tx, null, null, contract);
    }
    const [updated] = await tx.update(proposalSignatures).set({
      status, attachmentId, history: [...row.history, { status, at: at.toISOString() }], updatedBy: actor?.userId ?? null,
    }).where(eq(proposalSignatures.id, signatureId)).returning();
    await auditSignature(tx, actor, row, updated);
    if (live && status === "completed") {
      if ((await proposalLead(tx, proposal.leadId))!.status !== "closed")
        await changeLeadStatusTx(tx, proposal.leadId, { to: "closed", reason: "Proposal signed in DocuSign", manual: false, actor: null });
      await insertSignedContract(tx, sender, {
        leadId: proposal.leadId, proposalId: proposal.id, versionId: row.versionId, signedAt: at, clientSigner: row.signerName, attachmentId,
      });
    }
    // The client's answer, once per request: the lead's salespeople are told.
    if (live && (status === "completed" || status === "declined"))
      await emitDomainEvent(tx, { name: "proposal.answered", entityId: proposal.id,
        data: { decision: status === "completed" ? "signed" : "declined", signerName: row.signerName, versionId: row.versionId },
        idempotencyKey: `event:proposal.answered:${signatureId}` });
    return true;
  });
}

// The version went out: its sent date, unless it has one, and its lead at P
// Sent when it wasn't that far yet.
async function recordSent(tx: DbLike, sender: Actor, proposal: typeof proposals.$inferSelect, row: SignatureRow, leadStatus: Parameters<typeof isForward>[0], at: Date) {
  if (proposal.currentVersionId === row.versionId) {
    if (!proposal.sentAt) await markProposalSent(tx, sender, proposal.id, { sentAt: at.toISOString(), method: "docusign" });
  } else {
    await tx.update(proposalVersions).set({ sentAt: at, sentMethod: "docusign" })
      .where(and(eq(proposalVersions.id, row.versionId), isNull(proposalVersions.sentAt)));
  }
  if (leadStatus !== "lost" && isForward(leadStatus, "p_sent"))
    await changeLeadStatusTx(tx, proposal.leadId, { to: "p_sent", reason: "Proposal sent for signature", manual: false, actor: sender });
}

// What DocuSign's webhook says of an envelope. An envelope Flowbase didn't send,
// or a status it already had, changes nothing. The signed PDF is fetched and
// stored first; a failure there fails the job, which is tried again.
export async function applyEnvelopeStatus(db: Db, env: Partial<Bindings>, change: { envelopeId: string; status: EnvelopeStatus; at: Date }) {
  const [row] = await db.select().from(proposalSignatures).where(eq(proposalSignatures.envelopeId, change.envelopeId));
  if (!row || !movesForward(row.status, change.status)) return;
  let signed: { key: string; size: number } | undefined;
  if (change.status === "completed") {
    if (!env.FILES?.put) throw new Error("File storage is required to keep the signed proposal.");
    const pdf = await requireProvider(env).signedPdf(change.envelopeId);
    signed = { key: `proposal/${row.proposalId}/signatures/${row.id}/signed.pdf`, size: pdf.byteLength };
    await env.FILES.put(signed.key, pdf, { httpMetadata: { contentType: PDF_TYPE } });
  }
  // Jobs answer no request, so the open pages are told here.
  if (await applyStatus(db, row.id, change.status, change.at, { signed }))
    await publishPing(env as Bindings, ["proposals", "leads", "events", "sales"]).catch(() => undefined);
}
