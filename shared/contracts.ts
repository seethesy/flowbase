import { z } from "zod";
import { id, text, timestamp } from "./schema-primitives.ts";

// When a proposal went out, and how.
export const sentMethods = ["email", "google_docs", "other"] as const;
export const proposalSentSchema = z.object({ sentAt: timestamp, method: z.enum(sentMethods) });
export type ProposalSentInput = z.input<typeof proposalSentSchema>;

export const recordContractSchema = z.object({
  signedAt: timestamp,
  clientSigner: text(200).min(1),
  salespersonSigner: text(200).min(1),
  cardOnFile: z.boolean(),
  cardLast4: z.string().regex(/^\d{4}$/, "Enter exactly four digits.").nullable(),
  attachmentId: id.nullable(),
  noFullCardNumberConfirmed: z.boolean(),
}).superRefine((value, ctx) => {
  if (value.attachmentId && !value.noFullCardNumberConfirmed)
    ctx.addIssue({ code: "custom", path: ["noFullCardNumberConfirmed"], message: "Confirm the PDF shows no full card number." });
  if (!value.cardOnFile && value.cardLast4)
    ctx.addIssue({ code: "custom", path: ["cardLast4"], message: "Last four requires a card on file." });
});
export type RecordContractInput = z.input<typeof recordContractSchema>;

// What a lead's status change records on its Active proposal, in the same save:
// when it went out (a move to P Sent, or to Closed while it has no sent date)
// and its signed contract (a move to Closed, or its event's to Confirmed).
// Ignored with any other status, and for a lead with no proposal.
export const statusRecords = {
  sent: proposalSentSchema.optional(),
  contract: recordContractSchema.optional(),
};
export type StatusRecordsInput = { sent?: ProposalSentInput; contract?: RecordContractInput };

export const contractSchema = z.object({
  id, eventId: id, proposalId: id, versionId: id, signedAt: timestamp,
  clientSigner: z.string(), salespersonSigner: z.string(), cardOnFile: z.boolean(),
  cardLast4: z.string().nullable(), attachmentId: id.nullable(),
});
export const contractListSchema = contractSchema.extend({
  proposalTitle: z.string(),
  eventTitle: z.string(), clientName: z.string().nullable(), openAddendums: z.number().int(),
  // The document the file is a version of (attachmentId is the version signed).
  documentId: id.nullable(),
});
export type ContractListRow = z.infer<typeof contractListSchema>;

export const recordAddendumSchema = z.object({
  proposalVersionId: id, changeIds: z.array(id).min(1), sentAt: timestamp,
});
export const signAddendumSchema = z.object({ signedAt: timestamp });
export const addendumSchema = z.object({
  id, eventId: id, proposalId: id, proposalVersionId: id, changeIds: z.array(id), sentAt: timestamp,
  signedAt: timestamp.nullable(), reminderSentAt: timestamp.nullable(),
});
