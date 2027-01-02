import { z } from "zod";
import { classificationKind, consumableDetailsInputSchema, type InventoryItem, type InventoryList } from "./inventory";
import type { Action } from "./policy";
import { id, text, timestamp } from "./schema-primitives";

// Several items changed at once from an inventory table: what Edit can set, the
// rules for which items each field reaches (the form's preview and the save read
// the same ones), and the values Undo puts back.

export const MAX_BULK_ITEMS = 200;
export const BULK_LIMIT_MESSAGE = `Change at most ${MAX_BULK_ITEMS} items at a time.`;

// A field left out stays as it is on every item, and null clears it.
export const bulkEditSchema = z.object({
  items: z.array(z.object({ id, updatedAt: timestamp })).min(1, "Pick at least one item.").max(MAX_BULK_ITEMS, BULK_LIMIT_MESSAGE),
  set: z.object({
    categoryId: id.nullable().optional(),
    typeId: id.nullable().optional(),
    // A vendor of the directory, or a name.
    vendor: z.union([z.object({ id }), z.object({ name: text(200).min(1, "Enter the vendor's name.") })]).nullable().optional(),
    parLevel: consumableDetailsInputSchema.shape.parLevel.unwrap().optional(),
  }).refine((set) => Object.values(set).some((value) => value !== undefined), "Pick at least one field to change."),
});
export type BulkEdit = z.infer<typeof bulkEditSchema>;
export type BulkSet = BulkEdit["set"];

// An item's values of those fields. `category` is the older text that follows
// the Category outside Bar; only consumables have a vendor and a par.
export const itemValuesSchema = z.object({
  category: text(100),
  categoryId: id.nullable(),
  typeId: id.nullable(),
  consumable: z.object({
    preferredVendor: text(200),
    preferredVendorId: id.nullable(),
    parLevel: consumableDetailsInputSchema.shape.parLevel.unwrap(),
  }).nullable(),
});
export type ItemValues = z.infer<typeof itemValuesSchema>;

export const bulkEditResultSchema = z.object({
  // The items written, each with its version now and the values it had.
  changed: z.array(z.object({ id, updatedAt: timestamp, was: itemValuesSchema })),
  // The one request for the items whose change needs approval, and how many they are.
  approvalId: id.nullable(),
  requested: z.number().int(),
});
export type BulkEditResult = z.infer<typeof bulkEditResultSchema>;

// Undo sends the result back: it applies only while every item still has the
// version the change left it with and the request is still pending.
export const bulkUndoSchema = z.object({
  items: bulkEditResultSchema.shape.changed.max(MAX_BULK_ITEMS, BULK_LIMIT_MESSAGE),
  approvalId: id.nullable(),
}).refine((undo) => undo.items.length > 0 || undo.approvalId !== null, "There is nothing to undo.");
export type BulkUndo = z.infer<typeof bulkUndoSchema>;
export const bulkUndoResultSchema = z.object({ restored: z.number().int() });

// How a person's change to an item is made: at once, by asking for approval
// (rentals and services), or not at all.
export function bulkAccess(item: { kind: InventoryItem["kind"]; list: InventoryList }, can: (action: Action) => boolean): "direct" | "request" | null {
  if (can(item.list === "kitchen" ? "recipes.write" : "inventory.write") && (item.kind === "consumable" || can("rentals.apply_directly"))) return "direct";
  return item.kind !== "consumable" && can("inventory.changes.request") ? "request" : null;
}

type Classified = Pick<InventoryItem, "kind" | "subtype" | "categoryId" | "typeId">;
// What is set, with what the rules need to know of it.
export type BulkTarget = {
  category?: { id: string; kind: string } | null;
  type?: { id: string; categoryId: string; kind: string } | null;
};
// A category belongs to one kind of item and a type to one category; clearing
// either reaches every item.
const reaches = (item: Classified, target: { kind: string } | null | undefined) =>
  target !== undefined && (target === null || target.kind === classificationKind(item));
export const categoryApplies = (item: Classified, target: BulkTarget) => reaches(item, target.category);
export const typeApplies = (item: Classified, target: BulkTarget) => reaches(item, target.type);
// The category and type an item ends up with. A new category keeps the type only
// if nothing changed; `fits` is false for a type whose category the item isn't in.
export function classified(item: Classified, target: BulkTarget) {
  const categoryId = categoryApplies(item, target) ? target.category?.id ?? null : item.categoryId;
  const typeId = typeApplies(item, target) ? target.type?.id ?? null : categoryId === item.categoryId ? item.typeId : null;
  return { categoryId, typeId, fits: !target.type || !typeApplies(item, target) || target.type.categoryId === categoryId };
}
