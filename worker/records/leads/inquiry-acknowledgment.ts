import { and, eq, inArray, isNull } from "drizzle-orm";
import { inquirySourceOf, inquirySourceOn } from "../../../shared/client-emails";
import { fillAutomatically } from "../../../shared/email-templates";
import { openLeadStatuses } from "../../../shared/leads";
import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import type { Bindings } from "../../bindings";
import type { DbLike } from "../../db/client";
import { leadDuplicates, leads, users } from "../../db/schema";
import { clientEmailSetup } from "../sales/client-email-setup";
import { queueClientEmail, recordSkippedEmail, validAddress } from "../sales/client-emails";
import { automatedEmailSettings, automatedTemplate } from "../settings/automated-emails";
import { getCachedSettings } from "../settings/settings";
import { leadTitle } from "./lead-columns";

// "We got your inquiry": the email a client gets, once, when their inquiry
// arrives from a machine source and makes a new lead. It goes to the address on
// the inquiry, only while the company's switch for that source is on, and never
// for an import, a lead someone typed in, or a second submission (the callers
// only come here for a lead an ingest receipt just created). Its identity is
// the receipt, so a receipt processed twice sends one. An acknowledgment that
// isn't sent is kept on the lead with why.

// An inquiry this old when its receipt is processed (a replay, or an older
// lead a collector found) is not acknowledged: the client is no longer waiting
// to hear that it arrived.
const FRESH_MS = 24 * 60 * 60_000;

type LeadRow = typeof leads.$inferSelect;

// What the lead fills into the template. A field with no value is left empty
// here and gets its safe wording when the template is filled.
async function inquiryValues(tx: DbLike, lead: LeadRow): Promise<Record<string, string>> {
  const [salesperson] = lead.assignedSalespersonId
    ? await tx.select({ name: users.name, email: users.email, mobile: users.mobile }).from(users).where(eq(users.id, lead.assignedSalespersonId))
    : [];
  const type = lead.eventType.trim();
  return {
    client_first_name: lead.name.trim().split(/\s+/)[0] ?? "",
    client_name: lead.name,
    event_name: lead.eventName.trim() ? leadTitle(lead.eventName, lead.name) : "",
    // Reads well after "about" whatever the type is called.
    event_type: type ? `your event (${type})` : "",
    event_date: lead.eventDate ? formatBusinessDate(lead.eventDate) : "",
    event_time: lead.eventDate && lead.startTime ? formatBusinessTime(lead.startTime) : "",
    venue: lead.location,
    guest_count: lead.guestCount == null ? "" : String(lead.guestCount),
    salesperson_name: salesperson?.name ?? "",
    salesperson_email: salesperson?.email ?? "",
    salesperson_phone: salesperson?.mobile ?? "",
    company_name: (await getCachedSettings(tx)).company.name,
  };
}

// Queues the acknowledgment for a lead a receipt just created, inside the
// transaction that created it. Answers the queued email's id, for the first try
// at sending it once the transaction has committed, or null when none was queued.
export async function acknowledgeInquiry(
  tx: DbLike, env: Partial<Bindings>, input: { leadId: string; receipt: { id: string; createdAt: Date } }, now = new Date(),
): Promise<string | null> {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, input.leadId));
  if (!lead) return null;
  const template = await automatedTemplate(tx, "inquiry_received");
  const identity = `inquiry_received:${input.receipt.id}`;
  const skip = async (reason: string) => {
    await recordSkippedEmail(tx, { kind: "inquiry_received", identity, leadId: lead.id, label: template.name, reason, to: lead.email });
    return null;
  };
  const switches = await automatedEmailSettings(tx);
  const source = inquirySourceOf(lead.source);
  if (!switches.inquiryReceived.enabled) return skip("Inquiry emails are switched off");
  if (!source || !inquirySourceOn(switches, source.key))
    return skip(`Emails for ${source?.label ?? (lead.source.trim() || "this source")} inquiries are switched off`);
  if (clientEmailSetup(env).state === "not_set_up") return skip("Client email is not set up yet");
  const arrived = Math.min(input.receipt.createdAt.getTime(), lead.receivedAt.getTime());
  if (now.getTime() - arrived > FRESH_MS) return skip("The inquiry was more than a day old when it was processed");
  const to = validAddress(lead.email);
  if (!to) return skip("No email address");
  // The same person asking again while their first lead is still open has
  // already heard from the company.
  const [open] = await tx.select({ id: leads.id }).from(leadDuplicates)
    .innerJoin(leads, eq(leads.id, leadDuplicates.matchedLeadId))
    .where(and(eq(leadDuplicates.leadId, lead.id), isNull(leads.archivedAt), inArray(leads.status, [...openLeadStatuses])))
    .limit(1);
  if (open) return skip("Matched to an open lead from the same person");
  const values = await inquiryValues(tx, lead);
  const { row, created } = await queueClientEmail(tx, env, null, {
    kind: "inquiry_received",
    identity,
    leadId: lead.id,
    to,
    subject: fillAutomatically(template.subject, values),
    body: fillAutomatically(template.body, values),
    label: template.name,
    template: template.id ? { id: template.id, name: template.name } : null,
  }, now);
  return created && row.status === "queued" ? row.id : null;
}
