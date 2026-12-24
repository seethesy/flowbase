import { canSeeField } from "../../../shared/visibility";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { samePack, type CostChange, type PricePack } from "../../../shared/inventory";
import type { Db, DbLike } from "../../db/client";
import { inventoryCostHistory } from "../../db/schema";
import { forbidden } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { findItem } from "./inventory-items";
import { keyset, type Page, type PageRequest } from "../core/paging";

// ---- Costs ----

// Who a price is from: a vendor of the directory, or only a name.
export type PriceVendor = { id: string | null; name: string };

// Logs a price in the caller's transaction, after the new cost is stored: the
// cost, who it is from (null when nobody said) and the pack it buys, all as they
// are now, so a later change to the item or its vendor leaves it alone. Emits
// inventory_item.cost_changed, on which recipe costing recalculates every recipe
// using the item, only when the item's own cost moved: the same cost from
// another vendor is a price of its own but changes no recipe.
export async function recordCostChange(
  tx: DbLike,
  actor: Actor,
  { vendor, eachSize, ...change }: PricePack & {
    itemId: string;
    previousCents: number | null;
    unitCostCents: number | null;
    source: CostChange["source"];
    vendor: PriceVendor | null;
  },
) {
  const [row] = await tx
    .insert(inventoryCostHistory)
    .values({
      ...change,
      vendorId: vendor?.id ?? null,
      vendorName: vendor?.name ?? null,
      eachSizeQuantity: eachSize?.quantity ?? null,
      eachSizeUnit: eachSize?.unit ?? null,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    })
    .returning({ id: inventoryCostHistory.id });
  if (change.previousCents === change.unitCostCents) return;
  await emitDomainEvent(tx, {
    name: "inventory_item.cost_changed",
    entityId: change.itemId,
    data: {
      costChangeId: row.id,
      previousCents: change.previousCents,
      unitCostCents: change.unitCostCents,
      source: change.source,
    },
  });
}

type CostRow = typeof inventoryCostHistory.$inferSelect;
const packOf = (row: CostRow): PricePack => ({
  purchaseUnit: row.purchaseUnit,
  packCount: row.packCount,
  eachSize:
    row.eachSizeQuantity !== null && row.eachSizeUnit
      ? { quantity: row.eachSizeQuantity, unit: row.eachSizeUnit }
      : null,
});

// Each item's latest price, by item id.
export async function latestPrices(tx: DbLike, itemIds: string[]) {
  if (!itemIds.length) return new Map<string, CostRow>();
  const rows = await tx
    .selectDistinctOn([inventoryCostHistory.itemId])
    .from(inventoryCostHistory)
    .where(inArray(inventoryCostHistory.itemId, itemIds))
    .orderBy(inventoryCostHistory.itemId, desc(inventoryCostHistory.createdAt), desc(inventoryCostHistory.id));
  return new Map(rows.map((row) => [row.itemId, row]));
}

// A price logged without a pack was for the item's pack of the time. When the
// item is given another pack, its latest price, which is the item's cost, keeps
// the pack it is leaving, while that is still known.
export async function keepPackOfLatestPrice(
  tx: DbLike,
  { itemId, unitCostCents, eachSize, ...pack }: PricePack & { itemId: string; unitCostCents: number | null },
) {
  if (unitCostCents === null) return;
  const latest = (await latestPrices(tx, [itemId])).get(itemId);
  if (latest?.unitCostCents !== unitCostCents || latest.purchaseUnit) return;
  await tx
    .update(inventoryCostHistory)
    .set({ ...pack, eachSizeQuantity: eachSize?.quantity ?? null, eachSizeUnit: eachSize?.unit ?? null })
    .where(eq(inventoryCostHistory.id, latest.id));
}

// Whether a received price says nothing the item's latest one doesn't: that one
// was received too, at the same cost, for the same pack, from the same vendor. A
// price typed by hand is never the vendor's own. Two vendors of the directory
// are the same by their record (a rename doesn't matter), others by name.
export function repeatsPrice(
  last: CostRow | undefined,
  price: PricePack & { unitCostCents: number | null; vendor: PriceVendor | null },
) {
  if (last?.source !== "receiving" || last.unitCostCents !== price.unitCostCents || !samePack(packOf(last), price)) return false;
  if (last.vendorId && price.vendor?.id) return last.vendorId === price.vendor.id;
  const named = (name: string | null | undefined) => name?.trim().toLowerCase() ?? null;
  return named(last.vendorName) === named(price.vendor?.name);
}

export async function listCostHistory(
  db: Db,
  actor: Actor,
  itemId: string,
  page: PageRequest = {},
): Promise<Page<CostChange>> {
  if (!canSeeField(actor, "internal_cost")) throw forbidden();
  await findItem(db, itemId);
  const paging = keyset<CostRow>(
    [
      { column: inventoryCostHistory.createdAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
      { column: inventoryCostHistory.id, type: "uuid", desc: true, of: (row) => row.id },
    ],
    page,
  );
  const rows = await db
    .select()
    .from(inventoryCostHistory)
    .where(and(eq(inventoryCostHistory.itemId, itemId), paging.where))
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) =>
    kept.map((row) => ({
      id: row.id,
      previousCents: row.previousCents,
      unitCostCents: row.unitCostCents,
      source: row.source,
      changedBy: row.createdBy,
      changedAt: row.createdAt.toISOString(),
      vendorId: row.vendorId,
      vendorName: row.vendorName,
      ...packOf(row),
    })),
  );
}
