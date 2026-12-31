import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { AssociatedItem } from "../../../shared/associated-items";
import type { FlowEvent } from "../../../shared/core-records";
import type { DrinkPackage } from "../../../shared/drinks";
import type { RegeneratePreview } from "../../../shared/planning";
import type { PullList } from "../../../shared/pull-list";
import { insertItems } from "../../fixtures/inventory-tables";

// Generating an event's pull lists brings the Drinks tab's items (Bar
// Pull List) and every associated item of the kitchen menu and the drinks
// (Rental Pull List), against Postgres. Synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = { admin: "c4930000-0000-4000-8000-000000000001" };
const directory: [keyof typeof people, Role, EmploymentType][] = [["admin", "admin", "full_time"]];
const app = createApp({ withDb, resolveActor: async () => ({ userId: people.admin, role: "admin", employmentType: "full_time" }) });
const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const response = await app.request(path, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  }, env);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
};
const sectionName = "synthetic bar shelf";
// The stock ledger goes with the stock cache; a ledger left behind
// stops `seedDatabase` from re-creating opening stock in a later file.
const tables = sql`truncate table marketing_orders, pull_list_pullers, pull_list_lines, pull_list_groups, pull_lists, kitchen_menu_lines, kitchen_menus, associated_items, event_card_choices, event_drinks, drink_packages, jobs, audit_log, consumable_allocations, event_requirements, event_bar_tiers, event_salespeople, events, clients, inventory_stock, stock_movements, inventory_consumable_details, inventory_rental_details, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;
const recipeIds: string[] = [];

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
let clientId = "";
beforeEach(async () => {
  await db.execute(tables);
  if (recipeIds.length) await db.delete(schema.recipes).where(inArray(schema.recipes.id, recipeIds.splice(0)));
  await db.insert(schema.users).values(directory.map(([name, role]) => ({
    id: people[name], email: `${name}@pulls.example`, name, role, status: "active" as const, mobile: "555-0100",
  }))).onConflictDoNothing({ target: schema.users.id });
  [{ id: clientId }] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
});
afterAll(async () => {
  await db.execute(tables);
  if (recipeIds.length) await db.delete(schema.recipes).where(inArray(schema.recipes.id, recipeIds));
  await db.delete(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

async function shelf() {
  const [found] = await db.select().from(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  return found ?? (await db.insert(schema.inventoryLocations).values({ name: sectionName, kind: "location" }).returning())[0];
}
async function barItem(name: string, onHand: number) {
  const [item] = await insertItems(db, { kind: "consumable", subtype: "bar", name, unit: "each" });
  await db.insert(schema.inventoryStock).values({ itemId: item.id, sectionId: (await shelf()).id, quantity: onHand });
  return item;
}
const master = async (item: string, subitem = "") =>
  (await insertItems(db, { kind: "rental", subtype: "equipment", name: subitem ? `${item} – ${subitem}` : item, item, subitem }))[0];
const associate = (sourceType: "recipe" | "bar", sourceId: string, items: Partial<AssociatedItem>[]) =>
  db.insert(schema.associatedItems).values({ sourceType, sourceId, items: items.map((row) => ({
    item: "", subitem: null, quantity: 1, basis: "event" as const, perGuests: null, countOnce: false, buffer: { mode: "none" as const }, ...row,
  })) }).onConflictDoUpdate({ target: [schema.associatedItems.sourceType, schema.associatedItems.sourceId], set: { items: items.map((row) => ({
    item: "", subitem: null, quantity: 1, basis: "event" as const, perGuests: null, countOnce: false, buffer: { mode: "none" as const }, ...row,
  })) } });

// An event with a kitchen menu (two dishes) and a Drinks tab: house red, and
// prosecco that runs out and takes the rest from its backup.
async function world() {
  const event = await send<FlowEvent>("POST", "/api/events", {
    title: "Synthetic gala", clientId, date: "2026-12-12", startTime: "17:00", endTime: "22:00", guestCount: 120,
  }, 201);
  const red = await barItem("Synthetic house red", 40);
  const prosecco = await barItem("Synthetic prosecco", 5);
  const cava = await barItem("Synthetic cava", 20);
  const pack = await send<DrinkPackage>("POST", "/api/drink-packages", { name: "Synthetic Open Bar", lines: [
    { itemId: red.id, amount: { type: "fixed", value: 18 } },
    { itemId: prosecco.id, backups: [cava.id], amount: { type: "fixed", value: 12 } },
  ] }, 201);
  await send("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: pack.id }], extras: [] });
  const stemless = await master("Wine Glass", "Stemless");
  await master("Wine Glass", "Coupe");
  const lamp = await master("Heat Lamp");
  const six = await master("Chafing Dish", "6 foot");
  await master("Chafing Dish", "4 foot");
  const dishes = await db.insert(schema.recipes).values([
    { name: "Synthetic coconut shrimp", category: "Appetizers" },
    { name: "Synthetic wings", category: "Appetizers" },
  ]).returning();
  recipeIds.push(...dishes.map((dish) => dish.id));
  const [menu] = await db.insert(schema.kitchenMenus).values({ eventId: event.id }).returning();
  await db.insert(schema.kitchenMenuLines).values(dishes.map((dish) => ({ menuId: menu.id, recipeId: dish.id, course: "Appetizers", plannedQuantity: 120 })));
  await associate("bar", red.id, [{ item: "Wine Glass", subitem: "Stemless", quantity: 5, basis: "source_unit", buffer: { mode: "custom", percent: 20 } }]);
  for (const dish of dishes) await associate("recipe", dish.id, [{ item: "Heat Lamp" }]);
  await associate("recipe", dishes[0].id, [{ item: "Heat Lamp" }, { item: "Chafing Dish", subitem: null }]);
  return { event, red, prosecco, cava, stemless, lamp, six, dishes };
}
const path = (eventId: string) => `/api/events/${eventId}/pull-list`;
const lines = (list: PullList) => list.lists.flatMap((each) => each.lines.map((line) => ({ ...line, list: each.list })));
const line = (list: PullList, name: string) => lines(list).find((each) => each.name === name)!;
const regenerate = (eventId: string, discardEdits = false) => send<PullList>("POST", `${path(eventId)}/regenerate`, { discardEdits });

describe("pull list generation with drinks and associated items", () => {
  it("puts the Drinks tab's items on the Bar Pull List with the card's quantities, backups included", async () => {
    const { event, red, prosecco, cava } = await world();
    const list = await regenerate(event.id);
    const bar = lines(list).filter((each) => each.list === "bar").map((each) => [each.itemId, each.name, each.quantity, each.notes]);
    expect(bar).toEqual(expect.arrayContaining([
      [red.id, "Synthetic house red", 18, "Synthetic Open Bar"],
      [prosecco.id, "Synthetic prosecco", 5, "Synthetic Open Bar"],
      [cava.id, "Synthetic cava", 7, "Backup 1 for Synthetic prosecco"],
    ]));
    expect(bar).toHaveLength(3);
    const [row] = await db.select().from(schema.pullListLines).where(eq(schema.pullListLines.barItemId, cava.id));
    expect(row).toMatchObject({ list: "bar", itemId: null, sourceKey: `drink:${cava.id}` });
  });

  it("works out associated items by formula and buffer, adds sources up, and Count once takes the largest", async () => {
    const { event, stemless, lamp, dishes } = await world();
    let list = await regenerate(event.id);
    expect(line(list, "Wine Glass – Stemless")).toMatchObject({ list: "rental", itemId: stemless.id, quantity: 108, notes: "From: Synthetic house red" });
    // Each dish brings one lamp.
    expect(line(list, "Heat Lamp")).toMatchObject({ list: "rental", itemId: lamp.id, quantity: 2, notes: "From: Synthetic coconut shrimp, Synthetic wings" });
    for (const dish of dishes) await associate("recipe", dish.id, [{ item: "Heat Lamp", countOnce: true }]);
    list = await regenerate(event.id);
    expect(line(list, "Heat Lamp").quantity).toBe(1);
  });

  it("asks for a Subitem on an Each event picks line, and keeps the pick through regenerations", async () => {
    const { event, six } = await world();
    let list = await regenerate(event.id);
    const dish = line(list, "Chafing Dish");
    expect(dish).toMatchObject({ itemId: null, quantity: 1 });
    expect(dish.subitemChoices?.map((choice) => choice.name)).toEqual(["Chafing Dish – 4 foot", "Chafing Dish – 6 foot"]);
    expect((await app.request(`${path(event.id)}/lines/${dish.id}/subitem`, { method: "PUT", body: JSON.stringify({ itemId: event.id }),
      headers: { "Content-Type": "application/json" } }, env)).status).toBe(400);
    list = await send<PullList>("PUT", `${path(event.id)}/lines/${dish.id}/subitem`, { itemId: six.id });
    expect(line(list, "Chafing Dish – 6 foot")).toMatchObject({ id: dish.id, itemId: six.id, edited: false });
    list = await regenerate(event.id, true);
    expect(line(list, "Chafing Dish – 6 foot")).toMatchObject({ id: dish.id, itemId: six.id });
    expect(lines(list).some((each) => each.name === "Chafing Dish")).toBe(false);
  });

  it("keeps a hand-edited associated line on Regenerate unless edits are discarded", async () => {
    const { event, dishes } = await world();
    let list = await regenerate(event.id);
    const lamp = line(list, "Heat Lamp");
    await send("PATCH", `${path(event.id)}/lines/${lamp.id}`, { quantity: 9 });
    for (const dish of dishes) await associate("recipe", dish.id, [{ item: "Heat Lamp", quantity: 3 }]);
    const preview = await send<RegeneratePreview>("POST", `${path(event.id)}/regenerate/preview`, { discardEdits: false });
    expect(preview.changes.find((change) => change.label === "Heat Lamp")).toMatchObject({ kind: "kept", reason: "edited" });
    list = await regenerate(event.id);
    expect(line(list, "Heat Lamp").quantity).toBe(9);
    list = await regenerate(event.id, true);
    expect(line(list, "Heat Lamp").quantity).toBe(6);
  });

  it("skips an archived associated Item and names it in the preview", async () => {
    const { event, lamp } = await world();
    await db.update(schema.masterInventoryItems).set({ archivedAt: new Date() }).where(eq(schema.masterInventoryItems.id, lamp.id));
    const preview = await send<RegeneratePreview>("POST", `${path(event.id)}/regenerate/preview`, { discardEdits: false });
    expect(preview.skipped).toEqual(["Heat Lamp"]);
    const list = await regenerate(event.id);
    expect(lines(list).some((each) => each.name === "Heat Lamp")).toBe(false);
  });
});
