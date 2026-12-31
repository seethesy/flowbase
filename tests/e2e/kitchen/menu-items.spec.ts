import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { choose } from "../dropdown";
import { browserDb, seedInventory, seedRecords } from "../database";
import { consumable, fallGala, juniper } from "../fixtures";
import { held } from "../list-pages";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { block, cancelRecord, editRecord, expectEditing, saveRecord } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { recipeInputSchema, type RecipeInput } from "../../../shared/recipes";

// Menu items: things served as they are (a bag of chips), kept in the recipe
// book beside recipes. The list's Type column, chips and Stock column, the
// New menu, the short form, the menu item page and the dish pickers.
// Invented data only.
const admin = seedUsers[0];
const actor = { userId: admin.id, role: admin.role };
const make = (input: Partial<RecipeInput> & { name: string }) =>
  browserDb((db) => createRecipe(db, actor, recipeInputSchema.parse({ category: "Mains", ...input })));
// A supply with 96 on hand at $0.62 each.
const kettleChips = () => consumable("Synthetic kettle chips", { onHand: 96, details: { unitCostCents: 62 } });
const newMenu = (page: Page) => page.getByRole("combobox", { name: "New", exact: true });
const summary = (page: Page) => page.getByRole("region", { name: "Summary", exact: true });
const fact = (page: Page, key: string) => summary(page).locator(`[data-glance="${key}"]`);

test("the list shows a Type column, type chips with live counts and each menu item's stock and cost", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone list has its own test.");
  const chips = kettleChips();
  const basil = consumable("Synthetic basil", { unit: "oz" });
  await seedInventory({ items: [chips, basil] });
  await make({ name: "Synthetic pesto pasta", lines: [{ itemId: basil.id, quantity: 4, unit: "oz", prepNote: "" }], yield: { servings: 8, portionSize: "" } });
  await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id });
  await make({ kind: "menu_item", name: "Synthetic soda cans", category: "Sides" });
  await page.goto("/#/recipes");
  await expect(page.getByRole("heading", { name: "Recipes and Menu Items", level: 1 })).toBeVisible();

  // Type sits right after the name.
  const left = async (name: string) => (await page.getByRole("columnheader", { name, exact: true }).boundingBox())!.x;
  expect(await left("Type")).toBeGreaterThan(await left("Dish"));
  expect(await left("Type")).toBeLessThan(await left("Category"));
  const pasta = page.getByRole("row", { name: /Synthetic pesto pasta/ });
  const bags = page.getByRole("row", { name: /Synthetic chip bags/ });
  const cans = page.getByRole("row", { name: /Synthetic soda cans/ });
  await expect(pasta.locator(".recipe-kind-pill")).toHaveText("Recipe");
  await expect(bags.locator(".recipe-kind-pill")).toHaveText("Menu Item");
  // Stock: the linked item with what is on hand, Not linked, or — for a recipe.
  await expect(bags).toContainText("Synthetic kettle chips · 96 on hand");
  await expect(cans).toContainText("Not linked");
  // Cost per serving is a menu item's cost each.
  await expect(bags).toContainText("$0.62");
  await expect(cans).toContainText("Not costed");

  const types = page.getByRole("radiogroup", { name: "Type" });
  await expect(types.getByRole("radio")).toHaveText(["All", "Recipes · 1", "Menu Items · 2"]);
  await types.getByRole("radio", { name: "Menu Items · 2" }).click();
  await expect(pasta).toHaveCount(0);
  await expect(bags).toBeVisible();
  await expect(cans).toBeVisible();
  // The counts follow the search.
  await page.getByPlaceholder("Search recipes and menu items…").fill("chip");
  await expect(types.getByRole("radio")).toHaveText(["All", "Recipes · 0", "Menu Items · 1"]);
  await expect(cans).toHaveCount(0);
  await expect(bags).toBeVisible();
});

test("New offers Recipe and Menu item; a menu item made from a name and category links a stock item on its page", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone form has its own test.");
  const chips = kettleChips();
  await seedInventory({ items: [chips] });
  await page.goto("/#/recipes");
  await newMenu(page).click();
  const entries = page.getByRole("listbox").last().getByRole("option");
  // Exactly the two types, with no hint under them.
  await expect(entries).toHaveText(["Recipe", "Menu Item"]);
  await entries.filter({ hasText: "Menu Item" }).click();

  const dialog = page.getByRole("dialog", { name: "New Menu Item" });
  await expect(dialog.getByRole("button", { name: "Add Ingredient" })).toHaveCount(0);
  await expect(dialog.getByLabel(/^Yield/)).toHaveCount(0);
  await expect(dialog.getByLabel(/^Steps/)).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Directions" })).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Synthetic chip bags");
  await dialog.getByRole("region", { name: "Optional" }).getByRole("textbox", { name: "Description", exact: true }).fill("Sea salt chips in single bags");
  await choose(dialog.getByRole("combobox", { name: "Category", exact: true }), { label: "Sides" });
  await dialog.getByRole("button", { name: "Create Menu Item" }).click();
  await expect(dialog).toHaveCount(0);

  // The menu item page: its name, the Menu item pill and the summary card.
  await expect(page.getByRole("heading", { name: "Synthetic chip bags", level: 1 })).toBeVisible();
  await expect(page.locator(".record-page-heading .recipe-kind-pill")).toHaveText("Menu Item");
  await expect(page.locator(".record-page-heading .eyebrow")).toHaveCount(0);
  await expect(summary(page)).toContainText("Sea salt chips in single bags");
  await expect(summary(page).locator(".badge.neutral")).toHaveText(["Sides"]);
  await expect(fact(page, "stock")).toContainText("Not linked");
  await expect(fact(page, "cost-each")).toContainText("Not set");
  await expect(fact(page, "pieces")).toContainText("Not set");
  await expect(summary(page).locator('[data-dish-tags="allergens"]')).toContainText("None");

  // Link stock item starts the page's Edit; the stock item fills Cost each.
  await summary(page).getByRole("button", { name: "Link Stock Item" }).click();
  await choose(summary(page).getByRole("combobox", { name: "Stock", exact: true }), { label: "Synthetic kettle chips · 96 on hand" });
  await expect(summary(page).locator(".menu-item-cost")).toContainText("$0.62");
  await expect(summary(page).locator(".menu-item-cost")).toContainText("From the stock item");
  await saveRecord(page, "recipes.menu-item");
  await expect(fact(page, "stock")).toContainText("96 on hand");
  await expect(fact(page, "cost-each")).toContainText("$0.62");
  await expect(fact(page, "cost-each")).toContainText("From the stock item");
  await expect(summary(page).getByRole("button", { name: "Link Stock Item" })).toHaveCount(0);

  await page.goto("/#/recipes");
  const row = page.getByRole("row", { name: /Synthetic chip bags/ });
  await expect(row).toContainText("Synthetic kettle chips · 96 on hand");
  await expect(row).toContainText("$0.62");
});

test("the cards' own add buttons show once the page can be edited, so none of them does nothing", async ({ page }) => {
  const item = await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides" });
  const { free, release } = held();
  await page.route(`**/api/recipes/${item.id}/associated-items`, async (route) => {
    await free;
    await route.continue();
  });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(fact(page, "stock")).toContainText("Not linked");
  await expect(page.locator(".record-page-heading").getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  await expect(summary(page).getByRole("button", { name: "Link Stock Item" })).toHaveCount(0);
  release();
  await summary(page).getByRole("button", { name: "Link Stock Item" }).click();
  await expect(summary(page).getByRole("combobox", { name: "Stock", exact: true })).toBeVisible();
});

test("a menu item page opens on its summary card, with Associated Items beside Notes, and its stock item opens from there", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone layout has its own test.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const chips = kettleChips();
  await seedInventory({ items: [chips] });
  const item = await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id, piecesPerGuest: 1,
    description: "Sea salt chips in single bags", allergens: ["Milk"], allergenNote: "Cheddar only", dietaryTags: ["Vegetarian"], finishingNote: "Open into baskets" });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic chip bags", level: 1 })).toBeVisible();
  // A description saved with the item shows, and each fact is there once.
  await expect(summary(page)).toContainText("Sea salt chips in single bags");
  await expect(summary(page).locator(".glance-tile")).toHaveText([/^Cost Each\s*\$0\.62\s*From the stock item$/, /^Pieces Per Guest\s*1$/, /^Stock\s*96 on hand\s*Synthetic kettle chips$/]);
  await expect(summary(page).locator('[data-dish-tags="allergens"]')).toContainText("Cheddar only");
  await expect(summary(page).locator('[data-dish-tags="dietary"]').getByRole("listitem")).toHaveText(["Vegetarian"]);
  await expect(block(page, "notes").locator(".recipe-note")).toHaveText([/^Finishing Note\s*Open into baskets$/]);
  await expect(block(page, "associated-items")).toContainText("No associated items yet.");
  await expect(async () => {
    const [top, associated, notes] = await Promise.all(["at-a-glance", "associated-items", "notes"].map(async (id) => (await block(page, id).boundingBox())!));
    expect(associated.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect(Math.abs(associated.y - notes.y)).toBeLessThanOrEqual(1);
    expect(notes.x).toBeGreaterThan(associated.x);
    expect(associated.width).toBeGreaterThan(notes.width);
  }).toPass({ timeout: 5_000 });
  // No ingredients, yield or directions on a menu item.
  await expect(page.getByRole("heading", { name: "Ingredients" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Directions" })).toHaveCount(0);

  // The description changes in the summary card, and stays after a reload.
  await editRecord(page, "recipes.menu-item");
  await summary(page).getByRole("textbox", { name: "Description", exact: true }).fill("Kettle chips in single bags");
  await saveRecord(page, "recipes.menu-item");
  await expect(summary(page)).toContainText("Kettle chips in single bags");
  await page.reload();
  await expect(summary(page)).toContainText("Kettle chips in single bags");
  await fact(page, "stock").getByRole("link", { name: "Synthetic kettle chips" }).click();
  await expect(page.getByRole("heading", { name: "Synthetic kettle chips", level: 1 })).toBeVisible();
});

test("a menu item unlinked from its stock item keeps the cost typed for it", async ({ page }) => {
  const chips = kettleChips();
  await seedInventory({ items: [chips] });
  const item = await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(fact(page, "stock")).toContainText("96 on hand");
  await editRecord(page, "recipes.menu-item");
  await choose(summary(page).getByRole("combobox", { name: "Stock", exact: true }), { label: "Not linked" });
  await summary(page).getByRole("spinbutton", { name: /^Cost Each/ }).fill("0.75");
  await saveRecord(page, "recipes.menu-item");
  await expect(fact(page, "cost-each")).toHaveText(/^Cost Each\s*\$0\.75$/);
  await expect(fact(page, "stock")).toContainText("Not linked");
});

test("a menu item with nothing filled in keeps each card with one line and its add action", async ({ page }) => {
  const item = await make({ kind: "menu_item", name: "Synthetic soda cans", category: "Sides" });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(summary(page).getByRole("button", { name: "Add Photos" })).toBeVisible();
  await expect(summary(page).getByRole("button", { name: "Link Stock Item" })).toBeVisible();
  await expect(block(page, "associated-items")).toContainText("No associated items yet.");
  await expect(block(page, "associated-items").getByRole("button", { name: "Add Associated Item", exact: true })).toBeVisible();
  await expect(block(page, "notes")).toContainText("No notes yet.");
  await block(page, "notes").getByRole("button", { name: "Add a Note" }).click();
  await expect(block(page, "notes").getByRole("textbox", { name: "BEO Note" })).toBeVisible();
});

test("pieces per guest set on a menu item size its line on an event's menu", async ({ page, isMobile }) => {
  test.skip(isMobile, "The Menu card is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const item = await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides" });
  await page.goto(`/#/recipes/${item.id}`);
  await editRecord(page, "recipes.menu-item");
  await summary(page).getByRole("spinbutton", { name: "Pieces Per Guest", exact: true }).fill("1.5");
  await saveRecord(page, "recipes.menu-item");
  await expect(fact(page, "pieces")).toHaveText(/^Pieces Per Guest\s*1\.5$/);
  await page.goto(`/#/events/${fallGala().id}`);
  const menu = page.locator('[data-block-id="kitchen-menu"]');
  await menu.scrollIntoViewIfNeeded();
  await menu.getByRole("combobox", { name: "Add a Dish From the Recipe Book" }).click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("synthetic");
  await page.getByRole("listbox").last().getByRole("option").filter({ hasText: "Synthetic chip bags" }).click();
  // 1.5 for each of the 120 guests.
  await expect(menu.getByRole("textbox", { name: "Pieces of Synthetic chip bags", exact: true })).toHaveValue("180");
  await startEditing(page);
  await expectNoCrowding(menu);
});

test("someone who can't see costs gets no cost on a menu item's page", async ({ browser }) => {
  const chips = kettleChips();
  await seedInventory({ items: [chips] });
  const item = await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id });
  const page = await openAs(browser, "part_time_staff");
  await page.goto(`/#/recipes/${item.id}`);
  await expect(fact(page, "stock")).toContainText("96 on hand");
  await expect(fact(page, "cost-each")).toHaveCount(0);
  await expect(page.locator("#main-content")).not.toContainText("$");
  await expect(summary(page).getByRole("button")).toHaveCount(0);
  await page.context().close();
});

// The type beside the name, as a menu with both types.
const typeMenu = (page: Page) => page.locator(".record-page-heading").getByRole("combobox", { name: "Type", exact: true });

test("switching a recipe to a menu item names what it deletes; Cancel changes nothing, and Delete and Switch keeps the rest", async ({ page }) => {
  const basil = consumable("Synthetic basil", { unit: "oz" });
  const garlic = consumable("Synthetic garlic");
  await seedInventory({ items: [basil, garlic] });
  const recipe = await make({
    name: "Synthetic pesto cups", category: "Appetizers", finishingNote: "Serve chilled", allergens: ["Milk"],
    lines: [{ itemId: basil.id, quantity: 4, unit: "oz", prepNote: "" }, { itemId: garlic.id, quantity: 2, unit: "each", prepNote: "" }],
    steps: ["Blend.", "Fill.", "Chill."], yield: { servings: 40, portionSize: "1 cup" },
  });
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(block(page, "method").getByRole("listitem")).toHaveCount(3);
  await choose(typeMenu(page), { label: "Menu Item" });
  const question = page.getByRole("dialog", { name: "Switch to a menu item?" });
  await expect(question).toContainText("This deletes 2 ingredients, 3 directions and the yield of Synthetic pesto cups.");
  await expect(question).toContainText("It leaves the Client Recipe Book");
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.locator(".record-page-heading .recipe-kind-pill")).toHaveText("Recipe");
  await expect(block(page, "method").getByRole("listitem")).toHaveCount(3);

  await choose(typeMenu(page), { label: "Menu Item" });
  await question.getByRole("button", { name: "Delete and Switch", exact: true }).click();
  await expect(page.locator(".record-page-heading .recipe-kind-pill")).toHaveText("Menu Item");
  await expect(page).toHaveURL(new RegExp(`#/recipes/${recipe.id}$`));
  await expect(page.getByRole("heading", { name: "Synthetic pesto cups", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ingredients", exact: true })).toHaveCount(0);
  await expect(block(page, "notes")).toContainText("Serve chilled");
  await expect(summary(page).locator('[data-dish-tags="allergens"]')).toContainText("Milk");
});

test("switching a menu item with nothing to delete opens it in Edit at its empty ingredients", async ({ page }) => {
  const item = await make({ kind: "menu_item", name: "Synthetic soda cans", category: "Sides", finishingNote: "Serve chilled" });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(block(page, "notes")).toContainText("Serve chilled");
  await choose(typeMenu(page), { label: "Recipe" });
  await expectEditing(page, "recipes.detail");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const ingredients = block(page, "ingredients");
  await expect(ingredients).toBeInViewport();
  await expect(ingredients.getByRole("group", { name: /^Ingredient Line/ })).toHaveCount(0);
  await expect(ingredients.getByRole("button", { name: "Add Ingredient" })).toBeFocused();
  await expect(block(page, "notes").getByRole("textbox", { name: /^Finishing Note/ })).toHaveValue("Serve chilled");
  // While the page is in Edit the type is a plain label.
  await expect(typeMenu(page)).toHaveCount(0);
  await expect(page.locator(".record-page-heading .recipe-kind-pill")).toHaveText("Recipe");
});

test("a menu's dish picker finds a recipe and a menu item in one list, and the menu item shows with its tags", async ({ page, isMobile }) => {
  test.skip(isMobile, "The Menu card's picker is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await make({ name: "Synthetic garden salad", category: "Appetizers", yield: { servings: 10, portionSize: "" } });
  await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", dietaryTags: ["Gluten-free"] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  const menu = page.locator('[data-block-id="kitchen-menu"]');
  await menu.scrollIntoViewIfNeeded();
  await menu.getByRole("combobox", { name: "Add a Dish From the Recipe Book" }).click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("synthetic");
  const options = page.getByRole("listbox").last().getByRole("option");
  // Both types in one list (in the recipe book's order), each with its pill.
  await expect(options).toHaveCount(2);
  await expect(options.filter({ hasText: "Synthetic chip bags" })).toHaveText("Synthetic chip bags Menu Item");
  await expect(options.filter({ hasText: "Synthetic garden salad" })).toHaveText("Synthetic garden salad Recipe");
  await options.filter({ hasText: "Synthetic chip bags" }).click();
  const row = menu.getByRole("row").filter({ hasText: "Synthetic chip bags" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Gluten-free");
});

test("on a phone the list is cards that say Menu Item, and the menu item form is one column", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone only.");
  await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides" });
  await page.goto("/#/recipes");
  const card = page.locator(".table-phone-card").filter({ hasText: "Synthetic chip bags" });
  await expect(card).toContainText("Menu Item");
  await expect(card).toContainText("Sides");
  const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await pageWidth()).toBeLessThanOrEqual(0);

  await choose(newMenu(page), { label: "Menu Item" });
  const dialog = page.getByRole("dialog", { name: "New Menu Item" });
  const top = async (name: string) => (await dialog.getByRole("combobox", { name, exact: true }).boundingBox())!.y;
  // Stock sits under Category, not beside it.
  expect(await top("Stock")).toBeGreaterThan(await top("Category"));
  expect(await pageWidth()).toBeLessThanOrEqual(0);
});

// The page's Edit and the live editor are checked apart: while the editor is
// open the page is inert, so each check starts from a fresh load.
test("the list doesn't crowd at 1280×800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const chips = kettleChips();
  await seedInventory({ items: [chips] });
  await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id });
  await page.goto("/#/recipes");
  await expect(page.getByRole("row", { name: /Synthetic chip bags/ })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".page-header-right").first());
  await expectNoCrowding(page.locator(".filter-row").first());
});

test("on a phone the menu item page is one column: photos, facts, Associated Items, Notes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const item = await make({ kind: "menu_item", name: "Synthetic soda cans", category: "Sides", finishingNote: "Serve chilled" });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(block(page, "notes")).toContainText("Serve chilled");
  const parts = [summary(page).locator("[data-dish-photos]"), summary(page).locator(".glance-tiles"), block(page, "associated-items"), block(page, "notes")];
  await expect(async () => {
    const boxes = await Promise.all(parts.map(async (part) => (await part.boundingBox())!));
    for (const [index, box] of boxes.slice(1).entries()) expect(box.y).toBeGreaterThanOrEqual(boxes[index].y + boxes[index].height);
  }).toPass({ timeout: 5_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the menu item page doesn't crowd at 1280×800, in its Edit and with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const chips = kettleChips();
  await seedInventory({ items: [chips] });
  const item = await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id, allergens: ["Milk"] });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic chip bags", level: 1 })).toBeVisible();
  await editRecord(page, "recipes.menu-item");
  for (const id of ["at-a-glance", "associated-items", "notes"]) await expectNoCrowding(block(page, id));
  await cancelRecord(page, "recipes.menu-item");
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["at-a-glance", "associated-items", "notes"]) await expectNoCrowding(block(page, id));
});
