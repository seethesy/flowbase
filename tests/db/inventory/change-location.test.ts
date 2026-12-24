import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { HistoryEntry } from "../../../shared/audit";
import type { InventoryItem, ItemInput, LocationChangeResult, StockMovement } from "../../../shared/inventory";

// Change Location on several items at once.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c8800000-0000-4000-8000-000000000001",
  sales: "c8800000-0000-4000-8000-000000000002",
  cook: "c8800000-0000-4000-8000-000000000003",
};
const roles = { admin: "admin", sales: "salesperson", cook: "kitchen_staff" } as const;
const as = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role: roles[who] }) });
  return async <T>(method: string, path: string, body?: unknown, status = 200): Promise<T> => {
    const response = await app.request(path, {
      method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
    const json = await response.json();
    expect(response.status, JSON.stringify(json)).toBe(status);
    return json as T;
  };
};
const admin = as("admin");
const sales = as("sales");
const cook = as("cook");
const tables = sql`truncate table audit_log, jobs, consumable_allocations, event_requirements, stock_count_lines, stock_counts, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_rental_details, inventory_service_details, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;
const placeNames = ["Test dock", "Test loft", "Test cellar", "Test walk-in"] as const;
const place = {} as Record<"dock" | "loft" | "cellar" | "walkIn", string>;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  const rows = await db.insert(schema.inventoryLocations)
    .values(placeNames.map((name) => ({ name, kind: name === "Test walk-in" ? "storage" as const : "location" as const })))
    .returning({ id: schema.inventoryLocations.id });
  [place.dock, place.loft, place.cellar, place.walkIn] = rows.map((row) => row.id);
  await db.insert(schema.users).values((["admin", "sales", "cook"] as const).map((name) => ({
    id: people[name], email: `${name}@change-location.example`, name: `Test ${name}`,
    role: roles[name], status: "active" as const, mobile: "555-0100",
  }))).onConflictDoNothing({ target: schema.users.id });
});
beforeEach(async () => { await db.execute(tables); });
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.inventoryLocations).where(inArray(schema.inventoryLocations.name, [...placeNames]));
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

const create = (input: ItemInput) => admin<InventoryItem>("POST", "/api/inventory/items", input, 201);
const chair = (name = "Test chair") => create({ kind: "rental", subtype: "furniture", name });
const supply = (storageSectionId: string | null, name = "Test napkins") =>
  create({ kind: "consumable", subtype: "supply", name, consumable: { purchaseUnit: "each", storageSectionId } });
const receive = (item: InventoryItem, sectionId: string, quantity: number, color = "") =>
  admin("POST", `/api/inventory/items/${item.id}/movements`, { type: "receive", sectionId, quantity, color }, 201);
const get = (item: InventoryItem) => admin<InventoryItem>("GET", `/api/inventory/items/${item.id}`);
const stockOf = async (item: InventoryItem) => (await get(item)).stock.map(({ sectionId, quantity, color }) => ({ sectionId, quantity, ...(color && { color }) }));
const change = (items: InventoryItem[], sectionId: string) =>
  admin<LocationChangeResult>("POST", "/api/inventory/items/location", { itemIds: items.map((item) => item.id), sectionId });

it("moves everything an item has, from every place and color, and changes no quantity", async () => {
  const chairs = await chair();
  await receive(chairs, place.dock, 4);
  await receive(chairs, place.loft, 6);
  const sash = await create({ kind: "rental", subtype: "linen", name: "Test sash", rental: { colors: ["Gold", "Silver"] } });
  await receive(sash, place.dock, 3, "Gold");
  await receive(sash, place.dock, 2, "Silver");
  await receive(sash, place.cellar, 1, "Gold");

  const result = await change([chairs, sash], place.cellar);
  expect(new Set(result.changed)).toEqual(new Set([chairs.id, sash.id]));
  expect(result.skipped).toEqual([]);
  expect(await stockOf(chairs)).toEqual([{ sectionId: place.cellar, quantity: 10 }]);
  expect((await get(chairs)).totalQuantity).toBe(10);
  const sashes = await stockOf(sash);
  expect(sashes).toHaveLength(2);
  expect(sashes).toEqual(expect.arrayContaining([
    { sectionId: place.cellar, quantity: 4, color: "Gold" }, { sectionId: place.cellar, quantity: 2, color: "Silver" },
  ]));
  // Every place's stock is still the sum of its movements.
  const levels = await db.select().from(schema.inventoryStock);
  for (const level of levels) {
    const [{ total }] = await db.select({ total: sql<string>`coalesce(sum(${schema.stockMovements.quantity}), 0)` }).from(schema.stockMovements)
      .where(sql`${schema.stockMovements.itemId} = ${level.itemId} and ${schema.stockMovements.sectionId} = ${level.sectionId} and ${schema.stockMovements.color} = ${level.color}`);
    expect(level.quantity).toBe(Number(total));
  }
});

it("makes the location a consumable's own, with or without stock", async () => {
  const napkins = await supply(place.dock);
  await receive(napkins, place.dock, 5);
  const straws = await supply(null, "Test straws");
  const gin = await create({ kind: "consumable", subtype: "bar", category: "Liquor", name: "Test gin", consumable: { purchaseUnit: "each" } });
  const basil = await create({ kind: "consumable", subtype: "ingredient", name: "Test basil", unit: "oz", consumable: { purchaseUnit: "each" } });

  expect((await change([napkins, straws, gin], place.loft)).changed).toHaveLength(3);
  for (const item of [napkins, straws, gin])
    expect((await get(item)).consumable).toMatchObject({ storageSectionId: place.loft, storageSectionName: "Test loft" });
  expect(await stockOf(napkins)).toEqual([{ sectionId: place.loft, quantity: 5 }]);
  // Ingredients go to kitchen storage.
  expect((await change([basil], place.walkIn)).changed).toEqual([basil.id]);
  expect((await get(basil)).consumable?.storageSectionId).toBe(place.walkIn);
});

it("leaves an item that is already there alone, and doesn't count it", async () => {
  const chairs = await chair();
  await receive(chairs, place.loft, 6);
  const napkins = await supply(place.loft);
  await receive(napkins, place.loft, 5);
  const other = await chair("Test stool");
  await receive(other, place.dock, 2);
  const before = await get(napkins);
  const moves = await db.$count(schema.stockMovements);
  await db.execute(sql`truncate table audit_log`);

  expect(await change([chairs, napkins, other], place.loft)).toEqual({ changed: [other.id], skipped: [] });
  expect(await db.$count(schema.stockMovements)).toBe(moves + 2);
  expect((await get(napkins)).updatedAt).toBe(before.updatedAt);
  const audited = await db.selectDistinct({ id: schema.auditLog.entityId }).from(schema.auditLog).where(eq(schema.auditLog.entityType, "inventory_item"));
  expect(audited).toEqual([{ id: other.id }]);
});

it("records the move in each item's history with who made it", async () => {
  const chairs = await chair();
  await receive(chairs, place.dock, 4);
  await receive(chairs, place.loft, 6);
  await change([chairs], place.cellar);

  const movements = (await admin<StockMovement[]>("GET", `/api/inventory/items/${chairs.id}/movements`)).filter((move) => move.type === "transfer");
  expect(movements).toHaveLength(4);
  for (const move of movements) expect(move).toMatchObject({ createdBy: people.admin, createdByName: "Test admin", reason: "Location changed" });
  expect(movements.map((move) => [move.sectionName, move.quantity]).sort()).toEqual([
    ["Test cellar", 4], ["Test cellar", 6], ["Test dock", -4], ["Test loft", -6],
  ]);
  // A linked pair for each place it came from.
  expect(new Set(movements.map((move) => move.transferId)).size).toBe(2);
  const [entry] = await admin<HistoryEntry[]>("GET", `/api/inventory/items/${chairs.id}/history`);
  expect(entry).toMatchObject({ action: "update", actorName: "Test admin" });
  expect(entry.changes.location.after).toBe("Test cellar");
  expect(String(entry.changes.location.before).split(", ").sort()).toEqual(["Test dock", "Test loft"]);
});

it("refuses someone who can't edit inventory items, and changes nothing", async () => {
  const chairs = await chair();
  await receive(chairs, place.dock, 4);
  const refused = await sales<{ error: { code: string } }>("POST", "/api/inventory/items/location", { itemIds: [chairs.id], sectionId: place.loft }, 403);
  expect(refused.error.code).toBe("FORBIDDEN");
  // The kitchen changes its ingredients, and no other list's items.
  const basil = await create({ kind: "consumable", subtype: "ingredient", name: "Test basil", unit: "oz", consumable: { purchaseUnit: "each" } });
  await cook("POST", "/api/inventory/items/location", { itemIds: [basil.id, chairs.id], sectionId: place.walkIn }, 403);
  expect((await get(basil)).consumable?.storageSectionId).toBeNull();
  expect(await stockOf(chairs)).toEqual([{ sectionId: place.dock, quantity: 4 }]);
  await cook("POST", "/api/inventory/items/location", { itemIds: [basil.id], sectionId: place.walkIn });
  expect((await get(basil)).consumable?.storageSectionId).toBe(place.walkIn);
});

it("skips what has nothing to move, and changes nothing when the place doesn't fit the items", async () => {
  const chairs = await chair();
  await receive(chairs, place.dock, 4);
  const empty = await chair("Test stool");
  const service = await create({ kind: "service", name: "Test setup" });
  const archived = await supply(place.dock);
  await admin("POST", `/api/inventory/items/${archived.id}/archive`, {});
  const result = await change([chairs, empty, service, archived], place.loft);
  expect(result.changed).toEqual([chairs.id]);
  expect(new Map(result.skipped.map((item) => [item.name, item.reason]))).toEqual(new Map([
    ["Test stool", "has no stock to move"], ["Test setup", "has no stock to move"], ["Test napkins", "is archived"],
  ]));

  const wrong = await admin<{ error: { code: string } }>("POST", "/api/inventory/items/location", { itemIds: [chairs.id], sectionId: place.walkIn }, 409);
  expect(wrong.error.code).toBe("WRONG_SECTION_KIND");
  expect(await stockOf(chairs)).toEqual([{ sectionId: place.loft, quantity: 4 }]);
});
