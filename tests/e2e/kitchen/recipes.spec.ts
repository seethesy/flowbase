import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { chooseList } from "../lists";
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
import { block, cancelRecord, editRecord, expectNoCardEdit, saveRecord } from "../record-page";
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

// Enter Tuscan Chicken with its allergens, see its cost, scale
// it, then edit it.
test("creates, costs, scales and edits a recipe", async ({ page, isMobile }) => {
  await seedInventory({ items: tuscanCatalogItems() });
  await page.goto("/");
  if (isMobile)
    await page.getByRole("button", { name: "Open Navigation" }).click();
  // Kitchen opens its first tab, Overview; Recipes is next.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Kitchen Overview", exact: true, level: 1 }),
  ).toBeVisible();
  await page.getByRole("navigation", { name: "Kitchen Pages" }).getByRole("link", { name: "Recipes", exact: true }).click();

  // New is a menu: Recipe or Menu item.
  await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Tuscan Chicken");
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
    await dialog.getByRole("button", { name: "Add Ingredient" }).click();
    const line = dialog.getByRole("group", {
      name: `Ingredient Line ${index + 1}`,
    });
    await choose(line
      .getByRole("combobox", { name: `Ingredient ${index + 1}`, exact: true }), { label: name });
    if (quantity) await line.getByLabel(/^Quantity/).fill(quantity);
    if (cost) await line.getByLabel(/^Entered Cost/).fill(cost);
  }
  // The unit comes from each ingredient's recipe unit.
  await expect(
    dialog
      .getByRole("group", { name: "Ingredient Line 2" })
      .getByRole("combobox", { name: "Unit", exact: true }),
  ).toHaveAttribute("data-value", "cup");
  await dialog
    .getByLabel(/^Steps/)
    .fill("1. Sear the chicken.\n2. Simmer the sauce.");
  await dialog.getByLabel(/^Finishing Note/).fill("garnish with basil");
  // Allergens and dietary tags are set on the dish.
  await dialog
    .getByRole("group", { name: "Allergens" })
    .getByLabel("Milk", { exact: true })
    .check();
  await dialog.getByRole("button", { name: "Create Recipe" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(
    page.getByRole("heading", { name: "Tuscan Chicken", level: 1 }),
  ).toBeVisible();
  // $54.15, $0.54 a serving, two lines with no cost.
  await expect(page.getByRole("row", { name: /^Batch Cost \$54\.15/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Per Serving \$0\.54/ })).toBeVisible();
  await expect(page.getByText("2 lines have no cost and count as $0.")).toBeVisible();
  await expect(page.getByText("As needed")).toHaveCount(2);
  const tags = page.locator("section", {
    has: page.getByRole("heading", { name: "Allergens and Dietary Tags" }),
  });
  await expect(tags.getByText("Milk", { exact: true })).toBeVisible();
  const method = page.locator("section", {
    has: page.getByRole("heading", { name: "Directions" }),
  });
  await expect(method.getByRole("listitem")).toHaveText([
    "Sear the chicken.",
    "Simmer the sauce.",
  ]);

  await page.getByLabel("Servings", { exact: true }).fill("120");
  await page.getByRole("button", { name: "Scale", exact: true }).click();
  // The card's column is narrow, so each ingredient is a line that names its number.
  const scaled = page.getByRole("table", { name: "Scaled Ingredients" });
  await expect(
    scaled.getByRole("row", { name: "Chicken Breast 12 each Purchase Units 6 lb" }),
  ).toBeVisible();
  await expect(
    scaled.getByRole("row", { name: "Heavy Cream 1.2 cup Purchase Units 0.05 case" }),
  ).toBeVisible();

  // The header's one Edit turns every card into inputs at once, with
  // Cancel and Save changes in its place; no card has its own Edit.
  await expectNoCardEdit(page, ["dish", "tags", "ingredients", "method", "notes", "associated-items"]);
  await editRecord(page, "recipes.detail");
  const tagsBlock = block(page, "tags");
  await tagsBlock
    .getByRole("group", { name: "Allergens" })
    .getByLabel("Tree nuts", { exact: true })
    .check();
  const dietary = tagsBlock.getByRole("group", { name: "Dietary Tags" });
  await expect(dietary.getByText("No ingredient contains meat.")).toBeVisible();
  await dietary.getByLabel("Gluten-free", { exact: true }).check();
  await saveRecord(page, "recipes.detail");
  await expect(tags).toContainText("Milk, Tree nuts");
  await expect(tags).toContainText("Gluten-free");

  // A recipe saves without a yield.
  await editRecord(page, "recipes.detail");
  await block(page, "dish").getByLabel(/^Yield/).fill("");
  await saveRecord(page, "recipes.detail");
  await expect(tags).toContainText("Milk, Tree nuts");
  await expect(page.getByRole("row", { name: /^Per Serving Needs a yield/ })).toBeVisible();

  // No yield, no quantities.
  await page.getByLabel("Servings", { exact: true }).fill("120");
  await page.getByRole("button", { name: "Scale", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "no yield" })).toBeVisible();

  await page.getByRole("navigation", { name: "Kitchen Pages" }).getByRole("link", { name: "Recipes" }).click();
  await expect(page.getByRole("button", { name: "Tuscan Chicken" })).toBeVisible();
  await expect(
    page.getByRole("row", { name: /Tuscan Chicken/ }),
  ).toContainText("No Yield");
});

// An allergen and a category Admin adds in Settings are offered on
// the recipe form and shown on the recipe, with no deploy.
test("an allergen and a category added in Settings are used on a recipe", async ({ page }) => {
  await page.goto("/#/company-settings/lists");
  for (const [list, value] of [
    ["Allergens", "Coconut"],
    ["Recipe Categories", "Brunch"],
  ]) {
    await chooseList(page, list);
    await page.getByLabel(`Add to ${list}`).fill(value);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText(`${value} added.`, { exact: true })).toBeVisible();
  }

  await page.goto("/#/recipes");
  // New is a menu: Recipe or Menu item.
  await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Coconut Pancakes");
  await choose(dialog.getByLabel("Category", { exact: true }), { label: "Brunch" });
  await dialog
    .getByRole("group", { name: "Allergens" })
    .getByLabel("Coconut", { exact: true })
    .check();
  await dialog.getByRole("button", { name: "Create Recipe" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(
    page.getByRole("heading", { name: "Coconut Pancakes", level: 1 }),
  ).toBeVisible();
  // The category shows in the header and in At a glance.
  await expect(page.locator(".badge.neutral", { hasText: "Brunch" }).first()).toBeVisible();
  const tags = page.locator("section", {
    has: page.getByRole("heading", { name: "Allergens and Dietary Tags" }),
  });
  await expect(tags.getByText("Coconut", { exact: true })).toBeVisible();

  // The back arrow names the page the recipe was opened from.
  await page.getByRole("link", { name: "← Recipes" }).click();
  await choose(page.getByLabel("Category", { exact: true }), ["Brunch"]);
  await expect(page.getByRole("button", { name: "Coconut Pancakes" })).toBeVisible();
});

test("an archived dietary tag stays marked on a recipe but leaves the new recipe picker", async ({ page }) => {
  await page.goto("/#/company-settings/lists");
  await chooseList(page, "Dietary Tags");
  await page.getByLabel("Add to Dietary Tags").fill("Nut-free");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Nut-free added.", { exact: true })).toBeVisible();

  await page.goto("/#/recipes");
  // New is a menu: Recipe or Menu item.
  await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Nut-free Salad");
  await dialog.getByRole("group", { name: "Dietary Tags" }).getByLabel("Nut-free").check();
  await dialog.getByRole("button", { name: "Create Recipe" }).click();
  await expect(dialog).toHaveCount(0);
  const recipeUrl = page.url();

  await page.goto("/#/company-settings/lists");
  await chooseList(page, "Dietary Tags");
  await page.getByRole("list", { name: "Dietary Tags" })
    .getByRole("listitem").filter({ hasText: "Nut-free" })
    .getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Nut-free archived.", { exact: true })).toBeVisible();

  await page.goto(recipeUrl);
  await expect(page.getByText("Nut-free (archived)", { exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Kitchen Pages" }).getByRole("link", { name: "Recipes" }).click();
  // New is a menu: Recipe or Menu item.
  await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" });
  await expect(page.getByRole("dialog").getByRole("group", { name: "Dietary Tags" })
    .getByLabel("Nut-free", { exact: true })).toHaveCount(0);
});

// A dish's subcategory, the other menu categories it is listed under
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

// A dish with no costed ingredient reads "Not costed" in the list and
// on its page, and Associated items' buttons stay inside their card at 1280px,
// in the page's Edit (no Save associated items, only Add associated
// item) and with the editor open.
test("a recipe with no ingredient costs reads Not costed; Associated items' buttons stay in the card", async ({ page, isMobile }) => {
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
  await expect(page.getByRole("row", { name: /^Batch Cost Not costed/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Per Serving Not costed/ })).toBeVisible();
  await expect(page.locator(".at-a-glance")).toContainText("Not costed");

  const card = block(page, "associated-items");
  await editRecord(page, "recipes.detail");
  await expect(card.getByRole("button", { name: "Save associated items" })).toHaveCount(0);
  const add = card.getByRole("button", { name: "Add Associated Item", exact: true });
  await add.scrollIntoViewIfNeeded();
  await expect(add).toBeVisible();
  const outer = (await card.locator("section").first().boundingBox())!;
  const inner = (await add.boundingBox())!;
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  await expectNoCrowding(card.locator(".associated-items-actions"));
  await cancelRecord(page, "recipes.detail");
  await startEditing(page);
  await expectNoCrowding(card);
});

// The Notes card's BEO note, edited in the page's Edit and kept apart from
// the Finishing note, each labelled; the card isn't crowded at 1280×800, in
// Edit and with the editor open.
test("a recipe's BEO note saves in its Notes card, apart from the Finishing note", async ({ page, isMobile }) => {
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
  const notesBlock = block(page, "notes");
  await expect(notesBlock.getByRole("listitem")).toHaveText(["Finishing Note: Lime wheel"]);
  await editRecord(page, "recipes.detail");
  const note = notesBlock.getByRole("textbox", { name: "BEO Note" });
  await expect(notesBlock.getByText("Starts as this dish's note on every new BEO. For example how to make or plate it.")).toBeVisible();
  // After the Finishing note.
  expect((await note.boundingBox())!.y).toBeGreaterThan((await notesBlock.getByRole("textbox", { name: "Finishing Note" }).boundingBox())!.y);
  await expectNoCrowding(notesBlock);
  await note.fill("Shake hard, double strain");
  await saveRecord(page, "recipes.detail");
  await expect(notesBlock.getByRole("listitem")).toHaveText(["Finishing Note: Lime wheel", "BEO Note: Shake hard, double strain"]);
  const [stored] = await browserDb((db) => db.select({ beoNote: s.recipes.beoNote, finishingNote: s.recipes.finishingNote }).from(s.recipes).where(eq(s.recipes.id, drink.id)));
  expect(stored).toEqual({ beoNote: "Shake hard, double strain", finishingNote: "Lime wheel" });
  await startEditing(page);
  await expectNoCrowding(notesBlock);
});

// New recipe is an add form: Name in the Required box, no line under the
// title, and every hint that sat under a field behind its ⓘ, in the same words.
test("New recipe keeps its hints behind ⓘ and asks for a name under the field", async ({ page }) => {
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/recipes")) posted.push(request.url());
  });
  await page.goto("/#/recipes");
  // New is a menu: Recipe or Menu item.
  await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" });
  const dialog = page.getByRole("dialog", { name: "New Recipe" });
  await expect(dialog.locator(".drawer-head p")).toHaveCount(0);
  const required = dialog.getByRole("region", { name: "Required" });
  await expect(required.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
  await expect(required.locator(".add-form__tag")).toHaveText(["Required"]);
  expect(await required.textContent()).not.toContain("*");
  // Category starts on Mains, under Optional.
  await expect(dialog.getByRole("region", { name: "Optional" }).getByRole("combobox", { name: "Category", exact: true })).toContainText("Mains");
  await expect(dialog.locator("small")).toHaveCount(0);
  const hints: [string, string][] = [
    ["Subcategory", "The menu's heading under the category, e.g. Pasta"],
    ["Also Listed Under", "Other menu categories this dish appears in"],
    ["BEO Note", "Starts as this dish's note on every new BEO. For example how to make or plate it."],
    ["Yield (Servings)", "Leave empty if unknown; the dish can't be scaled without it"],
    ["Portion Size", "e.g. 6 oz"],
    ["Steps", "One step per line, in order"],
    ["Finishing Note", "e.g. garnish with microgreens"],
    ["Allergen Note", "e.g. Dairy (in the dressing)"],
  ];
  for (const [field, hint] of hints) {
    const tip = dialog.getByRole("button", { name: `About ${field}`, exact: true });
    await expect(tip).toHaveAccessibleDescription(hint);
    await expect(dialog.getByText(hint, { exact: true })).toBeHidden();
  }
  await dialog.getByRole("button", { name: "About Subcategory", exact: true }).hover();
  await expect(dialog.getByText("The menu's heading under the category, e.g. Pasta", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "About Portion Size", exact: true }).focus();
  await expect(dialog.getByText("e.g. 6 oz", { exact: true })).toBeVisible();
  // Nothing red before the first press; then the message under Name.
  await expect(dialog.getByText("Enter the recipe's name.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Create Recipe" }).click();
  await expect(required.getByText("Enter the recipe's name.")).toBeVisible();
  await expect(required.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await expect(dialog.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  expect(posted).toEqual([]);
  await expect(dialog).toBeVisible();
});

// The form at 1280×800: the Required box, the ⓘ labels and the footer don't
// crowd (a modal drawer, so the editor can't be open behind it); the page's
// New menu doesn't crowd with the editor open.
test("New recipe doesn't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/recipes");
  // New is a menu: Recipe or Menu item.
  await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" });
  const dialog = page.getByRole("dialog", { name: "New Recipe" });
  await dialog.getByRole("button", { name: "Create Recipe" }).click();
  await expectNoCrowding(dialog.getByRole("region", { name: "Required" }));
  for (const label of await dialog.locator(".add-field__label, .form-field--tipped").all()) await expectNoCrowding(label);
  await expectNoCrowding(dialog.locator(".form-actions"));
  await expect(dialog.getByRole("button", { name: "Create Recipe" })).toBeInViewport();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.getByRole("combobox", { name: "New", exact: true }).locator(".."));
});
