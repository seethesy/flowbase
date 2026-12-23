import { z } from "zod";
import { clientSchema, eventSchema } from "./core-records";

// Whether an event has its stock cards: Equipment Holds, Vendor Rental Requests,
// Consumable Needs, Truck Log, and Closeout and Returns. Off: no page shows them,
// and nothing asks for a step that can only be done on one (the readiness check,
// the production list and its alerts). Their records, API and code stay, so
// Inventory, the Calendar, Order lists and exports still read what they hold.
// Set it to true and they are back on the event's Operations page
// (EventStockCards in src/features/events/event-stock-cards.tsx).
export const EVENT_STOCK_CARDS_ON: boolean = false;

// The event hub: one route per event that gathers everything about it.
// Sections are listed in display order. A section appears only once its module
// exists and the viewer may see it; each module ticket adds its own.
export const hubSectionSchema = z.enum([
  "details",
  "client",
  "proposal",
  "booking",
  // The payment schedule and payments received, for FT+ users who may
  // see the event's financials.
  "payments",
  // A Finished event's revenue, costs and profit, for the same people.
  "financials",
  "beo",
  "pull_list",
  // The kitchen's view of the event.
  "kitchen_menu",
  // Equipment holds, conflicts and consumable needs.
  "inventory",
  "tasks",
  "production",
  "timeline",
  "staff",
  "trucks",
  // Post-event closeout and returns.
  "closeout",
  "files",
  "history",
]);
export type HubSection = z.infer<typeof hubSectionSchema>;

// What the viewer may do with the event's lead: change it, only open it (what
// the two share can't be changed then), or neither.
export const leadAccessSchema = z.enum(["change", "refused", "none"]);
export type LeadAccess = z.infer<typeof leadAccessSchema>;
export const eventHubSchema = z.object({
  event: eventSchema,
  // Left out for an event with no lead.
  leadAccess: leadAccessSchema.optional(),
  // null when the viewer can't see the client record (the event still names it).
  client: clientSchema.nullable(),
  sections: z.array(hubSectionSchema),
  canEdit: z.boolean(),
  // Admin or the event's salesperson.
  canChangeStatus: z.boolean(),
});
export type EventHub = z.infer<typeof eventHubSchema>;

// An event's documents (GET /api/events/<id>/docs): one link per
// document type. allowed is false when the viewer may not see
// that type; url is null when there is nothing to open yet. Each url is an app
// path (it never links a file directly), so external is false.
// A missing Proposal, BEO or
// Invoice is creatable when the viewer may make it (one click makes it from its
// default template and opens it).
export const eventDocTypes = ["proposal", "contract", "payment", "beo", "invoice"] as const;
export type EventDocType = (typeof eventDocTypes)[number];
export const creatableEventDocTypes = ["proposal", "beo", "invoice"] as const;
export type CreatableEventDocType = (typeof creatableEventDocTypes)[number];
export const creatableEventDocTypeSchema = z.enum(creatableEventDocTypes);
export const eventDocLinkSchema = z.object({
  allowed: z.boolean(),
  url: z.string().nullable(),
  external: z.boolean(),
  more: z.number().int().nonnegative().optional(),
  // Nothing yet, and the viewer may create it from the menu.
  creatable: z.boolean().optional(),
  // The Documents menu's grey state for one that exists: its version
  // (a proposal's "v3", an invoice's number; a BEO has none) and when it last
  // changed.
  version: z.string().nullable().optional(),
  at: z.string().nullable().optional(),
});
export type EventDocLink = z.infer<typeof eventDocLinkSchema>;
export const eventDocsSchema = z.object({
  proposal: eventDocLinkSchema,
  contract: eventDocLinkSchema,
  payment: eventDocLinkSchema,
  beo: eventDocLinkSchema,
  invoice: eventDocLinkSchema,
});
export type EventDocs = z.infer<typeof eventDocsSchema>;
