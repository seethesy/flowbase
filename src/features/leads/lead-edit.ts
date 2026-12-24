import type { ClientContactChange } from "../../../shared/core-records";
import type { Lead, LeadUpdateInput, LostDetails } from "../../../shared/leads";
import { dollarsToCents, formatCents } from "../../../shared/payments";

// What is entered about a lost lead, as typed: when it is marked Lost
// (lost-details.tsx) and on its page.
export type LostDraft = {
  // A value of the Lost reasons list, "" for none.
  lostCategory: string;
  lostCompetitor: string;
  // Dollars, "" for none.
  lostBudget: string;
  // The note.
  lostReason: string;
};
export const lostDraft = (lead: Pick<Lead, keyof LostDetails> | null): LostDraft => ({
  lostCategory: lead?.lostCategory ?? "",
  lostCompetitor: lead?.lostCompetitor ?? "",
  lostBudget: typeof lead?.lostBudgetCents === "number" ? formatCents(lead.lostBudgetCents) : "",
  lostReason: lead?.lostReason ?? "",
});
// The fields that changed; an emptied one clears what was there.
export function lostChanges(before: LostDraft, after: LostDraft): LostDetails {
  const details: LostDetails = {};
  for (const key of ["lostCategory", "lostCompetitor", "lostReason"] as const)
    if (before[key] !== after[key]) details[key] = after[key].trim();
  if (before.lostBudget !== after.lostBudget) details.lostBudgetCents = dollarsToCents(after.lostBudget);
  return details;
}
// Text that isn't an amount is never saved as an empty budget.
export const BAD_LOST_BUDGET = "Enter the budget in dollars, like 5,000.";
export const badLostBudget = ({ lostBudget }: LostDraft) => lostBudget.trim() !== "" && dollarsToCents(lostBudget) === null;

// The lead page's Edit mode: the lead fields the page shows, as typed. Saved
// together through PUT /api/leads/:id; only what changed is sent.
export type LeadDraft = LostDraft & {
  // "" for no client record: the name, phone and email are then the lead's own.
  clientId: string;
  pocContactId: string | null;
  // What was typed over the phone and email of the client's contact.
  contact: ClientContactChange | null;
  name: string;
  email: string;
  phone: string;
  // The page's title, the event's name too once there is one.
  eventName: string;
  eventType: string;
  // "YYYY-MM-DD", "" when no date was asked for.
  eventDate: string;
  // "HH:mm", "" when no time was asked for.
  eventTime: string;
  // "HH:mm", "" for none; goes with a start time only.
  eventEndTime: string;
  // Digits as typed, "" for no count.
  guestCount: string;
  // "" for no venue record.
  venueId: string;
  location: string;
  foodServiceStyle: string;
  budget: string;
  message: string;
  source: string;
  sourceLeadUrl: string;
};

export const leadDraft = (lead: Lead): LeadDraft => ({
  ...lostDraft(lead),
  clientId: lead.clientId ?? "",
  pocContactId: lead.pocContactId ?? null,
  contact: null,
  name: lead.name,
  email: lead.email ?? "",
  phone: lead.phone ?? "",
  eventName: lead.eventName ?? "",
  eventType: lead.eventType ?? "",
  eventDate: lead.eventDate ?? "",
  eventTime: lead.eventTime ?? "",
  eventEndTime: lead.eventEndTime ?? "",
  guestCount: lead.guestCount === null || lead.guestCount === undefined ? "" : String(lead.guestCount),
  venueId: lead.venueId ?? "",
  foodServiceStyle: lead.foodServiceStyle ?? "",
  location: lead.location ?? "",
  budget: lead.budget ?? "",
  message: lead.message,
  source: lead.source,
  sourceLeadUrl: lead.sourceLeadUrl,
});

// What the save sends: the changed fields, each with the value it had when Edit
// began, so one changed by someone else since refuses the save and the rest of
// what they changed stays.
export function leadSave(before: LeadDraft, after: LeadDraft): LeadUpdateInput | null {
  const changes = leadChanges(before, after);
  const fields = Object.keys(changes).length > 0;
  if (!fields && !after.contact) return null;
  return {
    ...changes,
    ...(fields && { was: leadChanges(after, before) as LeadUpdateInput["was"] }),
    ...(after.contact && { clientContact: after.contact }),
  };
}

export function leadChanges(before: LeadDraft, after: LeadDraft): LeadUpdateInput {
  const changed = (key: keyof LeadDraft) => JSON.stringify(before[key]) !== JSON.stringify(after[key]);
  const input: LeadUpdateInput = {};
  for (const key of ["name", "email", "phone", "eventName", "eventType", "foodServiceStyle", "location", "message", "source", "sourceLeadUrl"] as const)
    if (changed(key)) input[key] = after[key].trim();
  // An emptied date, time or count clears it.
  if (changed("eventDate")) input.eventDate = after.eventDate || null;
  if (changed("eventTime")) input.eventTime = after.eventTime || null;
  // No end without a start.
  const end = (draft: LeadDraft) => (draft.eventTime && draft.eventEndTime) || null;
  if (end(before) !== end(after)) input.eventEndTime = end(after);
  if (changed("clientId")) input.clientId = after.clientId || null;
  if (changed("venueId")) input.venueId = after.venueId || null;
  if (changed("guestCount")) input.guestCount = after.guestCount.trim() === "" ? null : Number(after.guestCount);
  // Any text, as typed.
  if (changed("budget")) input.budget = after.budget.trim();
  return { ...input, ...lostChanges(before, after) };
}
