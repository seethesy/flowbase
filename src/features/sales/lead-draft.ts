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

// A lead keeps a time only with a date, and an end time only with a start.
export const leadInputOf = (draft: EventDraft): LeadUpdateInput => ({
  eventName: draft.title.trim(),
  eventDate: draft.date || null,
  eventTime: draft.date && draft.startTime ? draft.startTime : null,
  eventEndTime: draft.date && draft.startTime ? draft.endTime ?? null : null,
  clientId: draft.clientId || null,
  pocContactId: draft.clientId ? draft.pocContactId ?? null : null,
  venueId: draft.venueId ?? null,
  location: draft.address ?? "",
  eventType: draft.eventType ?? "",
  guestCount: countOf(draft.guestCount),
  // Saved through the proposal: the lead's event takes the changes too.
  throughProposal: true,
});
