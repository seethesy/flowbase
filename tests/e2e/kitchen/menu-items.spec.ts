import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { choose } from "../dropdown";
import { browserDb, seedInventory, seedRecords } from "../database";
import { consumable, fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { block, cancelRecord, editRecord, saveRecord } from "../record-page";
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
const jumpLinks = (page: Page) => page.getByRole("navigation", { name: "Jump to a section" });

test("the list shows a Type column, type chips with live counts and each menu item's stock and cost", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone list has its own test.");
  const chips = kettleChips();
  const basil = consumable("Synthetic basil", { unit: "oz" });
  await seedInventory({ items: [chips, basil] });
  await make({ name: "Synthetic pesto pasta", lines: [{ itemId: basil.id, quantity: 4, unit: "oz", prepNote: "" }], yield: { servings: 8, portionSize: "" } });
  await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id });
  await make({ kind: "menu_item", name: "Synthetic soda cans", category: "Sides" });
  await page.goto("/#/recipes");
  await expect(page.getByRole("heading", { name: "Recipes and menu items", level: 1 })).toBeVisible();

  // Type sits right after the name.
  const left = async (name: string) => (await page.getByRole("columnheader", { name, exact: true }).boundingBox())!.x;
  expect(await left("Type")).toBeGreaterThan(await left("Dish"));
  expect(await left("Type")).toBeLessThan(await left("Category"));
  const pasta = page.getByRole("row", { name: /Synthetic pesto pasta/ });
  const bags = page.getByRole("row", { name: /Synthetic chip bags/ });
  const cans = page.getByRole("row", { name: /Synthetic soda cans/ });
  await expect(pasta.locator(".recipe-kind-pill")).toHaveText("Recipe");
  await expect(bags.locator(".recipe-kind-pill")).toHaveText("Menu item");
  // Stock: the linked item with what is on hand, Not linked, or — for a recipe.
  await expect(bags).toContainText("Synthetic kettle chips · 96 on hand");
  await expect(cans).toContainText("Not linked");
  // Cost per serving is a menu item's cost each.
  await expect(bags).toContainText("$0.62");
  await expect(cans).toContainText("Not costed");

  const types = page.getByRole("radiogroup", { name: "Type" });
  await expect(types.getByRole("radio")).toHaveText(["All", "Recipes · 1", "Menu items · 2"]);
  await types.getByRole("radio", { name: "Menu items · 2" }).click();
  await expect(pasta).toHaveCount(0);
  await expect(bags).toBeVisible();
  await expect(cans).toBeVisible();
  // The counts follow the search.
  await page.getByPlaceholder("Search recipes and menu items…").fill("chip");
  await expect(types.getByRole("radio")).toHaveText(["All", "Recipes · 0", "Menu items · 1"]);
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
  await expect(entries).toHaveText(["Recipe", "Menu item"]);
  await entries.filter({ hasText: "Menu item" }).click();

  const dialog = page.getByRole("dialog", { name: "New menu item" });
  await expect(dialog.getByRole("button", { name: "Add ingredient" })).toHaveCount(0);
  await expect(dialog.getByLabel(/^Yield/)).toHaveCount(0);
  await expect(dialog.getByLabel(/^Steps/)).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Directions" })).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Synthetic chip bags");
  await choose(dialog.getByRole("combobox", { name: "Category", exact: true }), { label: "Sides" });
  await dialog.getByRole("button", { name: "Create menu item" }).click();
  await expect(dialog).toHaveCount(0);

  // The menu item page: its name, the Menu item pill and the facts row.
  await expect(page.getByRole("heading", { name: "Synthetic chip bags", level: 1 })).toBeVisible();
  await expect(page.locator(".record-page-heading .recipe-kind-pill")).toHaveText("Menu item");
  const facts = block(page, "facts");
  await expect(facts.locator('[data-glance="category"]')).toContainText("Sides");
  await expect(facts.locator('[data-glance="stock"]')).toContainText("Not linked");
  await expect(facts.locator('[data-glance="cost-each"]')).toContainText("Not costed");
  await expect(facts.locator('[data-glance="allergens"]')).toContainText("None set");

  // Link stock item starts the page's Edit; the stock item fills Cost each.
  await facts.getByRole("button", { name: "Link stock item" }).click();
  await choose(facts.getByRole("combobox", { name: "Stock", exact: true }), { label: "Synthetic kettle chips · 96 on hand" });
  await expect(facts.locator(".menu-item-cost")).toContainText("$0.62");
  await expect(facts.locator(".menu-item-cost")).toContainText("From the stock item");
  await saveRecord(page, "recipes.menu-item");
  await expect(facts.locator('[data-glance="stock"]')).toContainText("Synthetic kettle chips");
  await expect(facts.locator('[data-glance="stock"]')).toContainText("96 on hand");
  await expect(facts.locator('[data-glance="cost-each"]')).toContainText("$0.62");
  await expect(facts.locator('[data-glance="cost-each"]')).toContainText("From the stock item");

  await page.goto("/#/recipes");
  const row = page.getByRole("row", { name: /Synthetic chip bags/ });
  await expect(row).toContainText("Synthetic kettle chips · 96 on hand");
  await expect(row).toContainText("$0.62");
});

test("a menu item page has the jump links Notes, Photos and Associated items and no Links section", async ({ page }) => {
  const item = await make({ kind: "menu_item", name: "Synthetic soda cans", category: "Sides", finishingNote: "Serve chilled" });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic soda cans", level: 1 })).toBeVisible();
  const links = jumpLinks(page).getByRole("link");
  await expect(links).toHaveText(["Notes", "Photos", "Associated items"]);
  for (const [name, id] of [["Associated items", "recipe-associated-items"], ["Notes", "recipe-notes"], ["Photos", "recipe-photos"]]) {
    await jumpLinks(page).getByRole("link", { name, exact: true }).click();
    await expect(page.locator(`#${id}`)).toBeInViewport();
    await expect(jumpLinks(page).getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "location");
  }
  await expect(block(page, "notes").getByRole("listitem")).toHaveText(["Finishing note: Serve chilled"]);
  await expect(page.locator("#recipe-photos")).toContainText("No photos yet.");
  await expect(page.getByRole("heading", { name: "Links", exact: true })).toHaveCount(0);
  await expect(page.locator("main").getByRole("tablist")).toHaveCount(0);
  // No ingredients, yield or directions on a menu item.
  await expect(page.getByRole("heading", { name: "Ingredients" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Directions" })).toHaveCount(0);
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
  await menu.getByRole("combobox", { name: "Add a dish from the recipe book" }).click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("synthetic");
  const options = page.getByRole("listbox").last().getByRole("option");
  // Both types in one list (in the recipe book's order), each with its pill.
  await expect(options).toHaveCount(2);
  await expect(options.filter({ hasText: "Synthetic chip bags" })).toHaveText("Synthetic chip bags Menu item");
  await expect(options.filter({ hasText: "Synthetic garden salad" })).toHaveText("Synthetic garden salad Recipe");
  await options.filter({ hasText: "Synthetic chip bags" }).click();
  const row = menu.getByRole("row").filter({ hasText: "Synthetic chip bags" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Gluten-free");
});

test("on a phone the list leaves out Stock and Yield and the menu item form is one column", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone only.");
  await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides" });
  await page.goto("/#/recipes");
  await expect(page.getByRole("row", { name: /Synthetic chip bags/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Type", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Stock", exact: true })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Yield", exact: true })).toHaveCount(0);
  const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await pageWidth()).toBeLessThanOrEqual(0);

  await choose(newMenu(page), { label: "Menu item" });
  const dialog = page.getByRole("dialog", { name: "New menu item" });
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

test("the menu item page doesn't crowd at 1280×800, in its Edit and with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const chips = kettleChips();
  await seedInventory({ items: [chips] });
  const item = await make({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides", stockItemId: chips.id, allergens: ["Milk"] });
  await page.goto(`/#/recipes/${item.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic chip bags", level: 1 })).toBeVisible();
  await editRecord(page, "recipes.menu-item");
  await expectNoCrowding(block(page, "facts"));
  await expectNoCrowding(block(page, "notes"));
  await cancelRecord(page, "recipes.menu-item");
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(page.locator(".jump-links"));
  await expectNoCrowding(block(page, "facts"));
});
