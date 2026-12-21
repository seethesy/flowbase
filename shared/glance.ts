import { z } from "zod";
import type { SourceKey } from "./fields";

// One shared choice per record page, saved with the page layout.
export const MAX_GLANCE_FIELDS = 6;
export const glanceFieldsSchema = z.array(z.string().min(1)).max(MAX_GLANCE_FIELDS)
  .refine((fields) => new Set(fields).size === fields.length, "Choose each field only once.");
// Each record page's code default.
export const glanceDefaults: Partial<Record<SourceKey, readonly string[]>> = {
  // The date, venue, guests and client are in the event page's
  // header line, so its glance keeps only Staff and Readiness.
  events: ["staff", "readiness"],
  clients: ["kind", "assignedSalespersonId", "eventCount", "lastContactAt"],
  venues: ["jurisdiction", "eventsHeld", "nextEvent"],
  vendors: ["orderCutoff", "deliveryDays", "minimumOrderCents", "leadTimeDays"],
  inventory: ["totalQuantity", "freeThisMonth", "outOnEvents", "rentalPrice", "replacementCost", "itemType"],
  recipes: ["yield", "costPerServing", "category"],
  sops: ["owner", "version", "updatedAt"],
  // Skills in place of Status, which the header already shows.
  staff: ["role", "positions", "skills", "mobile", "email", "drives"],
  tasks: ["status", "dueAt", "assignees", "eventTitle", "overseer"],
  // The proposal page. Its Status shows once, as
  // the header's bubble.
  proposals: ["event", "client", "total", "currentVersion", "beo"],
};
// Record pages with an At a glance whose record has a field source but no
// "This record" cards (recordPages in shared/layout.ts): the source the
// glance's fields come from.
export const glancePages: Partial<Record<string, SourceKey>> = {
  "tasks.detail": "tasks",
  "recipes.detail": "recipes",
  "sops.detail": "sops",
};
export function glanceFields(source: SourceKey, saved?: readonly string[]): readonly string[] {
  return saved ?? glanceDefaults[source] ?? [];
}
