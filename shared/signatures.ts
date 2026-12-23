import { z } from "zod";
import { isAdminRole, type Actor } from "./access.ts";
import { id, timestamp } from "./schema-primitives.ts";

// Signing a proposal with DocuSign: a request sends one version's PDF to the
// client as one envelope, and the envelope's status comes back by webhook. The
// client is the only signer.

// "preparing": its PDF is on the way to storage. "sending": the envelope is
// being made. "failed": DocuSign didn't take it. The rest are the envelope's own.
export const signatureStatuses = ["preparing", "sending", "failed", "sent", "delivered", "completed", "declined", "voided"] as const;
export type SignatureStatus = (typeof signatureStatuses)[number];
// What a request reads as once it has gone out.
export const envelopeStatuses = ["sent", "delivered", "completed", "declined", "voided"] as const;
export type EnvelopeStatus = (typeof envelopeStatuses)[number];

// How far along each status is. A request only moves to a higher one, so a
// webhook that comes twice or late changes nothing, and a finished one stays.
const rank: Record<SignatureStatus, number> = {
  preparing: 0, sending: 1, failed: 1, sent: 2, delivered: 3, completed: 4, declined: 4, voided: 4,
};
export const movesForward = (from: SignatureStatus, to: SignatureStatus) => rank[to] > rank[from];
// Waiting for the client.
export const isOutForSignature = (status: SignatureStatus) => status === "sent" || status === "delivered";

// Connect's envelope events and the status each one means.
const envelopeEvents: Record<string, EnvelopeStatus> = {
  "envelope-sent": "sent",
  "envelope-delivered": "delivered",
  "envelope-completed": "completed",
  "envelope-declined": "declined",
  "envelope-voided": "voided",
};
export const statusOfEvent = (event: string): EnvelopeStatus | undefined =>
  Object.hasOwn(envelopeEvents, event) ? envelopeEvents[event] : undefined;

// A Connect message (JSON SIM). Connect sends no id for a message, so one is
// named by its envelope and event: an envelope reaches each status once.
export const connectMessageSchema = z.object({
  event: z.string().min(1).max(100),
  generatedDateTime: z.string().optional(),
  data: z.object({ envelopeId: id }),
});
export const connectRecordId = (json: unknown) => {
  const message = connectMessageSchema.safeParse(json);
  return message.success ? `${message.data.data.envelopeId.toLowerCase()}:${message.data.event}` : undefined;
};

export const MAX_SIGNING_PDF_BYTES = 20 * 1024 * 1024;

// Where a field goes: points from the page's top left corner, pages from 1.
const spotSchema = z.object({
  page: z.number().int().positive().max(2000),
  x: z.number().int().nonnegative().max(5000),
  y: z.number().int().nonnegative().max(5000),
});
export const signatureFieldsSchema = z.object({ signature: spotSchema, date: spotSchema });
export type SignatureFields = z.infer<typeof signatureFieldsSchema>;

export const signatureStartSchema = z.object({
  // The version the person was looking at; refused when it isn't current any more.
  versionId: id,
  size: z.number().int().positive().max(MAX_SIGNING_PDF_BYTES, "A proposal to sign can be at most 20 MB."),
  fields: signatureFieldsSchema,
}).strict();
export type SignatureStartInput = z.input<typeof signatureStartSchema>;
export const signatureTicketSchema = z.object({
  id,
  url: z.string().url(),
  headers: z.record(z.string(), z.string()),
});
export type SignatureTicket = z.infer<typeof signatureTicketSchema>;

const signatureHistorySchema = z.array(z.object({ status: z.enum(envelopeStatuses), at: timestamp }));
export type SignatureHistory = z.infer<typeof signatureHistorySchema>;
// A request that went out, as the proposal's page shows it.
export const signatureRequestSchema = z.object({
  id,
  versionNumber: z.number().int().positive(),
  signerName: z.string(),
  versionId: id,
  status: z.enum(envelopeStatuses),
  // Each status it has had, oldest first.
  history: signatureHistorySchema,
  // The signed copy, for a completed one.
  signedUrl: z.string().url().nullable(),
});
export type SignatureRequest = z.infer<typeof signatureRequestSchema>;

// What the person sending needs: who it goes to, and why it can't go now.
export const signingSchema = z.object({
  signer: z.object({ name: z.string(), email: z.string() }),
  refusal: z.string().nullable(),
});
export type Signing = z.infer<typeof signingSchema>;

// Admin and Sales Manager send proposals for signature.
export const sendsForSignature = (actor: Actor) => isAdminRole(actor.role) || actor.role === "sales_manager";

export const signingRefusals = {
  lost: "This proposal's lead is Lost, so it can't be sent for signature.",
  version: "Add a version of the proposal first.",
  active: "Make this the active proposal first.",
  out: "This version is already out for signature.",
  signed: "This version is already signed.",
} as const;

// Why the proposal can't be sent now; null when it can.
export function signingRefusal(state: {
  leadLost: boolean;
  active: boolean;
  currentVersionId: string | null;
  requests: readonly { versionId: string; status: SignatureStatus }[];
}): string | null {
  if (state.leadLost) return signingRefusals.lost;
  if (!state.currentVersionId) return signingRefusals.version;
  if (!state.active) return signingRefusals.active;
  const own = state.requests.filter((request) => request.versionId === state.currentVersionId);
  if (own.some((request) => request.status === "completed")) return signingRefusals.signed;
  if (own.some((request) => isOutForSignature(request.status))) return signingRefusals.out;
  return null;
}
