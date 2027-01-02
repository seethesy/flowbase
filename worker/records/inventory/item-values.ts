import { asc } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { classificationKind, inventoryListOf, type InventoryItem } from "../../../shared/inventory";
import type { ItemValues } from "../../../shared/inventory-bulk";
import { fullView, writeAudit } from "../../audit/log";
import { among } from "../../db/among";
import type { DbLike } from "../../db/client";
import { allInventoryItems, inventoryCategories, inventoryConsumableDetails, inventoryTypes } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { groupBy } from "../core/paging";
import { conflict, itemTable, type ItemRow } from "./inventory-common";
import { snapshotOf, toItems } from "./inventory-items";

// Writing the fields several items are changed by at once: their Category, Type,
// vendor and par. The caller has locked the items and checked who may change them.

// Every item, locked in one order (by list, then id), so two of these at once
// can't wait on each other. 404 when one is gone.
export async function lockItems(tx: DbLike, ids: string[]): Promise<InventoryItem[]> {
  const found = await tx
    .select({ id: allInventoryItems.id, kind: allInventoryItems.kind, subtype: allInventoryItems.subtype })
    .from(allInventoryItems)
    .where(among(allInventoryItems.id, ids));
  if (found.length !== ids.length) throw notFound("Item");
  const byList = groupBy(found, inventoryListOf);
  const rows: ItemRow[] = [];
  for (const list of [...byList.keys()].sort()) {
    const table = itemTable(list);
    rows.push(...await tx.select().from(table)
      .where(among(table.id, byList.get(list)!.map((item) => item.id))).orderBy(asc(table.id)).for("update"));
  }
  return toItems(tx, fullView, rows);
}

export const valuesOf = (item: InventoryItem): ItemValues => ({
  category: item.category,
  categoryId: item.categoryId,
  typeId: item.typeId,
  consumable: item.consumable && {
    preferredVendor: item.consumable.preferredVendor,
    preferredVendorId: item.consumable.preferredVendorId,
    parLevel: item.consumable.parLevel,
  },
});

type Classification = Pick<ItemValues, "categoryId" | "typeId">;

// The categories and types these values name, archived ones too.
export async function readClassifications(tx: DbLike, values: Classification[]) {
  const idsOf = (key: keyof Classification) => [...new Set(values.map((value) => value[key]).filter((id) => id !== null))];
  const types = await tx.select().from(inventoryTypes).where(among(inventoryTypes.id, idsOf("typeId")));
  const categories = await tx.select().from(inventoryCategories)
    .where(among(inventoryCategories.id, [...new Set([...idsOf("categoryId"), ...types.map((type) => type.categoryId)])]));
  return { categories: new Map(categories.map((row) => [row.id, row])), types: new Map(types.map((row) => [row.id, row])) };
}
export type Classifications = Awaited<ReturnType<typeof readClassifications>>;

// An item's category is of its kind, and its type is in that category.
export function requireClassification(item: InventoryItem, { categoryId, typeId }: Classification, known: Classifications) {
  const category = categoryId === null ? null : known.categories.get(categoryId);
  if (category === undefined || (category && category.kind !== classificationKind(item)))
    throw new ApiError(400, "INVALID_CATEGORY", `${item.name} can't have that category.`);
  const type = typeId === null ? null : known.types.get(typeId);
  if (type === undefined || (type && type.categoryId !== categoryId))
    throw new ApiError(400, "INVALID_TYPE", `${item.name} can't have that type: it belongs to another category.`);
}

// The item's values with another category and type. Outside Bar the older
// category text takes the category's name, as in a save of the item.
export function reclassified(item: InventoryItem, to: Classification, known: Classifications): ItemValues {
  requireClassification(item, to, known);
  const category = to.categoryId === null ? undefined : known.categories.get(to.categoryId);
  const type = to.typeId === null ? undefined : known.types.get(to.typeId);
  for (const row of [category, type])
    if (row?.archivedAt) throw conflict("ARCHIVED", `${row.name} is archived.`);
  const follows = category && category.id !== item.categoryId && category.kind !== "bar";
  return { ...valuesOf(item), ...to, ...(follows && { category: category.name }) };
}

export function requireActive(item: InventoryItem) {
  if (item.archivedAt) throw conflict("ARCHIVED", `${item.name} is archived.`);
}

// Writes each item's values, with one history entry an item, and answers their
// new versions. An item that already has them is left alone.
export async function writeItemValues(
  tx: DbLike,
  actor: Actor,
  edits: { item: InventoryItem; next: ItemValues }[],
): Promise<Map<string, string>> {
  const key = (value: unknown) => JSON.stringify(value);
  const classOf = ({ category, categoryId, typeId }: ItemValues) => ({ category, categoryId, typeId });
  const boughtOf = ({ consumable: c }: ItemValues) => c && { preferredVendor: c.preferredVendor, preferredVendorId: c.preferredVendorId, parLevel: c.parLevel };
  const changes = edits.map(({ item, next }) => {
    const was = valuesOf(item);
    return {
      item, next,
      classified: key(classOf(was)) !== key(classOf(next)),
      bought: key(boughtOf(was)) !== key(boughtOf(next)),
    };
  }).filter((change) => change.classified || change.bought);
  // One statement for the items of a list that take the same values.
  const after: ItemRow[] = [];
  for (const group of groupBy(changes, (change) => key([change.item.list, change.classified && classOf(change.next)])).values()) {
    const table = itemTable(group[0].item.list);
    after.push(...await tx.update(table)
      .set({ ...(group[0].classified && classOf(group[0].next)), updatedBy: actor.userId })
      .where(among(table.id, group.map((change) => change.item.id))).returning());
  }
  for (const group of groupBy(changes.filter((change) => change.bought), (change) => key(boughtOf(change.next))).values())
    await tx.update(inventoryConsumableDetails)
      .set({ ...boughtOf(group[0].next), updatedBy: actor.userId })
      .where(among(inventoryConsumableDetails.itemId, group.map((change) => change.item.id)));
  const before = new Map(changes.map((change) => [change.item.id, change.item]));
  for (const item of await toItems(tx, fullView, after)) {
    await writeAudit(tx, actor, {
      entityType: "inventory_item",
      entityId: item.id,
      action: "update",
      before: snapshotOf(before.get(item.id)!),
      after: snapshotOf(item),
    });
    await emitDomainEvent(tx, { name: "inventory_item.updated", entityId: item.id });
  }
  return new Map(after.map((row) => [row.id, row.updatedAt.toISOString()]));
}

// An approved request's categories and types, by item.
export async function applyClassifications(tx: DbLike, actor: Actor, wanted: Map<string, Classification>) {
  const items = await lockItems(tx, [...wanted.keys()]);
  const known = await readClassifications(tx, [...wanted.values()]);
  items.forEach(requireActive);
  await writeItemValues(tx, actor, items.map((item) => ({ item, next: reclassified(item, wanted.get(item.id)!, known) })));
}
