import { z } from "zod";
import { recordTypeSchema } from "./attachments";
import { id, text, timestamp } from "./schema-primitives";
import { proposalPath } from "./proposals";

export const documentTypes = ["proposal", "contract", "beo", "invoice", "menu", "photo", "sop", "template", "other"] as const;
export const documentTypeSchema = z.enum(documentTypes);
export type DocumentType = z.infer<typeof documentTypeSchema>;
export const documentTypeLabels: Record<DocumentType, string> = {
  proposal: "Proposals", contract: "Contracts", beo: "BEOs", invoice: "Invoices & Receipts",
  menu: "Menus", photo: "Photos", sop: "SOPs", template: "Templates", other: "Other",
};
export const documentVersionSchema = z.object({
  id,
  number: z.number().int().positive(),
  fileName: z.string(),
  size: z.number().int().nonnegative(),
  contentType: z.string(),
  // Url opens the file in the browser (inline), downloadUrl saves it
  // under its file name.
  url: z.string().url().nullable(),
  downloadUrl: z.string().url().nullable().default(null),
  createdAt: timestamp,
  uploadedBy: id.nullable(),
  uploaderName: z.string().nullable(),
});
export const documentSchema = z.object({
  id,
  name: z.string(),
  docType: documentTypeSchema,
  recordType: recordTypeSchema,
  recordId: id,
  // The file's group: "recipe_book" for a stored client recipe book.
  group: z.string().default(""),
  protected: z.boolean(),
  updatedAt: timestamp,
  // The proposal this file is, for a Proposal document; it opens on
  // the proposal's page and deleting it deletes the proposal.
  proposalId: id.nullable().default(null),
  invoiceStatus: z.enum(["pending", "sent", "paid"]).nullable().default(null),
  versions: documentVersionSchema.array(),
});
export type Document = z.infer<typeof documentSchema>;
// A document as a list shows it: its newest file, without a link to it. The
// links are made when its page is opened. Only a list of the menus carries the
// one link that opens each, and when that link ends.
export const documentRowSchema = documentSchema.omit({ versions: true }).extend({
  file: documentVersionSchema.omit({ url: true, downloadUrl: true }),
  // A BEO file whose event has a BEO made here that the viewer may open.
  madeBeo: z.boolean(),
  url: z.string().url().nullable(),
  urlsExpireAt: timestamp.nullable(),
});
export type DocumentRow = z.infer<typeof documentRowSchema>;
// GET /api/documents/made: how many proposals and BEOs made here the viewer
// may open; null for a kind they may not read.
export const madeDocumentsSchema = z.object({
  proposals: z.number().int().nonnegative().nullable(),
  beos: z.number().int().nonnegative().nullable(),
});
export type MadeDocuments = z.infer<typeof madeDocumentsSchema>;
export const documentChangeSchema = z.object({
  name: text(200).min(1).optional(),
  docType: documentTypeSchema.optional(),
  recordType: recordTypeSchema.optional(),
  recordId: id.optional(),
}).strict();
export const documentUploadSchema = z.object({
  name: text(200).min(1),
  docType: documentTypeSchema,
  recordType: recordTypeSchema,
  recordId: id.optional(),
  fileName: text(200).min(1),
  contentType: z.string(),
  size: z.number().int().positive().max(25 * 1024 * 1024),
  documentId: id.optional(),
});
// POST /api/documents/<upload id>/cancel.
export const documentUploadCancelSchema = z.object({ id, cancelled: z.literal(true) });

export const documentUploadTicketSchema = z.object({
  id,
  url: z.string().url(),
  headers: z.record(z.string(), z.string()),
});

// Where a document opens: its own page, or a proposal's page.
export const documentPath = (document: { id: string; proposalId: string | null }) =>
  document.proposalId ? proposalPath(document.proposalId) : `/documents/${encodeURIComponent(document.id)}`;

// The type chips count what the viewer may open of each kind, so
// Proposals and BEOs include the ones made in Flowbase (Proposals, BEOs) and
// not only uploaded files. A proposal's uploaded file is that proposal, and an
// uploaded BEO file on an event with a BEO is that BEO, so neither counts
// twice. Without the number (no access, or not loaded), the files alone count.
export function documentTypeCounts(files: Pick<DocumentRow, "docType" | "proposalId" | "madeBeo">[], made: MadeDocuments): Record<DocumentType, number> {
  const counts = Object.fromEntries(documentTypes.map((type) => [type, 0])) as Record<DocumentType, number>;
  for (const file of files) {
    if (file.docType === "proposal" && made.proposals !== null && file.proposalId) continue;
    if (file.docType === "beo" && made.beos !== null && file.madeBeo) continue;
    counts[file.docType] += 1;
  }
  counts.proposal += made.proposals ?? 0;
  counts.beo += made.beos ?? 0;
  return counts;
}
