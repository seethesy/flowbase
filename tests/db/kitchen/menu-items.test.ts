import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import { getReadiness } from "../../../worker/records/events/readiness";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import type { BeoView } from "../../../shared/beo";
import type { InventoryItem, ItemInput } from "../../../shared/inventory";
import type { KitchenMenu } from "../../../shared/kitchen-menu";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { piecesText } from "../../../shared/pieces";
import type { ClientRecipe, Recipe, RecipeCounts, RecipeInput, RecipeKind } from "../../../shared/recipes";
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

const actorFor = (role: Role, employmentType: EmploymentType = "full_time"): Actor => ({
  userId: "c1380000-0000-4000-8000-000000000001",
  role: employmentType === "part_time" ? "part_time_staff" : role,
  employmentType,
});
const adminActor = actorFor("admin");
const signedInAs = (role: Role, employmentType: EmploymentType = "full_time") => {
  const actor = actorFor(role, employmentType);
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
    // A save keeps the type; only a switch changes it.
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

describe("pieces per guest", () => {
  // An event with a recipe and a menu item on its menu, both in pieces or neither.
  const upcoming = { status: "preparation" as const, guestCount: 100 };
  async function eventWith(perGuest: number | null, stockItemId: string) {
    const skewers = await create(tuscanChicken(ids, { name: `Synthetic skewers ${perGuest}`, yield: { servings: 10, portionSize: "" },
      lines: [{ itemId: ids.chicken, quantity: 1, unit: "each", enteredCostCents: 500 }], piecesPerGuest: perGuest }));
    const snack = await create(menuItem({ name: `Synthetic chips ${perGuest}`, stockItemId, piecesPerGuest: perGuest }));
    const [owner] = await db.insert(schema.clients).values({ name: `Synthetic client ${perGuest}`, kind: "organization" }).returning();
    const [event] = await db.insert(schema.events).values({ ...upcoming, clientId: owner.id, title: "Synthetic picnic", startsAt: new Date("2027-05-15T16:00:00.000Z") }).returning();
    const lines = `/api/events/${event.id}/kitchen-menu/lines`;
    await admin.send("POST", lines, { recipeId: skewers.id }, 201);
    await admin.send("POST", lines, { recipeId: snack.id, plannedQuantity: 60 }, 201);
    return { event, skewers, snack, lines };
  }
  const menuLines = async (eventId: string) =>
    (await admin.send<KitchenMenu>("GET", `/api/events/${eventId}/kitchen-menu`)).courses.flatMap((course) => course.lines);
  const menuPieces = async (eventId: string, recipeId: string) => (await menuLines(eventId)).find((line) => line.recipeId === recipeId)?.pieces;

  it("show the same number on the event's menu, the Kitchen BEO and the BEO", async () => {
    const stock = await chipsInStock();
    const { event, skewers, snack } = await eventWith(2, stock.id);
    const beo = await admin.send<BeoView>("POST", `/api/events/${event.id}/beo`, {}, 201);
    const sheet = await admin.send<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`);
    const places = [await menuLines(event.id), sheet.dishes, beo.content.foodSetup.courses.flatMap((course) => course.lines)];
    for (const place of places) {
      const said = (id: string) => place.filter((line) => line.recipeId === id).map((line) => line.pieces && piecesText(line.pieces));
      expect(said(skewers.id)).toEqual(["200 pieces"]);
      // Planned for sixty of the hundred.
      expect(said(snack.id)).toEqual(["120 pieces"]);
    }
  });

  it("follow the guests until someone types a number, which stays until they go back", async () => {
    const stock = await chipsInStock();
    const { event, skewers, snack, lines } = await eventWith(2, stock.id);
    const guests = (guestCount: number | null) => db.update(schema.events).set({ guestCount }).where(eq(schema.events.id, event.id));
    const lineOf = async (id: string) => (await menuLines(event.id)).find((line) => line.recipeId === id)!;
    await guests(120);
    expect(await menuPieces(event.id, skewers.id)).toEqual({ perGuest: 2, recommended: 240, typed: null });
    expect(await menuPieces(event.id, snack.id)).toMatchObject({ recommended: 120 });
    const { id, plannedQuantity } = await lineOf(skewers.id);
    await admin.send("PATCH", `${lines}/${id}`, { pieces: 150 });
    await guests(130);
    expect(await lineOf(skewers.id)).toMatchObject({ plannedQuantity, pieces: { recommended: 260, typed: 150 } });
    await admin.send("PATCH", `${lines}/${id}`, { pieces: null });
    expect(await menuPieces(event.id, skewers.id)).toMatchObject({ recommended: 260, typed: null });
    await guests(null);
    expect(piecesText((await menuPieces(event.id, skewers.id))!)).toBe("2 per guest");
    expect((await admin.call("PATCH", `${lines}/${id}`, { pieces: 1.5 })).status).toBe(400);
  });

  it("change no ingredient need, cost or price", async () => {
    const stock = await chipsInStock();
    const plain = await eventWith(null, stock.id);
    const counted = await eventWith(2, stock.id);
    for (const line of await menuLines(counted.event.id)) await admin.send("PATCH", `${counted.lines}/${line.id}`, { pieces: 999 });
    const figures = async ({ event, skewers, snack }: typeof plain) => ({
      needs: await db.select({ itemId: schema.eventRequirements.itemId, quantity: schema.eventRequirements.quantity }).from(schema.eventRequirements)
        .where(and(eq(schema.eventRequirements.eventId, event.id), isNull(schema.eventRequirements.archivedAt))),
      costs: [(await read(skewers.id)).cost, (await read(snack.id)).costEachCents],
      price: (await admin.send<{ inputs: unknown }>("GET", `/api/analytics/pricing-simulator/baseline?event=${event.id}`)).inputs,
      servings: (await menuLines(event.id)).map((line) => line.plannedQuantity),
    });
    const before = await figures(plain);
    expect(before.needs).toEqual([{ itemId: ids.chicken, quantity: 10 }]);
    expect(await figures(counted)).toEqual(before);
    expect((await menuLines(plain.event.id)).map((line) => line.pieces)).toEqual([null, null]);
  });

  it("are refused at 0, below it and above 50, and stay when a save leaves them out", async () => {
    const saved = await create(menuItem({ piecesPerGuest: 1.5 }));
    for (const piecesPerGuest of [0, -1, 51]) {
      const response = await admin.call("PUT", `/api/recipes/${saved.id}`, menuItem({ piecesPerGuest }));
      expect(response.status).toBe(400);
      expect(JSON.stringify(await response.json())).toContain("Pieces Per Guest: enter a number above 0 and up to 50");
    }
    expect((await admin.send<Recipe>("PUT", `/api/recipes/${saved.id}`, menuItem())).piecesPerGuest).toBe(1.5);
    expect((await admin.send<Recipe>("PUT", `/api/recipes/${saved.id}`, menuItem({ piecesPerGuest: null }))).piecesPerGuest).toBeNull();
  });
});

describe("switching the type", () => {
  const switchTo = (recipe: Pick<Recipe, "id" | "updatedAt">, kind: RecipeKind, as = admin) =>
    as.call("POST", `/api/recipes/${recipe.id}/kind`, { kind, updatedAt: recipe.updatedAt });
  const switched = async (recipe: Pick<Recipe, "id" | "updatedAt">, kind: RecipeKind) =>
    admin.send<Recipe>("POST", `/api/recipes/${recipe.id}/kind`, { kind, updatedAt: recipe.updatedAt });
  // What both types hold, which a switch keeps.
  const kept = {
    name: "Synthetic herb rolls", category: "Sides", subcategory: "Bread", otherCategories: [{ category: "Mains", subcategory: "" }],
    description: "Served warm.", finishingNote: "Brush with butter", beoNote: "In baskets", piecesPerGuest: 2,
    allergens: ["Milk"], allergenNote: "In the butter", dietaryTags: ["Vegetarian"],
  };

  it("makes a recipe a menu item without its ingredients, directions and yield, and keeps the rest", async () => {
    const recipe = await create({ ...tuscanChicken(ids), ...kept });
    expect(recipe.lines.length && recipe.steps.length && recipe.yield).toBeTruthy();
    const item = await createItem(chips);
    await admin.send("PUT", `/api/recipes/${recipe.id}/associated-items`,
      [{ item: item.name, subitem: null, quantity: 1, basis: "event", perGuests: null, countOnce: false, buffer: { mode: "default" } }]);
    const after = await switched(recipe, "menu_item");
    expect(after).toMatchObject({ ...kept, id: recipe.id, kind: "menu_item", lines: [], steps: [], yield: null, stock: null, costEachCents: null, createdAt: recipe.createdAt });
    expect(await admin.send<unknown[]>("GET", `/api/recipes/${recipe.id}/associated-items`)).toHaveLength(1);
    // The history says what went, after everything from before.
    const history = await admin.send<HistoryEntry[]>("GET", `/api/recipes/${recipe.id}/history`);
    expect(history[0].changes).toMatchObject({
      kind: { before: "recipe", after: "menu_item" }, lines: { after: [] }, steps: { before: recipe.steps, after: [] }, yield: { before: recipe.yield, after: null },
    });
    expect((history[0].changes.lines.before as unknown[]).length).toBe(recipe.lines.length);
    expect(history.at(-1)?.action).toBe("create");
  });

  it("makes a menu item a recipe with nothing to cook yet, without its stock link or typed cost", async () => {
    const stock = await chipsInStock();
    const linked = await create(menuItem({ ...kept, stockItemId: stock.id }));
    expect(await switched(linked, "recipe")).toMatchObject({ ...kept, kind: "recipe", lines: [], steps: [], yield: null, stock: null, costEachCents: null });
    const typed = await create(menuItem({ name: "Dinner rolls", costEachCents: 35 }));
    const recipe = await switched(typed, "recipe");
    // The cost doesn't come back with the type.
    expect((await switched(recipe, "menu_item")).costEachCents).toBeNull();
  });

  it("recomputes what upcoming events need, keeps their menu line, and leaves past and finished events as they are", async () => {
    const recipe = await create(tuscanChicken(ids, { name: "Synthetic roast", yield: { servings: 10, portionSize: "" }, lines: [{ itemId: ids.chicken, quantity: 1, unit: "each" }] }));
    const [owner] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
    const eventAt = async (title: string, startsAt: string) => {
      const [event] = await db.insert(schema.events).values({ clientId: owner.id, title, startsAt: new Date(startsAt), status: "preparation", guestCount: 20 }).returning();
      await admin.send("POST", `/api/events/${event.id}/kitchen-menu/lines`, { recipeId: recipe.id, plannedQuantity: 20 }, 201);
      return event.id;
    };
    const upcoming = await eventAt("Synthetic picnic", "2099-05-15T16:00:00.000Z");
    const past = await eventAt("Synthetic lunch", "2020-05-15T16:00:00.000Z");
    const finished = await eventAt("Synthetic dinner", "2099-05-16T16:00:00.000Z");
    await db.update(schema.events).set({ status: "finished" }).where(eq(schema.events.id, finished));
    const needs = async (eventId: string) => (await db.select({ itemId: schema.eventRequirements.itemId, quantity: schema.eventRequirements.quantity })
      .from(schema.eventRequirements).where(and(eq(schema.eventRequirements.eventId, eventId), isNull(schema.eventRequirements.archivedAt))));
    const facts = async (eventId: string) => {
      const [line] = (await admin.send<KitchenMenu>("GET", `/api/events/${eventId}/kitchen-menu`)).courses.flatMap((course) => course.lines);
      const { inputs } = await admin.send<{ inputs: unknown }>("GET", `/api/analytics/pricing-simulator/baseline?event=${eventId}`);
      return { id: line.id, name: line.name, course: line.course, plannedQuantity: line.plannedQuantity, inputs };
    };
    const cooked = [{ itemId: ids.chicken, quantity: 2 }];
    for (const id of [upcoming, past, finished]) expect(await needs(id)).toEqual(cooked);
    const before = await facts(upcoming);
    const item = await switched(recipe, "menu_item");
    expect(await needs(upcoming)).toEqual([]);
    expect(await facts(upcoming)).toEqual(before);
    expect([await needs(past), await needs(finished)]).toEqual([cooked, cooked]);
    // Nobody is asked for a menu item's yield.
    // Asked on the day of the event, since questions start only some days before it.
    const questions = async () => (await getReadiness(db, adminActor, upcoming, new Date("2099-05-15T14:00:00.000Z"))).map((check) => check.question);
    expect(await questions()).not.toContain("What is the yield for Synthetic roast?");
    // Back to a recipe, the events wait for its ingredients and its yield.
    await switched(item, "recipe");
    expect(await needs(upcoming)).toEqual([]);
    expect(await questions()).toContain("What is the yield for Synthetic roast?");
  });

  it("is refused to people who can't edit recipes and for a version nobody was warned about", async () => {
    const recipe = await create(tuscanChicken(ids));
    expect((await switchTo(recipe, "menu_item", partTimeStaff)).status).toBe(403);
    const edited = await admin.send<Recipe>("PUT", `/api/recipes/${recipe.id}`, tuscanChicken(ids, { steps: ["Roast", "Rest"] }));
    const stale = await switchTo(recipe, "menu_item");
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: "STALE" } });
    expect(await read(recipe.id)).toEqual(edited);
  });

  it("never leaves a menu item with ingredients when two people switch and save at once", async () => {
    // Two connections, so the requests really meet in the database.
    const both = postgres(url, { max: 4 });
    try {
      const app = createApp({ withDb: (_env, run) => run(drizzle(both, { schema })), resolveActor: async () => ({ userId: "c1380000-0000-4000-8000-000000000002", role: "admin", employmentType: "full_time" }) });
      const send = (method: string, path: string, body: unknown) =>
        app.request(path, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, env);
      for (let turn = 0; turn < 5; turn += 1) {
        const recipe = await create(tuscanChicken(ids, { name: `Synthetic race ${turn}` }));
        const toMenuItem = { kind: "menu_item", updatedAt: recipe.updatedAt };
        const statuses = (await Promise.all([
          send("PUT", `/api/recipes/${recipe.id}`, tuscanChicken(ids, { name: recipe.name, steps: ["Roast"] })),
          send("POST", `/api/recipes/${recipe.id}/kind`, toMenuItem),
          send("POST", `/api/recipes/${recipe.id}/kind`, toMenuItem),
        ])).map((response) => response.status);
        expect(statuses.every((status) => [200, 400, 409].includes(status)), statuses.join(" ")).toBe(true);
        const after = await read(recipe.id);
        const live = await db.select({ id: schema.recipeLines.id }).from(schema.recipeLines)
          .where(and(eq(schema.recipeLines.recipeId, recipe.id), isNull(schema.recipeLines.archivedAt)));
        // Whoever came first, the row is wholly one type.
        expect({ lines: live.length, steps: after.steps, servings: after.yield?.servings ?? null }).toEqual(after.kind === "menu_item"
          ? { lines: 0, steps: [], servings: null }
          : { lines: recipe.lines.length, steps: ["Roast"], servings: 100 });
      }
    } finally {
      await both.end();
    }
  });
});
