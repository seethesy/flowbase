import { eq } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { UPLOAD_URL_SECONDS } from "../../../shared/attachments";
import {
  APP_EMAIL_METHOD,
  type ProposalSend,
  type proposalSendInputSchema,
  type ProposalSendPdfTicket,
  type ProposalSendResult,
} from "../../../shared/client-emails";
import { fillText, missingFields } from "../../../shared/email-templates";
import { generatedFileName } from "../../../shared/file-names";
import { isForward } from "../../../shared/pipeline";
import { MAX_PROPOSAL_FILE_BYTES, PDF_TYPE } from "../../../shared/proposals";
import { fileStorage } from "../../attachments/storage";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { leads, proposalVersions } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { changeLeadStatusTx } from "../leads/lead-status";
import type { Touched } from "../leads/leads";
import { automatedEmailSettings, automatedTemplate } from "../settings/automated-emails";
import { emailFillForLead } from "../settings/email-templates";
import { clientEmailSetup, emailNotSetUp } from "./client-email-setup";
import { clientEmailOf, leadRecipient, queueClientEmail, sendNow, validAddress } from "./client-emails";
import { proposalLead } from "./proposal-lead";
import { findVisibleProposal, getProposal, lockProposal, markProposalSent } from "./proposals";

// Send proposal: a salesperson emails the proposal's current version to the
// client from the app, with its PDF attached. Nothing here is automatic: it
// happens only when someone presses Send. The email's identity is the version,
// so a version goes out once however often the request arrives; "Send again"
// is a second email on purpose. Queuing the email, marking the proposal Sent
// and moving its lead to P Sent happen together or not at all.

type Env = Partial<Bindings>;

export const maySendProposal = (actor: Actor) => can(actor, "proposals.write");
const refuse = (message: string) => new ApiError(409, "INVALID_TRANSITION", message);
const versionChanged = "This proposal has a newer version. Reload the page and send that one.";
const switchedOff = "Proposal emails are switched off in Company settings.";

// Where the PDF the browser made for a version is kept until it is sent.
const uploadKey = (proposalId: string, versionId: string, uploadId: string) => `proposal/${proposalId}/${versionId}/sent/${uploadId}.pdf`;

async function currentVersion(db: Db, versionId: string | null) {
  const [version] = versionId ? await db.select().from(proposalVersions).where(eq(proposalVersions.id, versionId)) : [];
  return version?.status === "ready" ? version : undefined;
}

// What the Send proposal dialog opens with: the version, who it goes to, and
// the company's "Proposal sent" template filled in. A field with no value
// stays as its marker ("[Event date]") for the person to replace.
export async function proposalSend(db: Db, actor: Actor, env: Env, id: string): Promise<ProposalSend> {
  if (!maySendProposal(actor)) throw forbidden();
  const proposal = await findVisibleProposal(db, actor, id);
  const version = await currentVersion(db, proposal.currentVersionId);
  const [lead] = await db.select().from(leads).where(eq(leads.id, proposal.leadId));
  const template = await automatedTemplate(db, "proposal_sent");
  const fill = await emailFillForLead(db, actor, proposal.leadId);
  return {
    setup: clientEmailSetup(env).state,
    enabled: (await automatedEmailSettings(db)).proposalDelivery.enabled,
    version: version
      ? { id: version.id, number: version.number ?? 0, savedAt: (version.completedAt ?? version.createdAt).toISOString(), pdfStored: version.pdf !== null }
      : null,
    to: lead && can(actor, "contacts.read") ? (await leadRecipient(db, lead)).email : "",
    subject: fillText(template.subject, fill.values),
    message: fillText(template.body, fill.values),
    templateName: template.name,
  };
}

// A version with no PDF in storage: the browser makes one and puts it here first.
export async function startProposalSendPdf(
  db: Db, actor: Actor, env: Env, id: string, input: { versionId: string; size: number }, now = new Date(),
): Promise<ProposalSendPdfTicket> {
  if (!maySendProposal(actor)) throw forbidden();
  const storage = fileStorage(env);
  const proposal = await findVisibleProposal(db, actor, id);
  if (proposal.currentVersionId !== input.versionId) throw refuse(versionChanged);
  if (input.size > MAX_PROPOSAL_FILE_BYTES) throw new ApiError(400, "INVALID_REQUEST", "The PDF is too large to email (over 20 MB).");
  const uploadId = crypto.randomUUID();
  return {
    uploadId,
    url: await storage.uploadUrl(uploadKey(id, input.versionId, uploadId), PDF_TYPE, input.size, UPLOAD_URL_SECONDS, now),
    headers: { "Content-Type": PDF_TYPE },
  };
}

export async function sendProposal(
  db: Db, actor: Actor, env: Env, id: string, input: z.output<typeof proposalSendInputSchema>, touched?: Touched, now = new Date(),
): Promise<ProposalSendResult> {
  if (!maySendProposal(actor)) throw forbidden();
  const found = await findVisibleProposal(db, actor, id);
  if (clientEmailSetup(env).state === "not_set_up") throw emailNotSetUp();
  if (!(await automatedEmailSettings(db)).proposalDelivery.enabled) throw new ApiError(409, "EMAIL_OFF", switchedOff);
  if (found.currentVersionId !== input.versionId) throw refuse(versionChanged);
  const version = await currentVersion(db, input.versionId);
  if (!version) throw new ApiError(409, "VERSION_REQUIRED", "Add a version before it can be sent.");
  if (!validAddress(input.to)) throw new ApiError(400, "INVALID_REQUEST", "Enter a valid email address.");
  const markers = [...new Set(missingFields(`${input.subject}\n${input.message}`))];
  if (markers.length)
    throw new ApiError(400, "INVALID_REQUEST", `Fill in or remove ${markers.map((label) => `[${label}]`).join(", ")} before sending.`);
  const lead = await proposalLead(db, found.leadId);
  const fileName = generatedFileName(lead?.title ?? found.title, `Proposal v${version.number}`, PDF_TYPE);
  let pdf = version.pdf ? { key: version.pdf.key, fileName, contentType: PDF_TYPE, size: version.pdf.size } : null;
  if (!pdf) {
    if (!input.upload) throw new ApiError(400, "INVALID_REQUEST", "The proposal's PDF is missing. Reload the page and try again.");
    pdf = { key: uploadKey(id, version.id, input.upload.uploadId), fileName, contentType: PDF_TYPE, size: input.upload.size };
    if (env.FILES && (await env.FILES.head(pdf.key))?.size !== pdf.size) throw notFound("Uploaded PDF");
  }
  if (pdf.size > MAX_PROPOSAL_FILE_BYTES) throw new ApiError(409, "EMAIL_STOPPED", "The PDF is too large to email (over 20 MB). Download it and send it yourself.");
  const attachment = pdf;
  const template = await automatedTemplate(db, "proposal_sent");
  const base = `proposal_sent:${version.id}`;
  const queued = await db.transaction(async (tx) => {
    // The lead, then the proposal: the order every change of the two takes.
    const locked = await proposalLead(tx, found.leadId, { lock: true });
    const proposal = await lockProposal(tx, id);
    if (proposal.currentVersionId !== version.id) throw refuse(versionChanged);
    const result = await queueClientEmail(tx, env, actor, {
      kind: "proposal_sent",
      identity: input.again ? `${base}:again:${input.requestId}` : base,
      leadId: found.leadId,
      proposalVersionId: version.id,
      to: input.to,
      subject: input.subject,
      body: input.message,
      label: `Proposal sent · v${version.number}`,
      template: template.id ? { id: template.id, name: template.name } : null,
      attachments: [attachment],
    }, now);
    if (!result.created) return result;
    // The first email of a version dates it; sending it again keeps that date.
    if (!proposal.sentAt) await markProposalSent(tx, actor, id, { sentAt: now.toISOString(), method: APP_EMAIL_METHOD });
    if (locked && locked.status !== "lost" && isForward(locked.status, "p_sent"))
      await changeLeadStatusTx(tx, found.leadId, { to: "p_sent", reason: "Proposal emailed from the app", manual: false, actor });
    return result;
  });
  if (queued.created) {
    touched?.("communications", "tasks");
    await sendNow(db, env, queued.row.id);
  }
  return { proposal: await getProposal(db, actor, env, id), email: await clientEmailOf(db, actor, queued.row.id) };
}
