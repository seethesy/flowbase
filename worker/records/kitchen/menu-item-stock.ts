import { eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { inventoryConsumableDetails, recipes } from "../../db/schema";

// A menu item's stock link shows what is on hand and the cost each; it
// reserves and deducts nothing. When the linked stock item is archived (the
// first step of deleting it), every menu item linked to it stays, unlinked,
// with the stock item's last unit cost kept as its typed cost each (or the
// amount it already had when the stock item had no cost). Runs inside the
// archive's transaction.
export async function unlinkStockItem(tx: DbLike, actor: Actor, itemId: string) {
  const linked = await tx
    .select({ id: recipes.id, costEachCents: recipes.costEachCents })
    .from(recipes)
    .where(eq(recipes.stockItemId, itemId));
  if (!linked.length) return;
  const [details] = await tx
    .select({ unitCostCents: inventoryConsumableDetails.unitCostCents })
    .from(inventoryConsumableDetails)
    .where(eq(inventoryConsumableDetails.itemId, itemId));
  for (const row of linked) {
    const costEachCents = details?.unitCostCents ?? row.costEachCents;
    await tx
      .update(recipes)
      .set({ stockItemId: null, costEachCents, updatedBy: actor.userId })
      .where(eq(recipes.id, row.id));
    await writeAudit(tx, actor, {
      entityType: "recipe",
      entityId: row.id,
      action: "update",
      before: { stockItemId: itemId, costEachCents: row.costEachCents },
      after: { stockItemId: null, costEachCents },
    });
  }
}
