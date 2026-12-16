import type { JSONContent } from "@tiptap/core";
import type { Lead, LeadChannel, LeadUpdateInput } from "../../../shared/leads";
import { businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// The lead page's Edit mode: the lead fields its cards show, as typed. Saved
// together through PUT /api/leads/:id; only what changed is sent.
export type LeadDraft = {
  name: string;
  email: string;
  phone: string;
  // The inquiry: what the person asked for.
  eventName: string;
  eventType: string;
  // "YYYY-MM-DD", "" when no date was asked for.
  eventDate: string;
  // "HH:mm", "" when no time was asked for.
  eventTime: string;
  // Digits as typed, "" for no count.
  guestCount: string;
  location: string;
  budget: string;
  message: string;
  source: string;
  // The person's handle on a social source.
  socialHandle: string;
  channel: LeadChannel;
  // "YYYY-MM-DDTHH:mm", New York time.
  received: string;
  sourceLeadId: string;
  sourceLeadUrl: string;
  lostReason: string;
  notes: JSONContent | null;
};

export const leadDraft = (lead: Lead): LeadDraft => {
  const received = utcToBusinessTime(new Date(lead.receivedAt));
  return {
    name: lead.name,
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    eventName: lead.eventName ?? "",
    eventType: lead.eventType ?? "",
    eventDate: lead.eventDate ?? "",
    eventTime: lead.eventTime ?? "",
    guestCount: lead.guestCount === null || lead.guestCount === undefined ? "" : String(lead.guestCount),
    location: lead.location ?? "",
    budget: lead.budget ?? "",
    message: lead.message,
    source: lead.source,
    socialHandle: lead.socialHandle ?? "",
    channel: lead.channel,
    received: `${received.date}T${received.time}`,
    sourceLeadId: lead.sourceLeadId,
    sourceLeadUrl: lead.sourceLeadUrl,
    lostReason: lead.lostReason,
    notes: lead.notes ?? null,
  };
};

export function leadChanges(before: LeadDraft, after: LeadDraft, status: Lead["status"]): LeadUpdateInput {
  const changed = (key: keyof LeadDraft) => JSON.stringify(before[key]) !== JSON.stringify(after[key]);
  const input: LeadUpdateInput = {};
  for (const key of ["name", "email", "phone", "eventName", "eventType", "location", "message", "source", "socialHandle", "sourceLeadId", "sourceLeadUrl"] as const)
    if (changed(key)) input[key] = after[key].trim();
  // An emptied date, time or count clears it.
  if (changed("eventDate")) input.eventDate = after.eventDate || null;
  if (changed("eventTime")) input.eventTime = after.eventTime || null;
  if (changed("guestCount")) input.guestCount = after.guestCount.trim() === "" ? null : Number(after.guestCount);
  if (changed("channel")) input.channel = after.channel;
  // Any text, as typed.
  if (changed("budget")) input.budget = after.budget.trim();
  if (changed("received") && after.received) {
    const [date, time] = after.received.split("T");
    input.receivedAt = businessTimeToUtc(date, time).toISOString();
  }
  // A Lost lead's reason; moving to Lost takes it with the status.
  if (changed("lostReason") && status === "lost") input.lostReason = after.lostReason.trim();
  if (changed("notes")) input.notes = after.notes;
  return input;
}
