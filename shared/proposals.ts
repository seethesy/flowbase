import { z } from "zod";
import { structuredDocumentSchema } from "./structured-document";
import { paymentMethodSchema } from "./payments";
import { proposalPricingSchema } from "./proposal-pricing";
import { id, text, timestamp } from "./schema-primitives";
import { pipelineLabels, pipelineStatusSchema, pipelineStatuses } from "./pipeline";

// Proposals: an event has one or more proposals, each written in Google
// Docs outside Flowbase and tracked here through its stages. These stages are the
// proposal's own, separate from the event's statuses.
export const proposalStages = pipelineStatuses;
export const proposalStageSchema = pipelineStatusSchema;
export type ProposalStage = z.infer<typeof proposalStageSchema>;
export const proposalStageLabels: Record<ProposalStage, string> = pipelineLabels;

// The salesperson moves these by hand; every later stage is set by its action
// (upload, approval, sending, booking), never by hand.
export const manualProposalStages = ["p_creation", "negotiation", "closing"] as const satisfies readonly ProposalStage[];
// Signed and Lost end a proposal; everything else is open.
export const closedProposalStages = [
  "closed",
  "lost",
] as const satisfies readonly ProposalStage[];
export const isOpenProposal = (stage: ProposalStage) =>
  !(closedProposalStages as readonly ProposalStage[]).includes(stage);

// Where a person may move a proposal by hand: any manual stage, or Lost, from any
// open stage. A finalized, approved or sent proposal can go back to Revisions when
// the client asks for changes. Signed and Lost are final.
const manualTargets: ProposalStage[] = [...manualProposalStages, "lost"];
export type ManualProposalTarget = ProposalStage;
export function manualProposalTargets(
  from: ProposalStage,
): ManualProposalTarget[] {
  if (!isOpenProposal(from)) return [];
  return manualTargets.filter((stage) => stage !== from);
}

// Uploading a version finalizes the proposal from a manual stage, or
// from Finalized or Approved (the new version needs approving again). A sent
// proposal goes back to Revisions first. A signed contract can have an addendum
// version; Lost takes no uploads.
export const uploadableProposalStages = pipelineStatuses.filter((stage) => stage !== "lost");

// Every proposal opens its own page.
export const proposalPath = (id: string) => `/proposals/${encodeURIComponent(id)}`;
// The proposal editor's page.
export const proposalEditorPath = (id: string) => `${proposalPath(id)}/edit`;
// A lead's primary proposal, the one its page opens: the Active one, else the
// most recently created; null when the lead has none.
export function primaryProposal<T extends { active: boolean; createdAt: string }>(list: readonly T[]): T | null {
  return list.find((proposal) => proposal.active) ?? [...list].sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0] ?? null;
}
// An old link (/events/<eventId>?proposal=<id>, from the old proposal drawer)
// lands on the proposal's page: its path, or null when the address names none.
export function legacyProposalRedirect(search: string): string | null {
  const id = new URLSearchParams(search).get("proposal")?.trim();
  return id ? proposalPath(id) : null;
}

// The refusal for a new version at a stage that takes none, shared
// by uploads, the proposal page's button and generated versions.
export const proposalUploadRefusal = (stage: ProposalStage) =>
  stage === "p_sent"
    ? "This proposal was sent. Move it back to Revisions before uploading a new version."
    : `A ${proposalStageLabels[stage]} proposal takes no new versions.`;

export const lostReasonRequired = "Enter why the proposal was lost.";
export const proposalStageChangeSchema = z
  .object({
    stage: proposalStageSchema,
    reason: text(1000).default(""),
    // A move to Closing may name the payment method, saved on the event.
    paymentMethod: paymentMethodSchema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.stage === "lost" && value.reason === "")
      ctx.addIssue({ code: "custom", path: ["reason"], message: lostReasonRequired });
  });
export type ProposalStageChangeInput = z.input<typeof proposalStageChangeSchema>;

// Bulk proposal import: an imported proposal takes its lead's status as its
// stage, unless the row picks another; with no lead, the usual first stage.
export function importedProposalStage(leadStatus: string | null | undefined): ProposalStage {
  return (proposalStages as readonly string[]).includes(leadStatus ?? "") ? (leadStatus as ProposalStage) : "p_creation";
}
export const proposalImportStageSchema = z.object({ stage: proposalStageSchema }).strict();
export type ProposalImportStageInput = z.input<typeof proposalImportStageSchema>;

export const proposalInputSchema = z.object({
  title: text(200).min(1, "Title is required."),
  // Defaults to the lead's salesperson; only Admin, Technical and the Sales
  // Manager may pick someone else.
  assignedSalespersonId: id.nullable().optional(),
  notes: text(5000).default(""),
});
export type ProposalInput = z.input<typeof proposalInputSchema>;
// A proposal is made for a lead: name the lead, or its event.
export const proposalCreateSchema = proposalInputSchema
  .extend({ leadId: id.optional(), eventId: id.optional() })
  .refine((value) => Boolean(value.leadId) !== Boolean(value.eventId), "Name the proposal's lead.");
export type ProposalCreateInput = z.input<typeof proposalCreateSchema>;

// Proposal files. The finalized proposal is uploaded as the Word export
// from Google Docs, which is the file that gets parsed; a PDF of the same version
// may come with it for reference and sharing.
export const DOCX_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PDF_TYPE = "application/pdf";
export const MAX_PROPOSAL_FILE_BYTES = 20 * 1024 * 1024;
export const docxExportHint =
  "Upload the proposal as a Word file (.docx) or a PDF: in Google Docs, choose File → Download → Microsoft Word (.docx) or PDF. A .docx and a PDF of the same version can go together.";

const isDocx = (file: { fileName: string; contentType: string }) =>
  file.contentType === DOCX_TYPE && /\.docx$/i.test(file.fileName);
const isPdf = (file: { fileName: string; contentType: string }) =>
  file.contentType === PDF_TYPE && /\.pdf$/i.test(file.fileName);

const fileInput = z.object({
  fileName: text(200).min(1),
  contentType: z.string(),
  size: z
    .number()
    .int()
    .positive()
    .max(MAX_PROPOSAL_FILE_BYTES, "Proposal files can be at most 20 MB."),
});
// A version is a .docx, a PDF, or both. A PDF-only version can be
// viewed, downloaded and sent; reading its details (review) and editing it in
// Flowbase need a .docx.
export const proposalUploadSchema = z
  .object({
    docx: fileInput.optional(),
    pdf: fileInput.optional(),
    // A version saved from the structured editor carries its
    // document, and both files the renderer made from it.
    document: structuredDocumentSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.document && (!value.docx || !value.pdf))
      ctx.addIssue({ code: "custom", path: ["document"], message: "A structured version is saved with its Word file and its PDF." });
    if (!value.docx && !value.pdf)
      ctx.addIssue({ code: "custom", path: ["docx"], message: docxExportHint });
    if (value.docx && !isDocx(value.docx))
      ctx.addIssue({ code: "custom", path: ["docx"], message: docxExportHint });
    if (value.pdf && !isPdf(value.pdf))
      ctx.addIssue({
        code: "custom",
        path: ["pdf"],
        message: "The reference copy must be a PDF.",
      });
  });
export type ProposalUploadInput = z.input<typeof proposalUploadSchema>;

// The browser's check before anything uploads: a message when the picked
// files can't be a version.
export function checkProposalFiles(files: { name: string; type: string; size: number }[]) {
  const named = files.map((file) => ({
    fileName: file.name,
    contentType: file.type,
    size: file.size,
  }));
  const docx = named.filter(isDocx);
  const pdf = named.filter(isPdf);
  if (!named.length || named.length !== docx.length + pdf.length) return docxExportHint;
  if (docx.length > 1 || pdf.length > 1)
    return "Pick one .docx, one PDF, or one of each for the same version.";
  if (named.some((file) => file.size > MAX_PROPOSAL_FILE_BYTES))
    return "Proposal files can be at most 20 MB.";
  return undefined;
}

const proposalFileSchema = z.object({
  fileName: z.string(),
  size: z.number(),
  // Short-lived signed links: url opens the file in the browser,
  // downloadUrl saves it under its name.
  url: z.string().url(),
  downloadUrl: z.string().url(),
});
export const proposalVersionSchema = z.object({
  id,
  number: z.number().int().positive(),
  // Null for a PDF-only version.
  docx: proposalFileSchema.nullable(),
  pdf: proposalFileSchema.nullable(),
  uploadedBy: z.object({ id, name: z.string() }).nullable(),
  uploadedAt: timestamp,
  sentAt: timestamp.nullable(),
  sentMethod: z.string().nullable(),
  current: z.boolean(),
  // Made in the structured editor, from this template version.
  structured: z.boolean().default(false),
  templateVersion: z.number().int().nullable().default(null),
});
export type ProposalVersion = z.infer<typeof proposalVersionSchema>;

export const proposalStageChangeEntrySchema = z.object({
  id,
  from: z.string().nullable(),
  to: z.string(),
  reason: z.string(),
  // false when an action (upload, approval, sending, booking) set the stage.
  manual: z.boolean(),
  actor: z.object({ id, name: z.string() }).nullable(),
  at: timestamp,
});
export type ProposalStageChangeEntry = z.infer<
  typeof proposalStageChangeEntrySchema
>;

export const proposalSchema = z.object({
  id,
  // The lead the proposal belongs to, and that lead's event while it has one
  // that is not Canceled.
  leadId: id,
  eventId: id.nullable(),
  clientId: id.nullable(),
  title: z.string(),
  assignedSalesperson: z.object({ id, name: z.string() }).nullable(),
  notes: z.string(),
  stage: proposalStageSchema,
  lostReason: z.string(),
  // The number of the current version; null before the first upload.
  currentVersion: z.number().nullable(),
  approvalStatus: z.enum(["pending", "approved", "rejected", "withdrawn"]).nullable().optional(),
  // The current version is a generated draft with details or
  // [placeholders] still missing (grey "Unfinished").
  unfinished: z.boolean().default(false),
  // The viewer may delete it (the Admin or the record's salesperson).
  canDelete: z.boolean().default(false),
  // The event's Active proposal (at most one per event), the one that
  // drives its status, Event details link and BEO.
  active: z.boolean().default(false),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Proposal = z.infer<typeof proposalSchema>;
// One proposal with its versions (newest first) and stage history (newest first).
export const proposalDetailSchema = proposalSchema.extend({
  versions: z.array(proposalVersionSchema),
  history: z.array(proposalStageChangeEntrySchema),
  approval: z.object({ id, status: z.enum(["pending", "approved", "rejected", "withdrawn"]), versionId: id }).nullable(),
  sentAt: timestamp.nullable(),
  sentMethod: z.string().nullable(),
  changeLog: z.array(z.object({ id, versionId: id, path: z.string(), oldValue: z.unknown(), newValue: z.unknown(), actor: z.object({ id, name: z.string() }).nullable(), at: timestamp })),
  // Download links expire; the screen reloads after this.
  urlsExpireAt: timestamp.nullable(),
  // The current version's priced lines and totals, when it was saved
  // from the proposal page; currentGenerated: Flowbase made the current version
  // from the template (false for an upload or a document-editor save).
  pricing: proposalPricingSchema.nullable().default(null),
  currentGenerated: z.boolean().default(false),
});
export type ProposalDetail = z.infer<typeof proposalDetailSchema>;

// The Proposals library: one file per proposal, its latest uploaded
// version, with no details of its lead beyond the lead's name.
export const proposalLibraryFileSchema = z.object({
  proposalId: id,
  title: z.string(),
  // Generate BEO is offered at Closing or Closed.
  stage: proposalStageSchema,
  lead: z.object({ id, name: z.string() }),
  // The lead's event, while it has one that isn't Canceled.
  event: z.object({ id, name: z.string() }).nullable(),
  // Every proposal is listed; one with no uploaded version yet has
  // null version, upload time and files.
  versionId: id.nullable(),
  versionNumber: z.number().int().positive().nullable(),
  uploadedAt: timestamp.nullable(),
  // When the proposal was created, for ordering proposals with no file.
  createdAt: timestamp,
  docx: proposalFileSchema.nullable(),
  pdf: proposalFileSchema.nullable(),
  // Both false by default. Approved: the shown version's latest approval is
  // approved, as on the event page. Final: the client signed a contract for it.
  approved: z.boolean(),
  final: z.boolean(),
  // The file is a draft Flowbase generated from the proposal template
  // and it still lacks details or has [placeholders] left (grey "Unfinished").
  unfinished: z.boolean(),
  // The event's Active proposal.
  active: z.boolean().default(false),
  // The viewer may delete the proposal.
  canDelete: z.boolean().default(false),
});
export type ProposalLibraryFile = z.infer<typeof proposalLibraryFileSchema>;
// DELETE /api/proposals/:id.
export const proposalDeleteResultSchema = z.object({ id, deleted: z.literal(true) });

export const proposalUploadTicketSchema = z.object({
  versionId: id,
  uploads: z.array(
    z.object({
      name: z.enum(["docx", "pdf"]),
      url: z.string().url(),
      headers: z.record(z.string(), z.string()),
    }),
  ),
  expiresAt: timestamp,
});
export type ProposalUploadTicket = z.infer<typeof proposalUploadTicketSchema>;
// A pending version whose files never reached storage, removed.
export const proposalUploadCancelSchema = z.object({ id, cancelled: z.literal(true) });

// One editor at a time. POST /api/proposals/:id/edit-lock takes (or
// renews) it, or with { takeOver: true } takes it from someone else; it answers
// who holds it. A lock not renewed for EDIT_LOCK_SECONDS is free.
export const EDIT_LOCK_SECONDS = 120;
export const EDIT_LOCK_RENEW_SECONDS = 45;
export const proposalEditLockInputSchema = z.object({ takeOver: z.boolean().default(false) }).strict();
export const proposalEditLockSchema = z.object({
  mine: z.boolean(),
  holder: z.object({ id, name: z.string() }).nullable(),
  since: timestamp.nullable(),
});
export type ProposalEditLock = z.infer<typeof proposalEditLockSchema>;

export const proposalSentSchema = z.object({
  sentAt: timestamp,
  method: z.enum(["email", "google_docs", "other"]),
});
export type ProposalSentInput = z.input<typeof proposalSentSchema>;

// GET /api/proposals/template, whether a Word proposal template
// exists; structured, whether a default structured proposal template does.
export const proposalTemplateStatusSchema = z.object({ exists: z.boolean(), structured: z.boolean() });
