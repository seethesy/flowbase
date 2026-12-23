import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  inventoryListOf,
  sectionKindFor,
  type InventoryList,
  type LocationChange,
  type LocationChangeResult,
} from "../../../shared/inventory";
import { writeAudit } from "../../audit/log";
import type { Db } from "../../db/client";
import {
  allInventoryItems,
  inventoryConsumableDetails,
  inventoryLocations,
  inventoryStock,
} from "../../db/schema";
import { forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can } from "../../policy";
import { itemTable, listAction, type ItemRow } from "./inventory-common";
import { recordMovement } from "./inventory-ledger";
import { requireStockSection } from "./inventory-sections";

// Change Location on several items: everything each one holds, in every place
// and color, goes to the one location as transfers, so quantities stay as they
// were. A consumable's own location (where its deliveries go) becomes that one
// too, with or without stock. An item that is already there is left alone, and
// one that can't be moved is skipped with the reason. All in one transaction.
export async function changeItemsLocation(
  db: Db,
  actor: Actor,
  { itemIds, sectionId }: LocationChange,
): Promise<LocationChangeResult> {
  const ids = [...new Set(itemIds)];
  return db.transaction(async (tx) => {
    const found = await tx
      .select({ id: allInventoryItems.id, kind: allInventoryItems.kind, subtype: allInventoryItems.subtype })
      .from(allInventoryItems)
      .where(inArray(allInventoryItems.id, ids));
    if (found.length !== ids.length) throw notFound("Item");
    const byList = new Map<InventoryList, string[]>();
    for (const item of found) {
      const list = inventoryListOf(item);
      byList.set(list, [...(byList.get(list) ?? []), item.id]);
    }
    for (const list of byList.keys())
      if (!can(actor, listAction(list, "write"))) throw forbidden();

    // Locked in one order, the items and then their locations, as every stock
    // change does, so two of these at once can't wait on each other.
    const items: ItemRow[] = [];
    for (const list of [...byList.keys()].sort()) {
      const table = itemTable(list);
      items.push(...await tx.select().from(table)
        .where(inArray(table.id, byList.get(list)!)).orderBy(asc(table.id)).for("update"));
    }
    const held = await tx
      .select({ itemId: inventoryStock.itemId, sectionId: inventoryStock.sectionId, color: inventoryStock.color, quantity: inventoryStock.quantity })
      .from(inventoryStock)
      .where(and(inArray(inventoryStock.itemId, ids), ne(inventoryStock.quantity, 0)))
      .orderBy(asc(inventoryStock.sectionId), asc(inventoryStock.color));
    const homes = new Map((await tx
      .select({ itemId: inventoryConsumableDetails.itemId, sectionId: inventoryConsumableDetails.storageSectionId })
      .from(inventoryConsumableDetails)
      .where(inArray(inventoryConsumableDetails.itemId, ids))
    ).map((row) => [row.itemId, row.sectionId]));
    const places = new Map((await tx
      .select({ id: inventoryLocations.id, name: inventoryLocations.name })
      .from(inventoryLocations)
      .where(inArray(inventoryLocations.id, [
        sectionId,
        ...held.map((level) => level.sectionId),
        ...[...homes.values()].filter((home) => home !== null),
      ]))
      .orderBy(asc(inventoryLocations.id))
      .for("update")
    ).map((row) => [row.id, row.name]));
    for (const kind of new Set(items.map(sectionKindFor)))
      if (kind) await requireStockSection(tx, sectionId, kind);

    const result: LocationChangeResult = { changed: [], skipped: [] };
    for (const item of items) {
      const skip = (reason: string) => result.skipped.push({ id: item.id, name: item.name, reason });
      if (item.archivedAt) {
        skip("is archived");
        continue;
      }
      const stock = held.filter((level) => level.itemId === item.id);
      const elsewhere = stock.filter((level) => level.sectionId !== sectionId);
      const home = homes.get(item.id);
      // Only a consumable has a place of its own; anything else is where its stock is.
      if (home === undefined && !stock.length) {
        skip("has no stock to move");
        continue;
      }
      const moveHome = home !== undefined && home !== sectionId;
      if (!elsewhere.length && !moveHome) continue;
      for (const level of elsewhere)
        await recordMovement(tx, actor, item, {
          type: "transfer",
          color: level.color,
          changes: [
            { sectionId: level.sectionId, quantity: -level.quantity },
            { sectionId, quantity: level.quantity },
          ],
          reason: "Location changed",
        });
      if (moveHome) {
        await tx
          .update(inventoryConsumableDetails)
          .set({ storageSectionId: sectionId, updatedBy: actor.userId })
          .where(eq(inventoryConsumableDetails.itemId, item.id));
        const table = itemTable(inventoryListOf(item));
        await tx.update(table).set({ updatedBy: actor.userId }).where(eq(table.id, item.id));
        await emitDomainEvent(tx, { name: "inventory_item.updated", entityId: item.id });
      }
      const was = [...new Set([...(home ? [home] : []), ...stock.map((level) => level.sectionId)])];
      await writeAudit(tx, actor, {
        entityType: "inventory_item",
        entityId: item.id,
        action: "update",
        before: { location: was.map((id) => places.get(id)).join(", ") || null },
        after: { location: places.get(sectionId) },
      });
      result.changed.push(item.id);
    }
    return result;
  });
}
