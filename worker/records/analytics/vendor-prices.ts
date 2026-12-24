import { and, asc, desc, eq, isNotNull, isNull, max, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { BarContainer } from "../../../shared/inventory";
import type { Unit } from "../../../shared/units";
import { commonUnit, type PricedRecipe, type VendorPriceItem, type VendorPrices } from "../../../shared/vendor-prices";
import { canSeeField } from "../../../shared/visibility";
import type { DbLike } from "../../db/client";
import {
  allInventoryItems,
  inventoryBarDetails,
  inventoryConsumableDetails,
  inventoryCostHistory,
  recipeLines,
  recipes,
  vendors,
} from "../../db/schema";
import { forbidden, notFound } from "../../hono";
import { analyticsScope, can } from "../../policy";

// Vendor Price History (Analytics › Operations): what the inventory recorded of
// an item's prices. The common unit, the suppliers and the changes are worked
// out in shared/vendor-prices.ts. For people who read all of Analytics and may
// see inventory costs; the recipes are for those who may also read the Recipe Book.
function requireReader(actor: Actor) {
  if (analyticsScope(actor) !== "all" || !canSeeField(actor, "internal_cost")) throw forbidden();
}

// Far more than an item, a list or a recipe book has: a bound on each query.
const ITEMS = 2000;
const PRICES = 1000;
const LINES = 2000;

const { itemId, unitCostCents, createdAt } = inventoryCostHistory;
// An entry that cleared the cost is no price.
const isPrice = isNotNull(unitCostCents);

export async function vendorPriceItems(db: DbLike, actor: Actor): Promise<VendorPriceItem[]> {
  requireReader(actor);
  const priced = db.select({ itemId, at: max(createdAt).as("latest_at") }).from(inventoryCostHistory).where(isPrice).groupBy(itemId).as("priced");
  const rows = await db
    .select({ id: allInventoryItems.id, name: allInventoryItems.name, unit: allInventoryItems.unit, at: priced.at })
    .from(priced)
    .innerJoin(allInventoryItems, eq(allInventoryItems.id, priced.itemId))
    .where(and(eq(allInventoryItems.kind, "consumable"), isNull(allInventoryItems.archivedAt)))
    .orderBy(desc(priced.at), asc(allInventoryItems.name))
    .limit(ITEMS);
  return rows.map(({ id, name, unit, at }) => ({ id, name, unit: commonUnit(unit as Unit), latestAt: at!.toISOString() }));
}

const packOf = (row: { packCount: number | null; eachSizeQuantity: number | null; eachSizeUnit: string | null }) => ({
  packCount: row.packCount,
  eachSize: row.eachSizeQuantity !== null && row.eachSizeUnit ? { quantity: row.eachSizeQuantity, unit: row.eachSizeUnit as Unit } : null,
});

export async function vendorPrices(db: DbLike, actor: Actor, id: string): Promise<VendorPrices> {
  requireReader(actor);
  const [found] = await db
    .select({ name: allInventoryItems.name, unit: allInventoryItems.unit, container: inventoryBarDetails.container, detail: inventoryConsumableDetails })
    .from(allInventoryItems)
    .innerJoin(inventoryConsumableDetails, eq(inventoryConsumableDetails.itemId, allInventoryItems.id))
    .leftJoin(inventoryBarDetails, eq(inventoryBarDetails.itemId, allInventoryItems.id))
    .where(and(eq(allInventoryItems.id, id), eq(allInventoryItems.kind, "consumable")));
  if (!found) throw notFound("Item");
  const [prices, lines] = await Promise.all([
    db.select({ price: inventoryCostHistory, vendorName: vendors.name })
      .from(inventoryCostHistory)
      .leftJoin(vendors, eq(vendors.id, inventoryCostHistory.vendorId))
      .where(and(eq(itemId, id), isPrice))
      .orderBy(desc(createdAt), desc(inventoryCostHistory.id))
      .limit(PRICES),
    can(actor, "recipes.read")
      ? db.select({ id: recipes.id, name: recipes.name, servings: recipes.yieldServings, quantity: recipeLines.quantity, unit: recipeLines.unit })
        .from(recipeLines)
        .innerJoin(recipes, eq(recipes.id, recipeLines.recipeId))
        .where(and(eq(recipeLines.itemId, id), isNull(recipeLines.archivedAt), isNull(recipes.archivedAt)))
        .orderBy(asc(sql`lower(${recipes.name})`), asc(recipes.id), asc(recipeLines.sortOrder))
        .limit(LINES)
      : null,
  ]);
  const inRecipes = new Map<string, PricedRecipe>();
  for (const { quantity, unit, ...recipe } of lines ?? []) {
    const known = inRecipes.get(recipe.id) ?? { ...recipe, lines: [] };
    known.lines.push({ quantity, unit: unit as Unit | null });
    inRecipes.set(recipe.id, known);
  }
  return {
    item: {
      id, name: found.name, unit: commonUnit(found.unit as Unit), container: found.container as BarContainer | null,
      purchaseUnit: found.detail.purchaseUnit as Unit, ...packOf(found.detail),
    },
    prices: prices.reverse().map(({ price, vendorName }) => ({
      id: price.id, at: price.createdAt.toISOString(), source: price.source, costCents: price.unitCostCents!,
      vendorId: price.vendorId, vendorName: vendorName ?? price.vendorName,
      purchaseUnit: price.purchaseUnit as Unit | null, ...packOf(price),
    })),
    recipes: lines && [...inRecipes.values()],
  };
}
