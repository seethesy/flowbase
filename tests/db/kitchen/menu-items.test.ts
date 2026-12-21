import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import type { InventoryItem, ItemInput } from "../../../shared/inventory";
import type { KitchenMenu } from "../../../shared/kitchen-menu";
import type { ClientRecipe, Recipe, RecipeCounts, RecipeInput } from "../../../shared/recipes";
import { tuscanChicken, tuscanIngredients, type TuscanIds } from "../../fixtures/tuscan-chicken";

// Menu items in the recipe book, through the real API and Postgres: the
// type, the stock link and its cost each, the type filter and counts, menus
// and the recipe books.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const signedInAs = (role: Role, employmentType: EmploymentType = "full_time") => {
  const actor: Actor = {
    userId: "c1380000-0000-4000-8000-000000000001",
    role: employmentType === "part_time" ? "part_time_staff" : role,
    employmentType,
  };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  return {
    call,
    send: async <T>(method: string, path: string, body?: unknown, status = 200) => {
      const response = await call(method, path, body);
      const json = await response.json();
      expect(response.status, JSON.stringify(json)).toBe(status);
      return json as T;
    },
  };
};
const admin = signedInAs("admin");
const partTimeStaff = signedInAs("staff", "part_time");

const createItem = (input: ItemInput) => admin.send<InventoryItem>("POST", "/api/inventory/items", input, 201);
const create = (input: RecipeInput) => admin.send<Recipe>("POST", "/api/recipes", input, 201);
const read = (id: string, as = admin) => as.send<Recipe>("GET", `/api/recipes/${id}`);
const versionOf = async (id: string) =>
  (await db.select({ updatedAt: schema.allInventoryItems.updatedAt }).from(schema.allInventoryItems)
    .where(eq(schema.allInventoryItems.id, id)))[0].updatedAt.toISOString();

const chips: ItemInput = {
  kind: "consumable",
  subtype: "supply",
  name: "Kettle chips",
  category: "Snacks",
  unit: "each",
  consumable: { purchaseUnit: "each", unitCostCents: 62 },
};
const shelfName = "synthetic snack shelf";
async function shelf() {
  const [found] = await db.select().from(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, shelfName));
  return found ?? (await db.insert(schema.inventoryLocations).values({ name: shelfName, kind: "location" }).returning())[0];
}
// The chips stock item, with 96 on hand.
async function chipsInStock() {
  const item = await createItem(chips);
  await db.insert(schema.inventoryStock).values({ itemId: item.id, sectionId: (await shelf()).id, quantity: 96 });
  return item;
}
const menuItem = (overrides: Partial<RecipeInput> = {}): RecipeInput =>
  ({ kind: "menu_item", name: "Kettle chips, 1.5 oz bag", category: "Additional items", ...overrides });

let ids: TuscanIds;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
const clearTables = sql`truncate table marketing_orders, deletions, attachments, kitchen_menu_lines, kitchen_menus, event_salespeople, events, clients, consumable_allocations, event_requirements, recipe_lines, recipes, stock_count_lines, stock_counts, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_rental_details, inventory_service_details, master_inventory_items, bar_inventory_items, kitchen_ingredients, jobs cascade`;
beforeEach(async () => {
  await db.execute(clearTables);
  await db.execute(sql`delete from audit_log where entity_type in ('recipe', 'inventory_item')`);
  const created: Record<string, string> = {};
  for (const [key, input] of Object.entries(tuscanIngredients)) created[key] = (await createItem(input)).id;
  ids = created as TuscanIds;
});
afterAll(async () => {
  await db.execute(clearTables);
  await db.delete(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, shelfName));
  await client.end();
});

describe("the recipe type", () => {
  it("reads every row made before the type existed as a Recipe, unchanged", async () => {
    // A row as the table held it before the migration: no type, link or cost each.
    const [legacy] = await client.unsafe<{ id: string }[]>(
      "insert into recipes (name, category, steps, allergens) values ('Legacy pilaf', 'Sides', '[\"Simmer\"]', '[\"Milk\"]') returning id",
    );
    expect(await read(legacy.id)).toMatchObject({
      kind: "recipe", name: "Legacy pilaf", category: "Sides", steps: ["Simmer"], allergens: ["Milk"],
      lines: [], yield: null, stock: null, costEachCents: null,
    });
    const recipe = await create(tuscanChicken(ids));
    expect(recipe).toMatchObject({ kind: "recipe", stock: null, costEachCents: null });
    expect(await read(recipe.id)).toEqual(recipe);
  });

  it("creates a menu item with a name and a category, and refuses ingredients, a yield or directions", async () => {
    const created = await create(menuItem());
    expect(created).toMatchObject({ kind: "menu_item", lines: [], yield: null, steps: [], stock: null, costEachCents: null });
    for (const extra of [
      { lines: [{ itemId: ids.chicken, quantity: 1, unit: "each" as const }] },
      { yield: { servings: 10, portionSize: "1 bag" } },
      { steps: ["Open the bag"] },
    ]) {
      const response = await admin.call("POST", "/api/recipes", menuItem({ name: "Refused", ...extra }));
      expect(response.status, JSON.stringify(extra)).toBe(400);
    }
    expect((await admin.call("PUT", `/api/recipes/${created.id}`, menuItem({ steps: ["Open the bag"] }))).status).toBe(400);
    // A saved row keeps its type.
    expect((await admin.call("PUT", `/api/recipes/${created.id}`, { ...menuItem(), kind: "recipe" })).status).toBe(400);
    // Only a menu item links to stock.
    const stock = await chipsInStock();
    expect((await admin.call("POST", "/api/recipes", tuscanChicken(ids, { name: "Linked recipe", stockItemId: stock.id }))).status).toBe(400);
  });
});

describe("the stock link", () => {
  it("returns the stock item's name, on-hand amount and unit cost, and follows its cost", async () => {
    const stock = await chipsInStock();
    const linked = await create(menuItem({ stockItemId: stock.id }));
    expect(linked.stock).toEqual({ itemId: stock.id, name: "Kettle chips", onHand: 96, unit: "each" });
    expect(linked.costEachCents).toBe(62);
    await admin.send("PUT", `/api/inventory/items/${stock.id}`, {
      updatedAt: await versionOf(stock.id), ...chips, consumable: { purchaseUnit: "each", unitCostCents: 75 },
    });
    expect((await read(linked.id)).costEachCents).toBe(75);
    // The cost each follows the full-time-only cost rule.
    const hidden = await read(linked.id, partTimeStaff);
    expect(hidden).toMatchObject({ costEachCents: null, costHidden: true, stock: { name: "Kettle chips", onHand: 96 } });
    // A save that leaves the link out keeps it.
    const kept = await admin.send<Recipe>("PUT", `/api/recipes/${linked.id}`, menuItem({ allergens: [] }));
    expect(kept.stock?.itemId).toBe(stock.id);
  });

  it("returns no cost for a menu item with no link and no typed cost, and the typed cost otherwise", async () => {
    const plain = await create(menuItem({ name: "Dinner rolls" }));
    expect(plain).toMatchObject({ stock: null, costEachCents: null });
    const typed = await admin.send<Recipe>("PUT", `/api/recipes/${plain.id}`, menuItem({ name: "Dinner rolls", costEachCents: 35 }));
    expect(typed.costEachCents).toBe(35);
    // Typed costs are full-time only, like entered line costs.
    expect((await partTimeStaff.call("PUT", `/api/recipes/${plain.id}`, menuItem({ name: "Dinner rolls", costEachCents: 1 }))).status).toBe(403);
    // A stock link must be a live consumable.
    const chair = await createItem({ kind: "rental", subtype: "furniture", name: "Chair" });
    expect((await admin.call("PUT", `/api/recipes/${plain.id}`, menuItem({ name: "Dinner rolls", stockItemId: chair.id }))).status).toBe(400);
  });

  it("leaves the menu item readable and unlinked, keeping the last cost, when the stock item is deleted", async () => {
    const stock = await chipsInStock();
    const linked = await create(menuItem({ stockItemId: stock.id }));
    const deleted = await admin.send<{ deleted: string[] }>("POST", "/api/deletions/inventory_item", { ids: [stock.id] });
    expect(deleted.deleted).toEqual([stock.id]);
    const after = await read(linked.id);
    expect(after).toMatchObject({ kind: "menu_item", name: linked.name, stock: null, costEachCents: 62 });
    const [unlinked] = await admin.send<HistoryEntry[]>("GET", `/api/recipes/${linked.id}/history`);
    expect(unlinked.changes.stockItemId).toEqual({ before: stock.id, after: null });
    // Part-time staff don't see the cost in history.
    const [seen] = await partTimeStaff.send<HistoryEntry[]>("GET", `/api/recipes/${linked.id}/history`);
    expect(seen.changes.costEachCents).toBeUndefined();
  });
});

describe("the list", () => {
  it("filters by type, counts each type and searches both", async () => {
    await create(tuscanChicken(ids));
    await create(tuscanChicken(ids, { name: "Chicken satay skewers", category: "Appetizers" }));
    await create(menuItem());
    await create(menuItem({ name: "Sparkling water, can", category: "Drinks" }));
    await create(menuItem({ name: "Chicken jerky", category: "Additional items" }));
    const only = await admin.send<Recipe[]>("GET", "/api/recipes?kind=menu_item");
    expect(only.map((row) => row.kind)).toEqual(["menu_item", "menu_item", "menu_item"]);
    const counts = await admin.send<RecipeCounts>("GET", "/api/recipes/counts");
    expect(counts).toEqual({ recipe: 2, menuItem: 3, total: 5 });
    expect(counts.recipe + counts.menuItem).toBe((await admin.send<Recipe[]>("GET", "/api/recipes")).length);
    const searched = await admin.send<Recipe[]>("GET", "/api/recipes?search=chicken");
    expect(searched.map((row) => [row.name, row.kind]).sort()).toEqual([
      ["Chicken jerky", "menu_item"], ["Chicken satay skewers", "recipe"], ["Tuscan Chicken", "recipe"],
    ]);
    expect(await admin.send<RecipeCounts>("GET", "/api/recipes/counts?search=chicken")).toEqual({ recipe: 2, menuItem: 1, total: 3 });
    expect((await admin.call("GET", "/api/recipes?kind=dish")).status).toBe(400);
  });
});

describe("menus and recipe books", () => {
  it("returns a recipe and a menu item on a menu with their types, and plans only the recipe's ingredients", async () => {
    const recipe = await create(tuscanChicken(ids, { name: "Herb roasted chicken", yield: { servings: 10, portionSize: "" },
      lines: [{ itemId: ids.chicken, quantity: 1, unit: "each" }] }));
    const stock = await chipsInStock();
    const snack = await create(menuItem({ stockItemId: stock.id, allergens: [], dietaryTags: ["Vegan"] }));
    const [owner] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
    const [event] = await db.insert(schema.events).values({ clientId: owner.id, title: "Synthetic picnic",
      startsAt: new Date("2027-05-15T16:00:00.000Z"), status: "preparation", guestCount: 20 }).returning();
    await admin.send("POST", `/api/events/${event.id}/kitchen-menu/lines`, { recipeId: recipe.id, plannedQuantity: 20 }, 201);
    const menu = await admin.send<KitchenMenu>("POST", `/api/events/${event.id}/kitchen-menu/lines`, { recipeId: snack.id, plannedQuantity: 20 }, 201);
    const lines = menu.courses.flatMap((course) => course.lines);
    expect(lines.map((line) => [line.name, line.kind]).sort()).toEqual([
      ["Herb roasted chicken", "recipe"], ["Kettle chips, 1.5 oz bag", "menu_item"],
    ]);
    expect(lines.find((line) => line.kind === "menu_item")?.dietaryTags).toEqual(["Vegan"]);
    const planned = await db.select({ itemId: schema.eventRequirements.itemId }).from(schema.eventRequirements)
      .where(and(eq(schema.eventRequirements.eventId, event.id), eq(schema.eventRequirements.source, "menu"), isNull(schema.eventRequirements.archivedAt)));
    expect(planned.map((row) => row.itemId)).toEqual([ids.chicken]);
  });

  it("keeps menu items out of the recipe books", async () => {
    const recipe = await create(tuscanChicken(ids));
    await create(menuItem());
    const book = await admin.send<ClientRecipe[]>("GET", "/api/recipes/client");
    expect(book.map((dish) => dish.id)).toEqual([recipe.id]);
  });
});
