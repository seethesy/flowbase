import {
  automatedEmailsSchema,
  clientEmailSchema,
  proposalSendPdfTicketSchema,
  proposalSendResultSchema,
  proposalSendSchema,
  testEmailSentSchema,
  type AutomatedEmailsPatch,
  type ClientEmailKind,
  type ClientEmailResendInput,
  type ProposalSendInput,
} from "../../shared/client-emails";
import { at, request } from "./core";

// Client for the emails the app sends to clients: a lead's Emails card, Send
// proposal, and Company settings › Templates › Automated emails.
export const clientEmailsApi = {
  // Every email the app sent for the lead, newest first.
  forLead: (leadId: string) => request(clientEmailSchema.array(), at("leads", leadId, "emails")),
  // Fix and resend: a new email to the corrected address.
  resend: (leadId: string, emailId: string, input: ClientEmailResendInput) =>
    request(clientEmailSchema, `${at("leads", leadId, "emails")}/${encodeURIComponent(emailId)}/resend`, "POST", input),
  // What the Send proposal dialog opens with.
  proposalSend: (proposalId: string) => request(proposalSendSchema, at("proposals", proposalId, "send")),
  // Where the browser puts the PDF of a version that has none in storage.
  proposalSendPdf: (proposalId: string, input: { versionId: string; size: number }) =>
    request(proposalSendPdfTicketSchema, at("proposals", proposalId, "send/pdf"), "POST", input),
  sendProposal: (proposalId: string, input: ProposalSendInput) =>
    request(proposalSendResultSchema, at("proposals", proposalId, "send"), "POST", input),
  automated: () => request(automatedEmailsSchema, "/api/automated-emails"),
  saveAutomated: (patch: AutomatedEmailsPatch) => request(automatedEmailsSchema, "/api/automated-emails", "PUT", patch),
  // Send me a test: the template with sample values, to the signed-in person only.
  sendTest: (kind: ClientEmailKind) => request(testEmailSentSchema, `/api/automated-emails/${kind}/test`, "POST", {}),
};
