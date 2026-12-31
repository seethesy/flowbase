import { and, eq, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { itemInputSchema, type InventoryItem, type ItemFlag } from "../../../shared/inventory";
import { nameKey, type QuickItemParsed } from "../../../shared/quick-item";
import type { Db, DbLike } from "../../db/client";
import { allInventoryItems, masterInventoryItems } from "../../db/schema";
import { ApiError } from "../../hono";
import { createItem } from "./inventory-items";

// An item added from the list that picks one (shared/quick-item.ts). The list
// offers it only when nothing has the name, and this makes sure of it: two
// people who add the same ingredient at once get one item between them.

const keyOf = (column: typeof allInventoryItems.name | typeof masterInventoryItems.item) =>
  sql`lower(regexp_replace(btrim(${column}), '\\s+', ' ', 'g'))`;

// What the picker would already show under this name: any consumable on a
// recipe's line, a Master item among the associated items.
async function sameName(tx: DbLike, input: QuickItemParsed) {
  const key = nameKey(input.name);
  const [row] = input.list === "kitchen"
    ? await tx.select({ name: allInventoryItems.name }).from(allInventoryItems)
      .where(and(isNull(allInventoryItems.archivedAt), eq(allInventoryItems.kind, "consumable"), eq(keyOf(allInventoryItems.name), key))).limit(1)
    : await tx.select({ name: masterInventoryItems.item }).from(masterInventoryItems)
      .where(and(isNull(masterInventoryItems.archivedAt), eq(keyOf(masterInventoryItems.item), key))).limit(1);
  return row;
}

export async function addQuickItem(db: Db, actor: Actor, input: QuickItemParsed): Promise<InventoryItem> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`quick-item:${nameKey(input.name)}`}, 0))`);
    const existing = await sameName(tx, input);
    if (existing) throw new ApiError(409, "ITEM_EXISTS", `${existing.name} is already in Inventory. Pick it from the list.`);
    // What is still to fill in, as an import marks it.
    const flags: ItemFlag[] = [...(input.categoryId ? [] : ["needs_category" as const]), "needs_count", "needs_cost"];
    const name = input.name.replace(/\s+/g, " ");
    return createItem(tx as Db, actor, itemInputSchema.parse({
      kind: "consumable",
      subtype: input.list === "kitchen" ? "ingredient" : "supply",
      name,
      ...(input.list === "master" && { item: name, subitem: "" }),
      categoryId: input.categoryId,
      unit: input.purchaseUnit,
      flags,
      consumable: { purchaseUnit: input.purchaseUnit },
    }));
  });
}
