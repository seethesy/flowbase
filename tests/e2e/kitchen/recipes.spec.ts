import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { consumableDetailsInputSchema } from "../../../shared/inventory";
import { tuscanIngredients } from "../../fixtures/tuscan-chicken";
import { browserDb, seedInventory } from "../database";
import { seedUsers } from "../../../worker/db/seed";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { recipeInputSchema } from "../../../shared/recipes";
import { consumable } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";

// The Tuscan Chicken ingredients in the catalog, with no unit costs yet.
const tuscanCatalogItems = () =>
  Object.values(tuscanIngredients).map((input) =>
    consumable(input.name, {
      unit: input.unit,
      category: input.category,
      details: {
        ...consumableDetailsInputSchema.parse(input.consumable),
        unitCostCents: null,
      },
    }),
  );

// FLOW-93/94/95/98: enter Tuscan Chicken with its allergens, see its cost, scale
// it, then edit it.
test("creates, costs, scales and edits a recipe", async ({ page, isMobile }) => {
  await seedInventory({ items: tuscanCatalogItems() });
  await page.goto("/");
  if (isMobile)
    await page.getByRole("button", { name: "Open navigation" }).click();
  // Kitchen opens its first tab, Overview (FLOW-246, FLOW-293); Recipes is next.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Kitchen overview", exact: true, level: 1 }),
  ).toBeVisible();
  await page.getByRole("navigation", { name: "Kitchen pages" }).getByRole("link", { name: "Recipes", exact: true }).click();

  await page.getByRole("button", { name: "New recipe", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name *", { exact: true }).fill("Tuscan Chicken");
  await dialog.getByLabel(/^Yield/).fill("100");
  const lines: [string, string, string][] = [
    ["Chicken Breast", "10", "50"],
    ["Heavy Cream", "1", "1.80"],
    ["Tomatoes", "5", "1.10"],
    ["Spinach", "3", "1.25"],
    ["Italian Seasoning", "", ""],
    ["Salt and Pepper", "", ""],
  ];
  for (const [index, [name, quantity, cost]] of lines.entries()) {
    await dialog.getByRole("button", { name: "Add ingredient" }).click();
    const line = dialog.getByRole("group", {
      name: `Ingredient line ${index + 1}`,
    });
    await choose(line
      .getByRole("combobox", { name: `Ingredient ${index + 1}`, exact: true }), { label: name });
    if (quantity) await line.getByLabel(/^Quantity/).fill(quantity);
    if (cost) await line.getByLabel(/^Entered cost/).fill(cost);
  }
  // The unit comes from each ingredient's recipe unit.
  await expect(
    dialog
      .getByRole("group", { name: "Ingredient line 2" })
      .getByRole("combobox", { name: "Unit", exact: true }),
  ).toHaveAttribute("data-value", "cup");
  await dialog
    .getByLabel(/^Steps/)
    .fill("1. Sear the chicken.\n2. Simmer the sauce.");
  await dialog.getByLabel(/^Finishing note/).fill("garnish with basil");
  // FLOW-95: allergens and dietary tags are set on the dish.
  await dialog
    .getByRole("group", { name: "Allergens" })
    .getByLabel("Milk", { exact: true })
    .check();
  await dialog.getByRole("button", { name: "Save recipe" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(
    page.getByRole("heading", { name: "Tuscan Chicken", level: 1 }),
  ).toBeVisible();
  // FLOW-94 AC1/AC2: $54.15, $0.54 a serving, two lines with no cost.
  await expect(page.getByRole("row", { name: /^Batch cost \$54\.15/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Per serving \$0\.54/ })).toBeVisible();
  await expect(page.getByText("2 lines have no cost and count as $0.")).toBeVisible();
  await expect(page.getByText("As needed")).toHaveCount(2);
  const tags = page.locator("section", {
    has: page.getByRole("heading", { name: "Allergens and dietary tags" }),
  });
  await expect(tags.getByText("Milk", { exact: true })).toBeVisible();
  const method = page.locator("section", {
    has: page.getByRole("heading", { name: "Method" }),
  });
  await expect(method.getByRole("listitem")).toHaveText([
    "Sear the chicken.",
    "Simmer the sauce.",
  ]);

  // FLOW-98 AC1.
  await page.getByLabel("Servings", { exact: true }).fill("120");
  await page.getByRole("button", { name: "Scale", exact: true }).click();
  const scaled = page.getByRole("table", { name: "Scaled ingredients" });
  await expect(
    scaled.getByRole("row", { name: "Chicken Breast 12 each 6 lb" }),
  ).toBeVisible();
  await expect(
    scaled.getByRole("row", { name: "Heavy Cream 1.2 cup 0.05 case" }),
  ).toBeVisible();

  // FLOW-607: each card has its own Edit, which turns only that card into an
  // inline form with Cancel and Save.
  const tagsBlock = page.locator('[data-block-id="tags"]');
  await tagsBlock.getByRole("button", { name: "Edit", exact: true }).click();
  const tagsForm = tagsBlock.locator('form[aria-label="Edit recipe"]');
  await tagsForm
    .getByRole("group", { name: "Allergens" })
    .getByLabel("Tree nuts", { exact: true })
    .check();
  const dietary = tagsForm.getByRole("group", { name: "Dietary tags" });
  await expect(dietary.getByText("No ingredient contains meat.")).toBeVisible();
  await dietary.getByLabel("Gluten-free", { exact: true }).check();
  await tagsForm.getByRole("button", { name: "Save", exact: true }).click();
  await expect(tagsForm).toHaveCount(0);
  await expect(tags).toContainText("Milk, Tree nuts");
  await expect(tags).toContainText("Gluten-free");

  // FLOW-93 AC2: a recipe saves without a yield.
  const dishBlock = page.locator('[data-block-id="dish"]');
  await dishBlock.getByRole("button", { name: "Edit", exact: true }).click();
  const dishForm = dishBlock.locator('form[aria-label="Edit recipe"]');
  await dishForm.getByLabel(/^Yield/).fill("");
  await dishForm.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dishForm).toHaveCount(0);
  await expect(tags).toContainText("Milk, Tree nuts");
  await expect(page.getByRole("row", { name: /^Per serving Needs a yield/ })).toBeVisible();

  // FLOW-98 AC2: no yield, no quantities.
  await page.getByLabel("Servings", { exact: true }).fill("120");
  await page.getByRole("button", { name: "Scale", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "no yield" })).toBeVisible();

  await page.getByRole("navigation", { name: "Kitchen pages" }).getByRole("link", { name: "Recipes" }).click();
  await expect(page.getByRole("button", { name: "Tuscan Chicken" })).toBeVisible();
  await expect(
    page.getByRole("row", { name: /Tuscan Chicken/ }),
  ).toContainText("No yield");
});

// FLOW-218 AC1/AC2: an allergen and a category Admin adds in Settings are offered on
// the recipe form and shown on the recipe, with no deploy.
test("an allergen and a category added in Settings are used on a recipe", async ({ page }) => {
  await page.goto("/#/settings?view=lists");
  for (const [list, value] of [
    ["Allergens", "Coconut"],
    ["Recipe categories", "Brunch"],
  ]) {
    await choose(page.getByLabel(/^List/), { label: list });
    await page.getByLabel(`Add to ${list}`).fill(value);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText(`${value} added.`, { exact: true })).toBeVisible();
  }

  await page.goto("/#/recipes");
  await page.getByRole("button", { name: "New recipe", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name *", { exact: true }).fill("Coconut Pancakes");
  await choose(dialog.getByLabel("Category", { exact: true }), { label: "Brunch" });
  await dialog
    .getByRole("group", { name: "Allergens" })
    .getByLabel("Coconut", { exact: true })
    .check();
  await dialog.getByRole("button", { name: "Save recipe" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(
    page.getByRole("heading", { name: "Coconut Pancakes", level: 1 }),
  ).toBeVisible();
  // The category shows in the header and in At a glance (FLOW-607).
  await expect(page.locator(".badge.neutral", { hasText: "Brunch" }).first()).toBeVisible();
  const tags = page.locator("section", {
    has: page.getByRole("heading", { name: "Allergens and dietary tags" }),
  });
  await expect(tags.getByText("Coconut", { exact: true })).toBeVisible();

  // The back arrow names the page the recipe was opened from (FLOW-397).
  await page.getByRole("link", { name: "← Recipes" }).click();
  await choose(page.getByLabel("Category", { exact: true }), ["Brunch"]);
  await expect(page.getByRole("button", { name: "Coconut Pancakes" })).toBeVisible();
});

test("an archived dietary tag stays marked on a recipe but leaves the new recipe picker", async ({ page }) => {
  await page.goto("/#/settings?view=lists");
  await choose(page.getByLabel(/^List/), { label: "Dietary tags" });
  await page.getByLabel("Add to Dietary tags").fill("Nut-free");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Nut-free added.", { exact: true })).toBeVisible();

  await page.goto("/#/recipes");
  await page.getByRole("button", { name: "New recipe", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name *", { exact: true }).fill("Nut-free Salad");
  await dialog.getByRole("group", { name: "Dietary tags" }).getByLabel("Nut-free").check();
  await dialog.getByRole("button", { name: "Save recipe" }).click();
  await expect(dialog).toHaveCount(0);
  const recipeUrl = page.url();

  await page.goto("/#/settings?view=lists");
  await choose(page.getByLabel(/^List/), { label: "Dietary tags" });
  await page.getByRole("list", { name: "Dietary tags" })
    .getByRole("listitem").filter({ hasText: "Nut-free" })
    .getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Nut-free archived.", { exact: true })).toBeVisible();

  await page.goto(recipeUrl);
  await expect(page.getByText("Nut-free (archived)", { exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Kitchen pages" }).getByRole("link", { name: "Recipes" }).click();
  await page.getByRole("button", { name: "New recipe", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("group", { name: "Dietary tags" })
    .getByLabel("Nut-free", { exact: true })).toHaveCount(0);
});

// FLOW-426: a dish's subcategory, the other menu categories it is listed under
// and its allergen note are fields of their own, shown on the list, the recipe
// page and the kitchen card.
test("shows a dish's subcategory, every menu category and its allergen note", async ({ page }) => {
  const rib = consumable("Synthetic short rib");
  await seedInventory({ items: [rib] });
  const admin = seedUsers[0];
  const dish = await browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({
    name: "Synthetic braised rib", category: "Mains", subcategory: "Braised",
    otherCategories: [{ category: "Sides", subcategory: "" }],
    lines: [{ itemId: rib.id, quantity: 6, unit: "lb", prepNote: "" }],
    allergens: ["Milk"], allergenNote: "Milk (in the jus)",
  })));
  await page.goto("/#/recipes");
  const row = page.getByRole("row", { name: /Synthetic braised rib/ });
  await expect(row).toContainText("Braised");
  // Listed under Sides as well as Mains.
  await choose(page.getByRole("combobox", { name: "Category" }).first(), ["Sides"]);
  await expect(row).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Subcategory" }), ["Braised"]);
  await expect(row).toBeVisible();

  await page.goto(`/#/recipes/${dish.id}`);
  await expect(page.getByText("Also listed under Sides")).toBeVisible();
  await expect(page.getByText("Milk (in the jus)")).toBeVisible();
  await expect(page.getByText(/^Subcategory:/)).toHaveCount(0);
});

// FLOW-730: a dish with no costed ingredient reads "Not costed" in the list and
// on its page, and Associated items' buttons stay inside their card at 1280px
// with the editor open.
test("a recipe with no ingredient costs reads Not costed; Associated items' buttons stay in the card (FLOW-730)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const basil = consumable("Synthetic basil", { unit: "oz", details: { unitCostCents: null } });
  await seedInventory({ items: [basil] });
  const admin = seedUsers[0];
  const dish = await browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({
    name: "Synthetic pesto", category: "Mains", description: "",
    lines: [{ itemId: basil.id, quantity: 4, unit: "oz", prepNote: "" }],
    steps: [], finishingNote: "", yield: { servings: 8, portionSize: "" }, allergens: [], dietaryTags: [],
  })));
  await page.goto("/#/recipes");
  const row = page.getByRole("row", { name: /Synthetic pesto/ });
  await expect(row).toContainText("Not costed");
  await expect(row).not.toContainText("$0.00");

  await page.goto(`/#/recipes/${dish.id}`);
  await expect(page.getByRole("row", { name: /^Batch cost Not costed/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Per serving Not costed/ })).toBeVisible();
  await expect(page.locator(".at-a-glance")).toContainText("Not costed");

  await startEditing(page);
  const card = page.locator('[data-block-id="associated-items"]');
  const save = card.getByRole("button", { name: "Save associated items" });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeVisible();
  const outer = (await card.locator("section").first().boundingBox())!;
  const inner = (await save.boundingBox())!;
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  await expectNoCrowding(card.locator(".associated-items-actions"));
});

// FLOW-841 AC1: the Dish card's BEO note, under Description, edited with the
// card and kept apart from the Finishing note; the card in Edit isn't crowded
// at 1280×800 with the editor open.
test("a recipe's BEO note saves on its Dish card, apart from the Finishing note (FLOW-841 AC1)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const lime = consumable("Synthetic lime");
  await seedInventory({ items: [lime] });
  const admin = seedUsers[0];
  const drink = await browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({
    name: "Synthetic mule", category: "Drinks", description: "Ginger and lime",
    lines: [{ itemId: lime.id, quantity: 1, unit: "each", prepNote: "" }], finishingNote: "Lime wheel",
  })));
  await page.goto(`/#/recipes/${drink.id}`);
  const dishBlock = page.locator('[data-block-id="dish"]');
  await dishBlock.getByRole("button", { name: "Edit", exact: true }).click();
  const dishForm = dishBlock.locator('form[aria-label="Edit recipe"]');
  const note = dishForm.getByRole("textbox", { name: "BEO note" });
  await expect(dishForm.getByText("Starts as this dish's note on every new BEO. For example how to make or plate it.")).toBeVisible();
  // Under Description.
  expect((await note.boundingBox())!.y).toBeGreaterThan((await dishForm.getByText("Description", { exact: true }).boundingBox())!.y);
  await startEditing(page);
  await expectNoCrowding(dishForm);
  await note.fill("Shake hard, double strain");
  await dishForm.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dishForm).toHaveCount(0);
  await expect(dishBlock).toContainText("BEO note");
  await expect(dishBlock).toContainText("Shake hard, double strain");
  const [stored] = await browserDb((db) => db.select({ beoNote: s.recipes.beoNote, finishingNote: s.recipes.finishingNote }).from(s.recipes).where(eq(s.recipes.id, drink.id)));
  expect(stored).toEqual({ beoNote: "Shake hard, double strain", finishingNote: "Lime wheel" });
});
