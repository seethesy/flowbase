import { z } from "zod";
import { fileEntrySchema } from "./file-history";
import { id, timestamp } from "./schema-primitives";

// The event page's History: one list of who changed what on the event, its
// menu, its staffing, its timeline, its payments and its files
// (GET /api/events/<id>/activity), read from the audit rows and the status history.

export const eventActivityKinds = ["details", "menu", "staffing", "payments", "files"] as const;
export const eventActivityKindSchema = z.enum(eventActivityKinds);
export type EventActivityKind = z.infer<typeof eventActivityKindSchema>;
export const eventActivityFilters = ["all", ...eventActivityKinds] as const;
export const eventActivityFilterSchema = z.enum(eventActivityFilters);
export type EventActivityFilter = z.infer<typeof eventActivityFilterSchema>;

export const eventActivitySchema = z.object({
  id,
  kind: eventActivityKindSchema,
  // What the entry is about: the event itself, its status, or one of its rows.
  // "kitchen_beo" is one save of what the kitchen changed on the Kitchen BEO by hand.
  record: z.enum(["event", "status", "dish", "kitchen_beo", "shift", "position", "timeline", "payment", "scheduled_payment", "file"]),
  action: z.enum(["create", "update", "archive", "restore"]),
  // The app made the change on its own.
  automatic: z.boolean(),
  actorId: id.nullable(),
  actorName: z.string().nullable(),
  at: timestamp,
  // The row's name: the dish, the position, the shift's kind, the timeline
  // entry's activity or the scheduled payment's label. Empty for the event itself and for a payment.
  subject: z.string(),
  // The amount of a payment or a scheduled payment.
  amountCents: z.number().int().nullable(),
  // Why the status changed, when a reason was given.
  reason: z.string(),
  // What happened to a file, or to files added together; only on a "file" entry.
  file: fileEntrySchema.optional(),
  changes: z.record(z.string(), z.object({ before: z.unknown(), after: z.unknown() })),
});
export type EventActivity = z.infer<typeof eventActivitySchema>;

// The event's own fields that belong to a part of it other than its details.
// A change to only these is listed under that part.
export const eventActivityFields: Record<Exclude<EventActivityKind, "details">, readonly string[]> = {
  menu: ["foodTab", "drinksTab", "foodRowsDeleted", "drinksRowsDeleted", "deletedDishIds"],
  staffing: ["productionLeadId", "assistantLeadIds", "staffingPhases", "staffingNotes"],
  payments: ["paymentMethod", "revenueCents", "costLine", "costsComplete", "invoice", "invoiceSent"],
  files: [],
};

// What the app keeps for itself on an event: never shown as a change.
export const eventBookkeepingFields: readonly string[] = [
  "planningStaleAt", "leadId", "channel", "origin", "source", "receivedAt", "firstRespondedAt", "lead", "linkedInventory",
];
