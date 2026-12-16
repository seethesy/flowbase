import type { JSONContent } from "@tiptap/core";
import { leadStatusSchema, type Lead } from "../../../shared/leads";

// The Leads and Sales tables hold every matching lead (loadEveryPage),
// so a header click sorts them in the browser with no request, and the rows
// never leave the screen. The columns sort as the API's `sort` did
// (worker/records/leads/leads.ts): text ignoring case, a missing value lowest,
// pipeline order for Status, and ties newest id first.

// Notes are edited on the lead page; the table shows the start of the text.
export function notesText(node: JSONContent | null | undefined): string {
  if (!node) return "";
  return [node.text ?? "", ...(node.content ?? []).map(notesText)].join(node.type === "paragraph" ? " " : "").trim();
}

type SortValue = string | number;
const text = (value: string | null | undefined) => (value ?? "").toLowerCase();
const time = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);

const sortValues: Record<string, (lead: Lead) => SortValue> = {
  status: (lead) => leadStatusSchema.options.indexOf(lead.status),
  receivedAt: (lead) => time(lead.receivedAt),
  updatedAt: (lead) => time(lead.updatedAt),
  createdAt: (lead) => time(lead.createdAt),
  // The Client column shows the client, else the contact.
  name: (lead) => text(lead.clientName || lead.name),
  eventName: (lead) => text(lead.eventName),
  // The Event column: the lead's event by name, a lead with none first.
  event: (lead) => text(lead.event?.name),
  latestEvent: (lead) => text(lead.event?.name),
  phone: (lead) => text(lead.phone),
  email: (lead) => text(lead.email),
  eventDate: (lead) => time(lead.eventDate),
  notes: (lead) => text(notesText(lead.notes)),
  source: (lead) => text(lead.source),
  channel: (lead) => text(lead.channel),
  assignedSalespersonId: (lead) => lead.assignedSalespersonId ?? "",
  latestProposal: (lead) => text(lead.latestProposal?.title),
  // A lead with no proposal sorts below a $0 one.
  proposalTotal: (lead) => lead.proposalTotalCents ?? -1,
  latestBeo: (lead) => lead.latestBeo?.status ?? "",
  guestCount: (lead) => lead.guestCount ?? 0,
  eventType: (lead) => text(lead.eventType),
  location: (lead) => text(lead.location),
  budget: (lead) => text(lead.budget),
  message: (lead) => text(lead.message),
  firstRespondedAt: (lead) => time(lead.firstRespondedAt),
  lostReason: (lead) => text(lead.lostReason),
  needsReview: (lead) => (lead.needsReview ? 1 : 0),
};

// Any other column (an added field) sorts by its value as the row holds it.
const fieldValue = (key: string) => (lead: Lead): SortValue => {
  const value = (lead as unknown as Record<string, unknown>)[key];
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return text(value == null ? "" : String(value));
};

export function sortLeads(leads: readonly Lead[], key: string, direction: "asc" | "desc"): Lead[] {
  const value = sortValues[key] ?? fieldValue(key);
  const sign = direction === "asc" ? 1 : -1;
  return leads
    .map((lead) => ({ lead, value: value(lead) }))
    .sort((a, b) => {
      const order = a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
      return order * sign || (a.lead.id < b.lead.id ? 1 : a.lead.id > b.lead.id ? -1 : 0);
    })
    .map(({ lead }) => lead);
}
