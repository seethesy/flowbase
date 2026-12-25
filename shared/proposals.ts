import { z } from "zod";
import { structuredDocumentSchema } from "./structured-document";
import { proposalPricingSchema } from "./proposal-pricing";
import { id, text, timestamp } from "./schema-primitives";
import { pipelineStatusSchema, type PipelineStatus } from "./pipeline";
import { signatureRequestSchema, signingSchema } from "./signatures";

// Proposals: a lead has one or more proposals, one of them its Active one. A
// proposal has no status of its own: where a list or a rule needs one, it is
// its lead's status (`leadStatus`).

// A proposal takes a new version whenever its lead isn't Lost.
export const takesNewVersions = (leadStatus: PipelineStatus) => leadStatus !== "lost";
// The refusal for a Lost lead's proposal, shared by uploads, the proposal
// page's buttons and generated versions.
export const lostLeadRefusal = "This proposal's lead is Lost, so it takes no new versions.";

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

// Sending needs something to send.
export const proposalVersionRequired = "Add a version of the proposal first.";

export const proposalInputSchema = z.object({
  title: text(200).min(1, "Title is required."),
  // Defaults to the lead's salesperson; only Admin, Technical and the Sales
  // Manager may pick someone else.
  assignedSalespersonId: id.nullable().optional(),
});
export type ProposalInput = z.input<typeof proposalInputSchema>;
// How a proposal the Create Proposal dialog makes starts: empty; with its first
// version from a proposal template, or a copy of another proposal's current
// version; or with a file already uploaded for it (POST /api/proposals/imports).
export const proposalStartSchema = z.discriminatedUnion("from", [
  z.object({ from: z.literal("scratch") }),
  z.object({ from: z.literal("template"), templateId: id }),
  z.object({ from: z.literal("copy"), proposalId: id }),
  z.object({ from: z.literal("import"), importId: id }),
]);
export type ProposalStart = z.infer<typeof proposalStartSchema>;
export const proposalStarts = ["scratch", "template", "copy", "import"] as const satisfies readonly ProposalStart["from"][];
// A proposal is made for a lead: name the lead, or its event.
export const proposalCreateSchema = proposalInputSchema
  .extend({ leadId: id.optional(), eventId: id.optional(), start: proposalStartSchema.optional() })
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

// A file for a proposal that isn't made yet: a Word file or a PDF. The answer's
// importId starts the proposal once the file is in storage.
export const proposalImportSchema = z
  .object({ leadId: id, file: fileInput })
  .refine((value) => isDocx(value.file) || isPdf(value.file), docxExportHint);
export type ProposalImportInput = z.input<typeof proposalImportSchema>;
export const proposalImportTicketSchema = z.object({
  importId: id,
  upload: z.object({ url: z.string().url(), headers: z.record(z.string(), z.string()) }),
  expiresAt: timestamp,
});
export type ProposalImportTicket = z.infer<typeof proposalImportTicketSchema>;

// The proposals a new one can start as a copy of. `refusal` says why one can't
// be copied: its current version is an uploaded or Word file ("file"), or it has
// no version yet ("empty").
export const proposalCopyChoiceSchema = z.object({
  id,
  title: z.string(),
  lead: z.object({ id, name: z.string() }),
  client: z.string(),
  totalCents: z.number().int().nullable(),
  refusal: z.enum(["file", "empty"]).nullable(),
});
export type ProposalCopyChoice = z.infer<typeof proposalCopyChoiceSchema>;
export const proposalCopyChoicesSchema = z.object({
  // This lead's proposals, then those of other leads the search found.
  lead: proposalCopyChoiceSchema.array(),
  found: proposalCopyChoiceSchema.array(),
  // Whether the person can open any proposal that can be copied.
  any: z.boolean(),
});
export type ProposalCopyChoices = z.infer<typeof proposalCopyChoicesSchema>;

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
  // A short-lived signed link that opens the file in the browser.
  url: z.string().url(),
});
// A file in the Proposals library: its name, which the search looks in.
const proposalLibraryFileNameSchema = proposalFileSchema.pick({ fileName: true });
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

// A status an old proposal had: kept to read, never added to.
export const proposalStageChangeEntrySchema = z.object({
  id,
  from: z.string().nullable(),
  to: z.string(),
  reason: z.string(),
  // false when an action (upload, sending, booking) set the stage.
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
  // Its lead's status.
  leadStatus: pipelineStatusSchema,
  // The number of the current version; null before the first upload.
  currentVersion: z.number().nullable(),
  // The current version's total; null while it has no prices (an uploaded file,
  // or nothing priced yet) and while there is no version.
  totalCents: z.number().int().nullable().default(null),
  // The current version is a generated draft with details or
  // [placeholders] still missing (grey "Unfinished").
  unfinished: z.boolean().default(false),
  // The viewer may delete it (the Admin or the record's salesperson).
  canDelete: z.boolean().default(false),
  // The event's Active proposal (at most one per event), the one that
  // drives its status, its event page's Proposal chip and its BEO.
  active: z.boolean().default(false),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Proposal = z.infer<typeof proposalSchema>;
// One proposal with its versions and the statuses it had when proposals still
// had their own, both newest first.
export const proposalDetailSchema = proposalSchema.extend({
  versions: z.array(proposalVersionSchema),
  history: z.array(proposalStageChangeEntrySchema),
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
  // Its versions sent for signature, newest first.
  signatures: z.array(signatureRequestSchema).default([]),
  // Sending it for signature, for whoever may: null for anyone else, while
  // DocuSign isn't set up, and while the client has no email.
  signing: signingSchema.nullable().default(null),
});
export type ProposalDetail = z.infer<typeof proposalDetailSchema>;
// A proposal just made. `retired`: the rentals, packages and menu items a copy was
// made without, by name, because the company doesn't offer them any more.
export const createdProposalSchema = proposalDetailSchema.extend({ retired: z.string().array().default([]) });
export type CreatedProposal = z.infer<typeof createdProposalSchema>;

// The Proposals library: one file per proposal, its latest uploaded
// version, with no details of its lead beyond the lead's name.
export const proposalLibraryFileSchema = z.object({
  proposalId: id,
  title: z.string(),
  lead: z.object({ id, name: z.string(), status: pipelineStatusSchema }),
  // The lead's event, while it has one that isn't Canceled.
  event: z.object({ id, name: z.string() }).nullable(),
  // Every proposal is listed; one with no uploaded version yet has
  // null version, upload time and files.
  versionId: id.nullable(),
  versionNumber: z.number().int().positive().nullable(),
  uploadedAt: timestamp.nullable(),
  // When the proposal was created, for ordering proposals with no file.
  createdAt: timestamp,
  docx: proposalLibraryFileNameSchema.nullable(),
  pdf: proposalLibraryFileNameSchema.nullable(),
  // The client signed a contract for the shown version.
  final: z.boolean(),
  // The file is a draft Flowbase generated from the proposal template
  // and it still lacks details or has [placeholders] left (grey "Unfinished").
  unfinished: z.boolean(),
  // The event's Active proposal.
  active: z.boolean().default(false),
  // The viewer may delete the proposal.
  canDelete: z.boolean().default(false),
  // Its event has no BEO yet and the viewer may make one from this proposal.
  mayGenerateBeo: z.boolean().default(false),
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

// GET /api/proposals/template, whether a Word proposal template
// exists; structured, whether a default structured proposal template does.
export const proposalTemplateStatusSchema = z.object({ exists: z.boolean(), structured: z.boolean() });
