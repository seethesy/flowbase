import type { Lead } from "../../../shared/leads";

// The Leads and Sales tables' Client column. The record's client when
// it has one, else the person who inquired, else nothing (an empty cell).
export const leadClientName = (lead: Pick<Lead, "clientName" | "name">) =>
  lead.clientName?.trim() || lead.name.trim() || null;
// A row is yellow, with a triangle at its far left, when the record
// has a warning not dismissed (Needs review or Possible duplicate), the same
// warnings its page shows.
export const leadHasWarnings = (lead: Pick<Lead, "warnings">) => Boolean(lead.warnings?.length);
// The Event column: the record's title, except that a lead that gave no event
// name has its person's name (or "New inquiry") as its title; that shows as the
// requested event type, or null for "Inquiry".
export function leadEventLabel(lead: Pick<Lead, "name" | "eventName" | "eventType" | "latestEvent">): string | null {
  const title = (lead.latestEvent?.title ?? lead.eventName ?? "").trim();
  const placeholder = !title || title === "New inquiry" || title.toLowerCase() === lead.name.trim().toLowerCase();
  if (!placeholder) return title;
  return lead.eventType.trim() || null;
}
