import type { Lead, LeadUpdateInput } from "../../../shared/leads";
import { countOf, draftOf, type EventDraft } from "../events/event-form";

// A proposal's details are its lead's. The proposal screens edit them with the
// same form fields an event's details use: the lead read into that draft, and
// the draft written back as a lead update.
export const leadDraftOf = (lead: Lead): EventDraft => ({
  ...draftOf(),
  title: lead.eventName ?? "",
  date: lead.eventDate ?? "",
  startTime: lead.eventTime ?? "",
  endTime: lead.eventEndTime ?? null,
  clientId: lead.clientId ?? "",
  pocContactId: lead.pocContactId ?? null,
  venueId: lead.venueId ?? null,
  address: lead.location ?? "",
  eventType: lead.eventType ?? "",
  guestCount: lead.guestCount?.toString() ?? "",
});

// A lead keeps an end time only with a start.
const leadInputOf = (draft: EventDraft) => ({
  eventName: draft.title.trim(),
  eventDate: draft.date || null,
  eventTime: draft.startTime || null,
  eventEndTime: draft.startTime ? draft.endTime ?? null : null,
  clientId: draft.clientId || null,
  pocContactId: draft.clientId ? draft.pocContactId ?? null : null,
  venueId: draft.venueId ?? null,
  location: draft.address ?? "",
  eventType: draft.eventType ?? "",
  guestCount: countOf(draft.guestCount),
});

// What a save of the draft sends: the fields that differ from the lead as it was
// loaded, each with that value, so one changed by someone else since refuses the
// save and the rest of what they changed stays. Null when nothing differs.
export function leadChangesOf(loaded: EventDraft, draft: EventDraft): LeadUpdateInput | null {
  const was = leadInputOf(loaded);
  const now = leadInputOf(draft);
  const keys = (Object.keys(now) as (keyof typeof now)[]).filter((key) => now[key] !== was[key]);
  if (!keys.length) return null;
  const only = (values: typeof now) => Object.fromEntries(keys.map((key) => [key, values[key]]));
  return { ...only(now), was: only(was) };
}
