import { z } from "zod";
import { id, timestamp } from "./schema-primitives";
import type { Action } from "./policy";

// Bulk delete with Undo. Deleting archives the record and marks it
// deleted in `deletions` (who and when); it is hidden even from the Show archived
// lists, and an Admin can restore it from Company settings › History, or delete it
// permanently: its row, the rows it owns and their files go for good (every
// type).
export const deletableEntities = [
  "lead",
  "client",
  "venue",
  "event",
  "vendor",
  "inventory_item",
  "recipe",
  // The staff directory and SOPs tabs.
  "staff_member",
  "sop",
  // The Events screen's BEOs tab.
  "beo",
  // The Purchasing tab: only Draft, Rejected and Cancelled lists.
  "order_list",
  // A proposal with its versions (Admin and the record's salesperson).
  "proposal",
] as const;
export const deletableEntitySchema = z.enum(deletableEntities);
export type DeletableEntity = z.infer<typeof deletableEntitySchema>;

export const deletableLabels: Record<DeletableEntity, string> = {
  lead: "Lead",
  client: "Client",
  venue: "Venue",
  event: "Event",
  vendor: "Vendor",
  inventory_item: "Inventory Item",
  recipe: "Recipe",
  staff_member: "Staff Member",
  sop: "SOP",
  beo: "BEO",
  order_list: "Order List",
  proposal: "Proposal",
};

// Anyone who can edit a record can delete it.
export const deletePermission: Record<DeletableEntity, Action> = {
  lead: "leads.update",
  client: "clients.write",
  venue: "venues.write",
  event: "events.write",
  vendor: "inventory.write",
  inventory_item: "inventory.write",
  recipe: "recipes.write",
  staff_member: "users.manage",
  sop: "sops.write",
  // Editing a BEO needs events.write, as on the BEO page.
  beo: "events.write",
  order_list: "order_lists.write",
  // Further limited to the Admin and the record's salesperson.
  proposal: "proposals.write",
};

export const MAX_BULK_DELETE = 100;
export const bulkDeleteSchema = z.object({
  entityType: deletableEntitySchema,
  ids: z.array(id).min(1).max(MAX_BULK_DELETE),
});
export type BulkDelete = z.infer<typeof bulkDeleteSchema>;

export const deleteResultSchema = z.object({
  deleted: z.array(id),
  skipped: z.array(z.object({ id, name: z.string(), reason: z.string() })),
});
export type DeleteResult = z.infer<typeof deleteResultSchema>;

export const deletedRecordSchema = z.object({
  id,
  entityType: deletableEntitySchema,
  entityId: id,
  name: z.string(),
  deletedAt: timestamp,
  deletedBy: z.object({ id, name: z.string() }).nullable(),
});
export type DeletedRecord = z.infer<typeof deletedRecordSchema>;
// All deleted records, also those the list leaves out.
export const deletedCountSchema = z.object({ count: z.number().int().min(0) });
export type DeletedCount = z.infer<typeof deletedCountSchema>;

// Delete permanently: what went, and what stayed because something
// else still uses it.
export const purgeResultSchema = z.object({
  purged: z.array(id),
  skipped: z.array(z.object({ id, name: z.string(), reason: z.string() })),
});
export type PurgeResult = z.infer<typeof purgeResultSchema>;
// Company settings › History's Clear history: every deleted record at once.
export const clearResultSchema = z.object({
  purged: z.array(z.object({ id, entityType: deletableEntitySchema })),
  skipped: z.array(z.object({ id, entityType: deletableEntitySchema, name: z.string(), reason: z.string() })),
});
export type ClearResult = z.infer<typeof clearResultSchema>;
