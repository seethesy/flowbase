import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { priceReport, vendorPriceItemSchema, vendorPricesSchema } from "../../../shared/vendor-prices";
import type { RunWithDb } from "../../../worker/hono";
import { vendorPriceItems, vendorPrices } from "../../../worker/records/analytics/vendor-prices";
import { insertItems, type ItemValues } from "../../fixtures/inventory-tables";

// Vendor Price History through the real API and database.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const actor = (role: Role): Actor => ({ userId: "c0000000-0000-4000-8000-000000000001", role });
const call = (path: string, role: Role = "admin") =>
  createApp({ withDb, resolveActor: async () => actor(role) }).request(`/api/analytics/vendor-prices${path}`, {}, { ASSETS: { fetch } });
const answer = async (path: string) => {
  const response = await call(path);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json();
};
const listed = async () => vendorPriceItemSchema.array().parse(await answer("/items"));
const pricesOf = async (id: string) => vendorPricesSchema.parse(await answer(`?item=${id}`));

const tables = sql`truncate table recipe_lines, recipes, inventory_cost_history, inventory_bar_details, inventory_consumable_details, master_inventory_items, bar_inventory_items, kitchen_ingredients, vendors cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => { await db.execute(tables); });
afterAll(async () => {
  setPolicyMatrix(null);
  await db.execute(tables);
  await client.end();
});

const vendor = async (name: string) => (await db.insert(s.vendors).values({ name, type: "beverage_distributor" }).returning())[0].id;
type Details = typeof s.inventoryConsumableDetails.$inferInsert;
async function item(name: string, details: Partial<Details> = {}, values: Partial<ItemValues> = {}) {
  const [row] = await insertItems(db, { kind: "consumable", subtype: "bar", name, unit: "each", ...values });
  await db.insert(s.inventoryConsumableDetails).values({ itemId: row.id, purchaseUnit: "case", packCount: 12, ...details });
  return row.id;
}
type Entry = typeof s.inventoryCostHistory.$inferInsert;
const entry = async (itemId: string, day: string, unitCostCents: number | null, values: Partial<Entry> = {}) =>
  (await db.insert(s.inventoryCostHistory).values({ itemId, unitCostCents, source: "receiving", createdAt: new Date(`${day}T15:00:00Z`), ...values }).returning())[0].id;
const caseOf = (packCount: number) => ({ purchaseUnit: "case", packCount });
async function recipe(name: string, lines: Partial<typeof s.recipeLines.$inferInsert>[], itemId: string, values: Partial<typeof s.recipes.$inferInsert> = {}) {
  const [row] = await db.insert(s.recipes).values({ name, category: "Drinks", yieldServings: 8, ...values }).returning();
  await db.insert(s.recipeLines).values(lines.map((line, sortOrder) => ({ recipeId: row.id, itemId, sortOrder, ...line })));
  return row.id;
}

it("lists the items that have a price, the latest price first", async () => {
  const [prosecco, flour, retired, cleared] = [
    await item("Prosecco", {}, { unit: "case" }), await item("Bread flour", { purchaseUnit: "lb", packCount: null }, { subtype: "ingredient", unit: "lb" }),
    await item("Retired cordial", {}, { archivedAt: new Date() }), await item("Cleared price"),
  ];
  await item("Never priced");
  await entry(flour, "2026-03-01", 95);
  await entry(prosecco, "2026-02-01", 2400);
  await entry(prosecco, "2026-03-05", 3000);
  await entry(retired, "2026-03-09", 1000);
  await entry(cleared, "2026-03-10", null);
  expect(await listed()).toEqual([
    // Stock kept by the case is compared by the each.
    { id: prosecco, name: "Prosecco", unit: "each", latestAt: "2026-03-05T15:00:00.000Z" },
    { id: flour, name: "Bread flour", unit: "lb", latestAt: "2026-03-01T15:00:00.000Z" },
  ]);
});

it("answers an item's prices oldest first, each with its own supplier, pack and source", async () => {
  const harbor = await vendor("Harbor Wine");
  const prosecco = await item("Prosecco", { packCount: 15, unitCostCents: 3000 });
  await db.insert(s.inventoryBarDetails).values({ itemId: prosecco, container: "bottle" });
  const later = await entry(prosecco, "2026-03-05", 3000, { vendorId: harbor, vendorName: "Harbor Wine Co", ...caseOf(15), eachSizeQuantity: 750, eachSizeUnit: "ml" });
  const named = await entry(prosecco, "2026-03-02", 2400, { vendorName: "Corner Store", ...caseOf(12), source: "manual" });
  const old = await entry(prosecco, "2026-02-01", 2300, { source: "manual" });
  await entry(prosecco, "2026-03-03", null, { source: "manual" });
  await entry(await item("Another item"), "2026-03-04", 500);

  const answered = await pricesOf(prosecco);
  expect(answered.item).toEqual({ id: prosecco, name: "Prosecco", unit: "each", container: "bottle", purchaseUnit: "case", packCount: 15, eachSize: null });
  const unknown = { vendorId: null, vendorName: null, purchaseUnit: null, packCount: null, eachSize: null };
  expect(answered.prices).toEqual([
    // Recorded before suppliers and packs were: nothing is made up for it.
    { id: old, at: "2026-02-01T15:00:00.000Z", source: "manual", costCents: 2300, ...unknown },
    { id: named, at: "2026-03-02T15:00:00.000Z", source: "manual", costCents: 2400, ...unknown, vendorName: "Corner Store", ...caseOf(12) },
    // A vendor with a record goes by its present name.
    { id: later, at: "2026-03-05T15:00:00.000Z", source: "receiving", costCents: 3000, vendorId: harbor, vendorName: "Harbor Wine", ...caseOf(15), eachSize: { quantity: 750, unit: "ml" } },
  ]);
  const { lines, prices } = priceReport(answered, "all");
  expect(lines.map(({ name }) => name)).toEqual(["Harbor Wine", "Corner Store"]);
  expect(prices.map(({ perUnitCents }) => perUnitCents)).toEqual([null, 200, 200]);
});

it("keeps each price under the supplier it came from when the item's preferred vendor changes", async () => {
  const [harbor, summit] = [await vendor("Harbor Wine"), await vendor("Summit Beverage")];
  const prosecco = await item("Prosecco", { preferredVendorId: harbor, preferredVendor: "Harbor Wine" });
  await entry(prosecco, "2026-02-01", 2300);
  await entry(prosecco, "2026-03-01", 2400, { vendorId: harbor, vendorName: "Harbor Wine", ...caseOf(12) });
  const before = await pricesOf(prosecco);
  await db.update(s.inventoryConsumableDetails).set({ preferredVendorId: summit, preferredVendor: "Summit Beverage" }).where(eq(s.inventoryConsumableDetails.itemId, prosecco));
  expect((await pricesOf(prosecco)).prices).toEqual(before.prices);
  expect(before.prices.map(({ vendorName }) => vendorName)).toEqual([null, "Harbor Wine"]);
});

it("answers the lines of each recipe that uses the item, archived recipes and lines left out", async () => {
  const [prosecco, juice] = [await item("Prosecco"), await item("Peach juice")];
  await entry(prosecco, "2026-03-01", 2400);
  const spritz = await recipe("spritz", [{ quantity: 4, unit: "each" }, { quantity: 1, unit: "case" }, { quantity: 9, unit: "each", archivedAt: new Date() }], prosecco);
  const bellini = await recipe("Bellini", [{}], prosecco, { yieldServings: null });
  await recipe("Old punch", [{ quantity: 2, unit: "each" }], prosecco, { archivedAt: new Date() });
  await recipe("Peach cooler", [{ quantity: 2, unit: "each" }], juice);
  expect((await pricesOf(prosecco)).recipes).toEqual([
    { id: bellini, name: "Bellini", servings: null, lines: [{ quantity: null, unit: null }] },
    { id: spritz, name: "spritz", servings: 8, lines: [{ quantity: 4, unit: "each" }, { quantity: 1, unit: "case" }] },
  ]);
});

it("keeps the recipes from someone who may not see the Recipe Book", async () => {
  const prosecco = await item("Prosecco");
  await entry(prosecco, "2026-03-01", 2400);
  await recipe("Bellini", [{ quantity: 4, unit: "each" }], prosecco);
  setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, recipes_menus: "none" } });
  try {
    // The policy is set in this process, so ask the records, not the API that loads its own.
    expect(await vendorPrices(db, actor("sales_manager"), prosecco)).toMatchObject({ prices: [{ costCents: 2400 }], recipes: null });
  } finally {
    setPolicyMatrix(null);
  }
});

it("refuses a request it can't read, and an item there isn't", async () => {
  expect((await call("")).status).toBe(400);
  expect((await call("?item=prosecco")).status).toBe(400);
  expect((await call("?item=c0000000-0000-4000-8000-0000000000ff")).status).toBe(404);
  // A rental has no vendor prices.
  const [chair] = await insertItems(db, { kind: "rental", subtype: "furniture", name: "Folding chair", unit: "each" });
  expect((await call(`?item=${chair.id}`)).status).toBe(404);
});

it("is for people who read all of Analytics and may see inventory costs", async () => {
  const prosecco = await item("Prosecco");
  await entry(prosecco, "2026-03-01", 2400);
  const paths = ["/items", `?item=${prosecco}`];
  const refused = async (role: Role) => {
    for (const path of paths) expect((await call(path, role)).status, `${role} ${path}`).toBe(403);
    // The record layer refuses on its own too.
    await expect(vendorPriceItems(db, actor(role))).rejects.toMatchObject({ status: 403 });
    await expect(vendorPrices(db, actor(role), prosecco)).rejects.toMatchObject({ status: 403 });
  };
  for (const role of ["admin", "sales_manager"] as const)
    for (const path of paths) expect((await call(path, role)).status, `${role} ${path}`).toBe(200);
  // A salesperson reads Analytics for their own leads; the kitchen sees costs but no Analytics.
  for (const role of ["salesperson", "kitchen_lead", "part_time_staff"] as const) await refused(role);
  setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, costs: "none" } });
  try {
    await refused("sales_manager");
  } finally {
    setPolicyMatrix(null);
  }
});
