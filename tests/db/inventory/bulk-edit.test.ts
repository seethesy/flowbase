import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { ApprovalRequest } from "../../../shared/approvals";
import type { HistoryEntry } from "../../../shared/audit";
import type { InventoryItem, ItemInput } from "../../../shared/inventory";
import type { BulkEditResult, BulkSet } from "../../../shared/inventory-bulk";

// Edit on several items at once, and its Undo.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c8900000-0000-4000-8000-000000000001",
  sales: "c8900000-0000-4000-8000-000000000002",
  cook: "c8900000-0000-4000-8000-000000000003",
  lead: "c8900000-0000-4000-8000-000000000004",
};
const roles = { admin: "admin", sales: "salesperson", cook: "kitchen_staff", lead: "kitchen_lead" } as const;
type Who = keyof typeof people;
const as = (who: Who) => {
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
const lead = as("lead");
const tables = sql`truncate table audit_log, jobs, approval_requests, consumable_allocations, event_requirements, stock_count_lines, stock_counts, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_rental_details, inventory_service_details, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;
const vendorNames = ["Test Supplier", "Test Grocer"] as const;
const vendor = {} as Record<"supplier" | "grocer", string>;
const categoryNames = ["Test Supplies", "Test Paper", "Test Seating", "Test Greens"] as const;
const category = {} as Record<"supplies" | "paper" | "seating" | "greens", string>;
const type = {} as Record<"cups" | "stools", string>;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.insert(schema.users).values((Object.keys(people) as Who[]).map((name) => ({
    id: people[name], email: `${name}@bulk-edit.example`, name: `Test ${name}`,
    role: roles[name], status: "active" as const, mobile: "555-0100",
  }))).onConflictDoNothing({ target: schema.users.id });
  [vendor.supplier, vendor.grocer] = (await db.insert(schema.vendors)
    .values(vendorNames.map((name) => ({ name, type: "food_distributor" as const }))).returning({ id: schema.vendors.id })).map((row) => row.id);
  [category.supplies, category.paper, category.seating, category.greens] = (await db.insert(schema.inventoryCategories).values([
    { kind: "supply", name: "Test Supplies" }, { kind: "supply", name: "Test Paper" },
    { kind: "rental", name: "Test Seating" }, { kind: "ingredient", name: "Test Greens" },
  ]).returning({ id: schema.inventoryCategories.id })).map((row) => row.id);
  [type.cups, type.stools] = (await db.insert(schema.inventoryTypes).values([
    { categoryId: category.paper, name: "Test Cups" }, { categoryId: category.seating, name: "Test Stools" },
  ]).returning({ id: schema.inventoryTypes.id })).map((row) => row.id);
});
beforeEach(async () => { await db.execute(tables); });
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.inventoryTypes).where(inArray(schema.inventoryTypes.id, Object.values(type)));
  await db.delete(schema.inventoryCategories).where(inArray(schema.inventoryCategories.name, [...categoryNames]));
  await db.delete(schema.vendors).where(inArray(schema.vendors.id, Object.values(vendor)));
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

const create = (input: ItemInput) => admin<InventoryItem>("POST", "/api/inventory/items", input, 201);
const chair = (name: string, more: Partial<ItemInput> = {}) => create({ kind: "rental", subtype: "furniture", name, ...more });
const supply = (name: string, details: Partial<NonNullable<ItemInput["consumable"]>> = {}, more: Partial<ItemInput> = {}) =>
  create({ kind: "consumable", subtype: "supply", name, ...more, consumable: { purchaseUnit: "each", ...details } });
const basil = () => create({ kind: "consumable", subtype: "ingredient", name: "Test basil", unit: "oz", consumable: { purchaseUnit: "each" } });
const many = async <T>(count: number, make: (n: number) => Promise<T>) => {
  const made: T[] = [];
  for (let n = 1; n <= count; n += 1) made.push(await make(n));
  return made;
};
const get = (item: { id: string }) => admin<InventoryItem>("GET", `/api/inventory/items/${item.id}`);
const all = (items: { id: string }[]) => Promise.all(items.map(get));
const body = (items: InventoryItem[], set: BulkSet) => ({ items: items.map(({ id, updatedAt }) => ({ id, updatedAt })), set });
const edit = (items: InventoryItem[], set: BulkSet, by = admin) => by<BulkEditResult>("POST", "/api/inventory/items/bulk", body(items, set));
type Refusal = { error: { code: string; message: string } };
const refuse = async (items: InventoryItem[], set: BulkSet, status: number, by = admin) =>
  (await by<Refusal>("POST", "/api/inventory/items/bulk", body(items, set), status)).error;
const undo = (result: BulkEditResult, by = admin, status = 200) =>
  by<Refusal & { restored: number }>("POST", "/api/inventory/items/bulk/undo", { items: result.changed, approvalId: result.approvalId }, status);
const history = (item: { id: string }) => admin<HistoryEntry[]>("GET", `/api/inventory/items/${item.id}/history`);

it("changes the Category of all 20 items and no other field, with an entry in each one's history", async () => {
  const items = await many(20, (n) => supply(`Test napkins ${n}`, { parLevel: n, preferredVendorId: vendor.supplier }, { code: `TN-${n}` }));
  const result = await edit(items, { categoryId: category.supplies });
  expect(result).toMatchObject({ approvalId: null, requested: 0 });
  expect(new Set(result.changed.map((item) => item.id))).toEqual(new Set(items.map((item) => item.id)));
  const versions = new Map(result.changed.map((item) => [item.id, item.updatedAt]));
  // The older category text follows the Category, as when one item is saved.
  expect(await all(items)).toEqual(items.map((item) => ({ ...item, categoryId: category.supplies, category: "Test Supplies", updatedAt: versions.get(item.id) })));
  for (const item of [items[0], items[19]]) {
    const [entry] = await history(item);
    expect(entry).toMatchObject({ action: "update", actorName: "Test admin" });
    expect(Object.keys(entry.changes).sort()).toEqual(["category", "categoryId"]);
    expect(entry.changes.categoryId).toEqual({ before: null, after: category.supplies });
  }
});

it("sets the par of the 12 items that have one and leaves the 8 rentals as they are", async () => {
  const supplies = await many(12, (n) => supply(`Test napkins ${n}`));
  const chairs = await many(8, (n) => chair(`Test chair ${n}`));
  const result = await edit([...supplies, ...chairs], { parLevel: 6 });
  expect(result.changed).toHaveLength(12);
  expect((await all(supplies)).map((item) => item.consumable?.parLevel)).toEqual(supplies.map(() => 6));
  expect(await all(chairs)).toEqual(chairs);
});

it("replaces a directory vendor, with another of the directory or a typed name, on the item and in the table", async () => {
  const linked = await supply("Test napkins", { preferredVendorId: vendor.supplier });
  const typed = await supply("Test foil", { preferredVendor: "Test Corner Shop" });
  const inTable = async () => new Map((await admin<InventoryItem[]>("GET", "/api/inventory/items?list=master"))
    .map((item) => [item.name, item.consumable?.preferredVendor]));

  await edit([linked, typed], { vendor: { id: vendor.grocer } });
  for (const item of await all([linked, typed])) expect(item.consumable).toMatchObject({ preferredVendor: "Test Grocer", preferredVendorId: vendor.grocer });
  expect(await inTable()).toEqual(new Map([["Test napkins", "Test Grocer"], ["Test foil", "Test Grocer"]]));

  await edit(await all([linked, typed]), { vendor: { name: "Test Farm Stand" } });
  for (const item of await all([linked, typed])) expect(item.consumable).toMatchObject({ preferredVendor: "Test Farm Stand", preferredVendorId: null });
  expect(await inTable()).toEqual(new Map([["Test napkins", "Test Farm Stand"], ["Test foil", "Test Farm Stand"]]));

  // A typed name the directory knows links to it, and no vendor clears both.
  await edit(await all([linked]), { vendor: { name: "test supplier" } });
  expect((await get(linked)).consumable).toMatchObject({ preferredVendor: "Test Supplier", preferredVendorId: vendor.supplier });
  await edit(await all([linked]), { vendor: null });
  expect((await get(linked)).consumable).toMatchObject({ preferredVendor: "", preferredVendorId: null });
});

it("replaces a directory vendor typed over in the table", async () => {
  const linked = await supply("Test napkins", { preferredVendorId: vendor.supplier });
  await admin("PATCH", `/api/inventory/items/${linked.id}/inline`, { field: "consumable.preferredVendor", value: "Test Farm Stand", updatedAt: linked.updatedAt });
  expect((await get(linked)).consumable).toMatchObject({ preferredVendor: "Test Farm Stand", preferredVendorId: null });
});

it("changes nothing when one item is refused, and names it", async () => {
  const [napkins, foil] = [await supply("Test napkins"), await supply("Test foil")];
  const archived = await supply("Test straws");
  await admin("POST", `/api/inventory/items/${archived.id}/archive`, {});
  expect(await refuse([napkins, foil, await get(archived)], { parLevel: 5 }, 409)).toMatchObject({ code: "ARCHIVED", message: expect.stringContaining("Test straws is archived.") });

  await admin("PATCH", `/api/inventory/items/${foil.id}/inline`, { field: "group", value: "Kitchen", updatedAt: foil.updatedAt });
  expect(await refuse([napkins, foil], { parLevel: 5 }, 409)).toMatchObject({ code: "STALE", message: expect.stringContaining("Test foil changed") });

  // A type needs its own category on every item it reaches.
  const cups = await supply("Test cups", {}, { categoryId: category.paper });
  expect(await refuse([cups, napkins], { typeId: type.cups }, 409)).toMatchObject({ code: "CATEGORY_NEEDED", message: expect.stringContaining("Test napkins") });
  expect((await get(napkins)).consumable?.parLevel).toBeNull();
  expect(await all([napkins, cups])).toEqual([napkins, cups]);
  await edit([cups, napkins], { categoryId: category.paper, typeId: type.cups });
  for (const item of await all([napkins, cups])) expect(item).toMatchObject({ categoryId: category.paper, typeId: type.cups });
  // Another category clears the type, which belongs to the first.
  await edit(await all([napkins]), { categoryId: category.supplies });
  expect(await get(napkins)).toMatchObject({ categoryId: category.supplies, typeId: null });
});

it("puts back each item's own values on Undo", async () => {
  const items = [
    await supply("Test napkins", { parLevel: 4, preferredVendorId: vendor.supplier }, { categoryId: category.paper, typeId: type.cups }),
    await supply("Test foil", { parLevel: 9, preferredVendor: "Test Corner Shop" }, { category: "Sheet Goods" }),
    await supply("Test straws"),
  ];
  const result = await edit(items, { categoryId: category.supplies, vendor: { id: vendor.grocer }, parLevel: 2 });
  expect(await undo(result)).toEqual({ restored: 3 });
  const restored = await all(items);
  expect(restored).toEqual(items.map((item, index) => ({ ...item, updatedAt: restored[index].updatedAt })));
  const [entry] = await history(items[0]);
  expect(entry.changes.categoryId).toEqual({ before: category.supplies, after: category.paper });
});

it("undoes nothing once one of the items has changed again", async () => {
  const items = [await supply("Test napkins", { parLevel: 4 }), await supply("Test foil", { parLevel: 9 })];
  const result = await edit(items, { parLevel: 2 });
  const foil = await get(items[1]);
  await admin("PATCH", `/api/inventory/items/${foil.id}/inline`, { field: "consumable.parLevel", value: "7", updatedAt: foil.updatedAt });
  expect((await undo(result, admin, 409)).error).toMatchObject({ code: "STALE", message: expect.stringContaining("Test foil changed since, so nothing was undone.") });
  expect((await all(items)).map((item) => item.consumable?.parLevel)).toEqual([2, 7]);
});

it("refuses items the person can't edit, by the list and kind of each", async () => {
  const [napkins, chairs, herb] = [await supply("Test napkins"), await chair("Test chair"), await basil()];
  expect(await refuse([napkins], { parLevel: 5 }, 403, sales)).toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("Test napkins") });
  // The kitchen edits its ingredients, and no supplies.
  expect(await refuse([herb, napkins], { parLevel: 5 }, 403, cook)).toMatchObject({ message: expect.stringContaining("Test napkins") });
  expect((await get(herb)).consumable?.parLevel).toBeNull();
  await edit([herb], { categoryId: category.greens, parLevel: 5 }, cook);
  expect(await get(herb)).toMatchObject({ categoryId: category.greens, consumable: { parLevel: 5 } });
  // Nor can they put back what they couldn't change.
  const result = await edit([napkins, chairs], { categoryId: category.supplies });
  await undo(result, cook, 403);
  expect((await get(napkins)).categoryId).toBe(category.supplies);
});

it("sends one request for the rentals of someone who needs approval, and applies it when approved", async () => {
  const chairs = await many(3, (n) => chair(`Test chair ${n}`));
  const napkins = await supply("Test napkins");
  const result = await edit([...chairs, napkins], { categoryId: null, parLevel: 5 }, lead);
  // Nothing to ask for: the chairs had no category, and a par isn't theirs.
  expect(result).toMatchObject({ approvalId: null, requested: 0 });

  const asked = await edit(chairs, { categoryId: category.seating, typeId: type.stools }, lead);
  expect(asked).toMatchObject({ changed: [], requested: 3 });
  const requests = await db.select().from(schema.approvalRequests);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ id: asked.approvalId, status: "pending", requesterId: people.lead,
    summary: "Change Category on 3 items to Test Seating and Type to Test Stools" });
  expect(await all(chairs)).toEqual(chairs);

  await admin<ApprovalRequest>("POST", `/api/approvals/${asked.approvalId}/approve`, {});
  for (const item of await all(chairs)) expect(item).toMatchObject({ categoryId: category.seating, typeId: type.stools, category: "Test Seating" });
  // Decided, the request can't be taken back.
  expect((await undo(asked, lead, 409)).error.code).toBe("APPROVAL_CLOSED");
});

it("takes the pending request back on Undo", async () => {
  const chairs = await many(2, (n) => chair(`Test chair ${n}`));
  const asked = await edit(chairs, { categoryId: category.seating }, sales);
  expect(asked.requested).toBe(2);
  expect(await undo(asked, sales)).toEqual({ restored: 0 });
  const [request] = await db.select().from(schema.approvalRequests).where(eq(schema.approvalRequests.id, asked.approvalId!));
  expect(request.status).toBe("withdrawn");
  expect(await all(chairs)).toEqual(chairs);
});

it("takes 200 items at once and refuses 201", async () => {
  const items = await many(1, () => supply("Test napkins"));
  const padded = (count: number) => ({
    items: Array.from({ length: count }, (_, n) => ({ id: `c8910000-0000-4000-8000-${String(n).padStart(12, "0")}`, updatedAt: items[0].updatedAt })),
    set: { parLevel: 1 },
  });
  const refused = await admin<Refusal>("POST", "/api/inventory/items/bulk", padded(201), 400);
  expect(refused.error.message).toContain("Change at most 200 items at a time.");
  // 200 get as far as looking for the items, which these aren't.
  await admin("POST", "/api/inventory/items/bulk", padded(200), 404);
});
