import { z } from "zod";
import { proposalDetailSchema } from "./proposals";
import { email, id, text, timestamp } from "./schema-primitives";

// Emails the app sends to a client itself: the acknowledgment of a new inquiry
// and a proposal a salesperson sends. Each one is a row that keeps what was
// sent, to whom, who started it and what became of it.

export const clientEmailKinds = ["inquiry_received", "proposal_sent"] as const;
export const clientEmailKindSchema = z.enum(clientEmailKinds);
export type ClientEmailKind = z.infer<typeof clientEmailKindSchema>;

// queued: stored, not yet with the provider. sent: the provider accepted it.
// delivered, bounced, complained: what the provider reported afterwards. failed:
// the provider refused it or could not be reached, or a limit stopped it.
// skipped: an automatic email that was not sent, kept with its reason.
export const clientEmailStatuses = ["queued", "sent", "delivered", "bounced", "complained", "failed", "skipped"] as const;
export const clientEmailStatusSchema = z.enum(clientEmailStatuses);
export type ClientEmailStatus = z.infer<typeof clientEmailStatusSchema>;
export const clientEmailStatusLabels: Record<ClientEmailStatus, string> = {
  queued: "Queued",
  sent: "Sent",
  delivered: "Delivered",
  bounced: "Bounced",
  complained: "Complained",
  failed: "Failed",
  skipped: "Not Sent",
};
// A person may correct the address and send these again.
export const resendableStatuses: readonly ClientEmailStatus[] = ["bounced", "failed"];

// How far a status is along: a report from the provider moves an email only
// forwards, so one that arrives late or twice changes nothing. A failure the
// provider itself reported is final; one the app gave up with is not, because
// the provider may still have taken the email.
const statusRank: Record<ClientEmailStatus, number> = { skipped: 9, queued: 0, failed: 1, sent: 2, delivered: 3, bounced: 4, complained: 4 };
export function movesEmailForward(current: { status: ClientEmailStatus; reportedByProvider: boolean }, next: ClientEmailStatus) {
  const from = current.status === "failed" && current.reportedByProvider ? 4 : statusRank[current.status];
  const to = next === "failed" ? 4 : statusRank[next];
  return to > from;
}

// How client sending is set up: not at all, in test mode (every email goes to
// the shared inbox only), or live.
export const clientEmailSetupStates = ["not_set_up", "test", "live"] as const;
export const clientEmailSetupStateSchema = z.enum(clientEmailSetupStates);
export type ClientEmailSetupState = z.infer<typeof clientEmailSetupStateSchema>;
export const clientEmailSetupSchema = z.object({
  state: clientEmailSetupStateSchema,
  // The company sender and the shared inbox; "" while not set up.
  from: z.string(),
  copyTo: z.string(),
});
export type ClientEmailSetup = z.infer<typeof clientEmailSetupSchema>;

// The status line of Settings › Automated Emails.
export function setupStatusLine(setup: ClientEmailSetup): string {
  if (setup.state === "not_set_up") return "Not set up yet";
  if (setup.state === "test") return "Test mode: emails go only to the shared inbox";
  return `Sending from ${setup.from} · copies to ${setup.copyTo}`;
}

export const TEST_SUBJECT_PREFIX = "[TEST] ";

// An address someone must give.
const address = email.min(1, "Enter an email address.");

// One email on a lead's Emails card.
export const clientEmailSchema = z.object({
  id,
  kind: clientEmailKindSchema,
  // What it was: "We got your inquiry", "Proposal sent · v3".
  label: z.string(),
  // "" when the viewer may not see contact details.
  to: z.string(),
  subject: z.string(),
  // The message as it was sent.
  body: z.string(),
  status: clientEmailStatusSchema,
  // Why it bounced, failed or was not sent; "" otherwise.
  reason: z.string(),
  // Sent in test mode: it went to the shared inbox only.
  test: z.boolean(),
  // Who started it; null for an automatic email.
  startedByName: z.string().nullable(),
  // The email this one was sent again from.
  resendOfId: id.nullable(),
  // The viewer may correct the address and send it again.
  canResend: z.boolean(),
  createdAt: timestamp,
});
export type ClientEmail = z.infer<typeof clientEmailSchema>;

// POST /api/leads/<id>/emails/<emailId>/resend. requestId names this press, so
// a double press or a retried request sends one email.
export const clientEmailResendSchema = z.object({
  to: address,
  // Also save the corrected address as the client's.
  saveToClient: z.boolean().default(false),
  requestId: id,
});
export type ClientEmailResendInput = z.input<typeof clientEmailResendSchema>;

// ---- Automatic emails: switches --------------------------------------------------

// The inquiry sources that can get the acknowledgment, by the Source a lead from
// them carries. A source not listed here has no switch and is never emailed.
export const inquirySources = [
  { key: "website", source: "Website", label: "Website Form" },
  { key: "thumbtack", source: "Thumbtack", label: "Thumbtack" },
  { key: "bark", source: "Bark", label: "Bark" },
  { key: "eventective", source: "Eventective", label: "Eventective" },
  { key: "perfect_venue", source: "Perfect Venue", label: "Perfect Venue" },
  { key: "weddingpro", source: "WeddingPro", label: "WeddingPro" },
] as const;
export type InquirySourceKey = (typeof inquirySources)[number]["key"];
export const inquirySourceOf = (source: string) =>
  inquirySources.find((one) => one.source.toLowerCase() === source.trim().toLowerCase());

// What the settings table keeps (key "automated_emails"). A source with no
// entry is off, so one added later starts off.
export const automatedEmailSettingsSchema = z.object({
  inquiryReceived: z.object({
    enabled: z.boolean().default(true),
    sources: z.record(z.string(), z.boolean()).default({ website: true }),
  }).default({ enabled: true, sources: { website: true } }),
  proposalDelivery: z.object({ enabled: z.boolean().default(true) }).default({ enabled: true }),
});
export type AutomatedEmailSettings = z.infer<typeof automatedEmailSettingsSchema>;
export const defaultAutomatedEmailSettings: AutomatedEmailSettings = automatedEmailSettingsSchema.parse({});
export const inquirySourceOn = (settings: AutomatedEmailSettings, key: string) => settings.inquiryReceived.sources[key] === true;

// The company templates the automatic emails use, by their seed key.
export const automatedTemplateKeys: Record<ClientEmailKind, string> = {
  inquiry_received: "inquiry-received",
  proposal_sent: "proposal-sent",
};

// A template an automatic email uses can't be deleted, made personal or moved
// to another audience: the email would have nothing to send.
export const isAutomatedTemplateKey = (seedKey: string | null) =>
  seedKey !== null && Object.values(automatedTemplateKeys).includes(seedKey);

const templateRefSchema = z.object({ id, name: z.string() });
// GET /api/automated-emails: Settings › Templates › Automated Emails.
export const automatedEmailsSchema = z.object({
  setup: clientEmailSetupSchema,
  inquiryReceived: z.object({
    enabled: z.boolean(),
    // The company template it sends; null when it is missing.
    template: templateRefSchema.nullable(),
    sources: z.array(z.object({ key: z.string(), label: z.string(), enabled: z.boolean() })),
  }),
  proposalDelivery: z.object({
    enabled: z.boolean(),
    template: templateRefSchema.nullable(),
  }),
});
export type AutomatedEmails = z.infer<typeof automatedEmailsSchema>;

// PUT /api/automated-emails: only the switches named change.
export const automatedEmailsPatchSchema = z.object({
  inquiryReceived: z.object({
    enabled: z.boolean().optional(),
    sources: z.record(z.string(), z.boolean()).optional(),
  }).optional(),
  proposalDelivery: z.object({ enabled: z.boolean().optional() }).optional(),
});
export type AutomatedEmailsPatch = z.input<typeof automatedEmailsPatchSchema>;

// POST /api/automated-emails/<kind>/test answers where the test went.
export const testEmailSentSchema = z.object({ to: z.string() });
export type TestEmailSent = z.infer<typeof testEmailSentSchema>;

// ---- Send Proposal ---------------------------------------------------------------

// How a proposal's sent method reads when the app emailed it.
export const APP_EMAIL_METHOD = "app_email";
export const APP_EMAIL_METHOD_LABEL = "Email from the app";

// GET /api/proposals/<id>/send: what the Send Proposal dialog opens with.
export const proposalSendSchema = z.object({
  setup: clientEmailSetupStateSchema,
  // The Proposal Delivery switch.
  enabled: z.boolean(),
  // The current version; null when the proposal has none.
  version: z.object({
    id,
    number: z.number().int(),
    savedAt: timestamp,
    // Whether its PDF is in storage. When it is not, the browser makes the PDF
    // and uploads it first (POST /api/proposals/<id>/send/pdf).
    pdfStored: z.boolean(),
  }).nullable(),
  // The client's address, "" when there is none or the viewer may not see it.
  to: z.string(),
  subject: z.string(),
  message: z.string(),
  // The company template the subject and message came from.
  templateName: z.string().nullable(),
});
export type ProposalSend = z.infer<typeof proposalSendSchema>;

// POST /api/proposals/<id>/send/pdf: where the browser puts a PDF it made.
export const proposalSendPdfSchema = z.object({ versionId: id, size: z.number().int().positive() });
export const proposalSendPdfTicketSchema = z.object({
  uploadId: id,
  url: z.string(),
  headers: z.record(z.string(), z.string()),
});
export type ProposalSendPdfTicket = z.infer<typeof proposalSendPdfTicketSchema>;

// POST /api/proposals/<id>/send. requestId names this press of Send. again:
// "Send Again…", a deliberate second email of a version that already went out.
export const proposalSendInputSchema = z.object({
  versionId: id,
  to: address,
  subject: text(300).min(1, "Enter a subject."),
  message: text(20_000).min(1, "Enter a message."),
  requestId: id,
  again: z.boolean().default(false),
  // The PDF the browser uploaded for a version with none in storage.
  upload: z.object({ uploadId: id, size: z.number().int().positive() }).optional(),
});
export type ProposalSendInput = z.input<typeof proposalSendInputSchema>;
export const proposalSendResultSchema = z.object({ proposal: proposalDetailSchema, email: clientEmailSchema });
export type ProposalSendResult = z.infer<typeof proposalSendResultSchema>;
