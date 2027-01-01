import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { kitchenIngredients, listValues, recipeLines, recipes } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { InventoryItem, ItemInput } from "../../../shared/inventory";
import type { Recipe } from "../../../shared/recipes";
import { recipeImportFields } from "../../../shared/import-recipes";
import {
  applyTransforms,
  autoMap,
  headingIndex,
  mapRows,
  type ImportBatchResult,
  type ImportLog,
  type ImportModuleInfo,
  type ImportRow,
  type ImportRowPlan,
} from "../../../shared/imports";
import { parseCsv } from "../../../src/services/import-files";
import { recipeBookCsv } from "../../fixtures/recipe-book";

// The Recipes importer through the import framework, against the CI
// Postgres service, on a synthetic Menu tab (ADR-27): the dry run lists every
// dish and asks which catalog ingredient each unmatched line is,
// allergens map by the import's rules with unmapped ones reported, repeated
// names follow the repeated-name rule,
// and a re-run changes nothing.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const signedInAs = (actor: Actor) => {
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
    const json = await response.json();
    expect(response.status, JSON.stringify(json)).toBe(status);
    return json as T;
  };
};
// Who runs imports.
const engineer = signedInAs({ userId: "c0990000-0000-4000-8000-000000000001", role: "software_engineer" });
const admin = signedInAs({ userId: "c0990000-0000-4000-8000-000000000003", role: "admin" });
const chef = signedInAs({ userId: "c0990000-0000-4000-8000-000000000002", role: "kitchen_lead" });

// The rows as the Imports screen sends them: mapped, then the row rules.
const sheetRows = (): ImportRow[] => {
  const sheet = parseCsv(recipeBookCsv);
  return applyTransforms(mapRows(sheet, autoMap(sheet[headingIndex(sheet)], recipeImportFields)), [{ type: "recipe_rows" }]);
};
const dryRun = (rows: ImportRow[]) => engineer<ImportRowPlan[]>("POST", "/api/imports/dry-run", { module: "recipes", rows });
// The review's decisions: each choice's value, overridden by `decide`; a choice
// still open is answered "create new".
const decided = (rows: ImportRow[], plans: ImportRowPlan[], decide: Record<string, string | null> = {}) =>
  rows.map((row) => {
    const plan = plans.find((candidate) => candidate.rowNumber === row.rowNumber);
    const values = { ...row.values };
    for (const choice of plan?.choices ?? []) {
      const value = choice.key in decide ? decide[choice.key] : (choice.value ?? "new");
      if (value) values[`choice:${choice.key}`] = value;
    }
    return { ...row, values };
  });
async function runImport(rows: ImportRow[]) {
  const log = await engineer<ImportLog>("POST", "/api/imports", { module: "recipes", fileName: "Master_Recipe_book - Menu.csv", rowCount: rows.length }, 201);
  const results = (await engineer<ImportBatchResult>("POST", `/api/imports/${log.id}/rows`, { rows })).results;
  return { log: await engineer<ImportLog>("POST", `/api/imports/${log.id}/complete`), results };
}
const ingredient = (name: string): ItemInput => ({
  kind: "consumable", subtype: "ingredient", name, unit: "each", consumable: { purchaseUnit: "each" },
} as ItemInput);
const recipeNamed = async (name: string) => {
  const [row] = await db.select().from(recipes).where(eq(recipes.name, name));
  expect(row, name).toBeDefined();
  return engineer<Recipe>("GET", `/api/recipes/${row.id}`);
};

let catalog: Record<string, string>;
const picks = () => ({ "ingredient:basil": catalog["Basil Leaves"], "ingredient:mozzarella": catalog["Mozzarella Cheese"] });
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table kitchen_menu_lines, kitchen_menus, attachments, recipe_lines, recipes, stock_count_lines, stock_counts, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_rental_details, inventory_service_details, master_inventory_items, bar_inventory_items, kitchen_ingredients, import_keys, import_logs, ingest_receipts, jobs cascade`);
  await resetCategories();
  catalog = {};
  for (const name of ["Baguette", "Goat Cheese", "Tomato", "Basil Leaves", "Mozzarella Cheese", "Egg Yolk"])
    catalog[name] = (await engineer<InventoryItem>("POST", "/api/inventory/items", ingredient(name), 201)).id;
});
// The categories an import added are removed again: other files expect the
// seeded lists.
const resetCategories = () =>
  db.execute(sql`delete from list_values where list_key = 'recipe_category' and label not in ('Appetizers', 'Mains', 'Sides', 'Desserts', 'Drinks', 'Additional items')`);
afterEach(async () => {
  await resetCategories();
});
afterAll(async () => {
  await client.end();
});

describe("Recipes importer", () => {
  it("is listed for a Software Engineer, and not for an Admin or the kitchen", async () => {
    expect((await engineer<ImportModuleInfo[]>("GET", "/api/imports/modules")).map((module) => module.key)).toContain("recipes");
    for (const other of [admin, chef]) await other("GET", "/api/imports/modules", undefined, 403);
  });

  it("a dry run lists every dish with no errors, asks about unmatched lines and reports unmapped allergens, writing nothing", async () => {
    const plans = await dryRun(sheetRows());
    expect(plans.map((plan) => [plan.rowNumber, plan.action, plan.errors])).toEqual(
      [2, 3, 5, 6, 7, 8, 9, 10, 11].map((row) => [row, "create", []]),
    );
    const at = (row: number) => plans.find((plan) => plan.rowNumber === row)!;
    expect(at(2).summary).toBe("Sample Fig Crostini (Appetizers › Crostini) · 4 ingredient lines · allergens: Milk, Wheat, Eggs");
    expect(at(9).summary).toContain("Example Penne (Sides) (Sides › Pasta)");
    expect(at(11).notes).toContain("Allergens with no tag: Mustard.");
    expect(at(5).notes).toContain('Adds "Entrées" to the recipe categories.');
    expect(at(2).notes).toContain("Needs yield: the file has none.");
    // Baguette and goat cheese match by name; basil resembles Basil Leaves and
    // waits for the reviewer; fig jam resembles nothing and is created.
    const choices = new Map(plans.flatMap((plan) => plan.choices ?? []).map((choice) => [choice.key, choice]));
    expect(choices.has("ingredient:baguette")).toBe(false);
    expect(choices.get("ingredient:basil")).toMatchObject({ value: null, options: expect.arrayContaining([{ value: catalog["Basil Leaves"], label: "Use Basil Leaves" }]) });
    expect(choices.get("ingredient:fig jam")?.value).toBe("new");
    expect(choices.get("duplicate:sample baked ziti")?.value).toBe("merge");
    expect(choices.get("duplicate:example penne")?.value).toBe("separate");
    expect(await db.select().from(recipes)).toEqual([]);
  });

  it("imports the dishes with each line matched or created once, mapped allergens and repeated names", async () => {
    const rows = sheetRows();
    const plans = await dryRun(rows);
    const { log, results } = await runImport(decided(rows, plans, picks()));
    expect(results.map((result) => [result.rowNumber, result.outcome, result.error])).toEqual([
      [2, "created", null], [3, "created", null], [5, "created", null], [6, "created", null],
      // The merged Baked Ziti row writes the same dish: nothing to change.
      [7, "skipped", null],
      [8, "created", null], [9, "created", null], [10, "created", null], [11, "created", null],
    ]);
    expect(log).toMatchObject({ created: 8, skipped: 1, failed: 0 });

    const crostini = await recipeNamed("Sample Fig Crostini");
    expect(crostini).toMatchObject({ category: "Appetizers", yield: null, allergens: ["Milk", "Wheat", "Eggs"], description: "", subcategory: "Crostini", otherCategories: [], allergenNote: "" });
    expect(crostini.lines.map((line) => [line.ingredientName, line.quantity, line.prepNote])).toEqual([
      ["Baguette", null, ""], ["fig jam", null, ""], ["Goat Cheese", null, ""], ["aioli", null, "egg yolk, oil"],
    ]);
    expect((await recipeNamed("Invented Caprese Skewers")).lines.map((line) => line.itemId)).toEqual([
      catalog.Tomato, catalog["Mozzarella Cheese"], catalog["Basil Leaves"],
    ]);
    const chicken = await recipeNamed("Mock Herb Chicken");
    expect(chicken).toMatchObject({
      category: "Entrées", steps: ["Season the chicken", "Sear and roast"], finishingNote: "garnish with microgreens",
      allergens: ["Milk", "Fish"], description: "", subcategory: "Proteins", allergenNote: "Fish (Worcestershire)",
    });
    // Subcategory, every menu category and the allergen note in their own fields.
    expect(await recipeNamed("Sample Baked Ziti")).toMatchObject({
      category: "Entrées", subcategory: "Pasta", otherCategories: [{ category: "Sides", subcategory: "Pasta" }],
      allergenNote: "Gluten (if regular pasta)", description: "",
    });
    // A dish listed under several menu categories shows under each.
    const sides = await engineer<Recipe[]>("GET", "/api/recipes?category=Sides");
    expect(sides.map((recipe) => recipe.name)).toContain("Sample Baked Ziti");
    const pasta = await engineer<Recipe[]>("GET", "/api/recipes?subcategory=Pasta");
    expect(pasta.map((recipe) => recipe.name)).toContain("Sample Baked Ziti");
    expect((await recipeNamed("Example Penne (Sides)")).allergens).toEqual(["Tree nuts", "Milk"]);
    expect((await recipeNamed("Invented Garden Salad")).allergens).toEqual([]);
    // New ingredients are made once, used by every dish that has them.
    const made = await db.select({ name: kitchenIngredients.name }).from(kitchenIngredients).where(eq(kitchenIngredients.name, "ziti"));
    expect(made).toHaveLength(1);
    expect((await db.select().from(recipes)).length).toBe(8);
    expect((await db.select({ label: listValues.label }).from(listValues).where(eq(listValues.listKey, "recipe_category"))).map((value) => value.label))
      .toEqual(expect.arrayContaining(["Entrées", "Salads", "Desserts"]));
  });

  it("a line with no decision fails its row at import", async () => {
    const rows = sheetRows();
    const plans = await dryRun(rows);
    const { results } = await runImport(decided(rows, plans, { "ingredient:basil": null }).filter((row) => row.rowNumber === 3));
    expect(results).toEqual([expect.objectContaining({ rowNumber: 3, outcome: "failed", error: 'Choose a catalog ingredient or Create new for "basil".' })]);
    expect(await db.select().from(recipes)).toEqual([]);
  });

  it("re-running the file changes nothing, and keeps a yield added since", async () => {
    const rows = sheetRows();
    const first = decided(rows, await dryRun(rows), picks());
    await runImport(first);
    const salad = await recipeNamed("Invented Garden Salad");
    await engineer("PUT", `/api/recipes/${salad.id}`, {
      name: salad.name, category: salad.category, subcategory: salad.subcategory, otherCategories: salad.otherCategories,
      description: salad.description, steps: salad.steps, finishingNote: salad.finishingNote,
      allergens: salad.allergens, allergenNote: salad.allergenNote, dietaryTags: ["Vegan"], yield: { servings: 40, portionSize: "1 cup" },
      // The file has no BEO note; the import leaves it alone.
      beoNote: "Dress at the pass",
      lines: salad.lines.map((line) => ({ id: line.id, itemId: line.itemId, quantity: 2, unit: "cup", prepNote: line.prepNote })),
    });
    const before = { recipes: await db.select().from(recipes), lines: await db.select().from(recipeLines), ingredients: await db.select().from(kitchenIngredients) };
    const again = decided(rows, await dryRun(rows), picks());
    expect((await dryRun(again)).map((plan) => plan.action)).toEqual(Array(9).fill("skip"));
    const { log } = await runImport(again);
    expect(log).toMatchObject({ created: 0, updated: 0, skipped: 9, failed: 0 });
    expect({ recipes: await db.select().from(recipes), lines: await db.select().from(recipeLines), ingredients: await db.select().from(kitchenIngredients) }).toEqual(before);
    expect(await recipeNamed("Invented Garden Salad")).toMatchObject({ yield: { servings: 40, portionSize: "1 cup" }, dietaryTags: ["Vegan"], beoNote: "Dress at the pass" });
  });

  // A dish imported before the change has the stopgap lines in its
  // description; a re-run moves them once, keeps what else was typed, then
  // changes nothing.
  it("re-importing moves the stopgap description lines once, then changes nothing", async () => {
    const rows = sheetRows();
    await runImport(decided(rows, await dryRun(rows), picks()));
    const ziti = await recipeNamed("Sample Baked Ziti");
    await db.update(recipes).set({
      subcategory: "", otherCategories: [], allergenNote: "",
      description: "Bake until bubbling.\nSubcategory: Pasta\nAlso on the menu under: Sides › Pasta\nAllergen note: Gluten (if regular pasta)",
    }).where(eq(recipes.id, ziti.id));
    const plans = await dryRun(decided(rows, await dryRun(rows), picks()));
    expect(plans.some((plan) => plan.action === "update")).toBe(true);
    await runImport(decided(rows, await dryRun(rows), picks()));
    expect(await recipeNamed("Sample Baked Ziti")).toMatchObject({
      description: "Bake until bubbling.", subcategory: "Pasta",
      otherCategories: [{ category: "Sides", subcategory: "Pasta" }], allergenNote: "Gluten (if regular pasta)",
    });
    const again = decided(rows, await dryRun(rows), picks());
    expect((await dryRun(again)).map((plan) => plan.action)).toEqual(Array(9).fill("skip"));
  });
});
