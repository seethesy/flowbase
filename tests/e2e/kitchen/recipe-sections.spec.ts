import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { cardsOnPhone, carouselOf, openCard } from "../cards";
import { browserDb, seedInventory } from "../database";
import { consumable } from "../fixtures";
import { startEditing } from "../live-edit";
import { mockAttachmentsApi } from "../mock-api";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { block, editRecord, saveRecord } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";
import { createRecipe, getRecipe } from "../../../worker/records/kitchen/recipes";
import { recipeInputSchema, type RecipeInput } from "../../../shared/recipes";

// A recipe's page: the summary card, then Ingredients with its Servings
// control beside Directions and Notes, then Associated Items. An empty card
// keeps its heading and one line. Invented data only.
const admin = seedUsers[0];
const actor = { userId: admin.id, role: admin.role };
const title = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
const summary = (page: Page) => page.getByRole("region", { name: "Summary", exact: true });
const servings = (page: Page) => block(page, "ingredients").getByRole("spinbutton", { name: "Servings", exact: true });
const ingredientLine = (page: Page, name: string) => block(page, "ingredients").getByRole("row").filter({ hasText: name });
const sidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const make = (input: Partial<RecipeInput> & { name: string }) =>
  browserDb((db) => createRecipe(db, actor, recipeInputSchema.parse({ category: "Mains", ...input })));

async function seedRecipe(input: Partial<RecipeInput> = {}) {
  // Bought by the pound at $2.
  const shrimp = consumable("Synthetic shrimp", { unit: "lb", details: { purchaseUnit: "lb", recipeUnit: "lb", unitCostCents: 200 } });
  await seedInventory({ items: [shrimp] });
  return make({
    name: "Synthetic coconut shrimp", category: "Appetizers", description: "Shrimp in a synthetic coconut crust",
    lines: [{ itemId: shrimp.id, quantity: 10, unit: "lb", prepNote: "peeled" }],
    steps: ["Dredge the shrimp.", "Fry until golden."], yield: { servings: 50, portionSize: "3 oz" }, piecesPerGuest: 2,
    allergens: ["Shellfish"], allergenNote: "Shares a fryer", dietaryTags: ["Dairy-free"], finishingNote: "Lime zest", ...input,
  });
}

test("a recipe opens on its summary card, with Ingredients beside Directions and Notes and each fact on the page once", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone layout has its own test.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(title(page, "Synthetic coconut shrimp")).toBeVisible();
  await expect(page.locator(".record-page-heading .recipe-kind-pill")).toHaveText("Recipe");
  await expect(page.locator(".record-page-heading .eyebrow")).toHaveCount(0);

  const card = summary(page);
  await expect(card).toContainText("Shrimp in a synthetic coconut crust");
  await expect(card.locator(".glance-tile")).toHaveText([/^Yield\s*50 servings$/, /^Portion Size\s*3 oz$/, /^Pieces Per Guest\s*2$/, /^Cost Per Serving\s*\$0\.40\s*Batch \$20\.00$/]);
  await expect(card.locator('[data-dish-tags="allergens"]')).toContainText("Shares a fryer");
  for (const once of ["Appetizers", "50 servings", "3 oz", "Shellfish", "Dairy-free"])
    await expect(page.locator("#main-content").getByText(once, { exact: true }), once).toHaveCount(1);

  await expect(block(page, "method").getByRole("listitem")).toHaveText(["Dredge the shrimp.", "Fry until golden."]);
  await expect(ingredientLine(page, "Synthetic shrimp")).toHaveText(/^10 lb\s*Synthetic shrimp\s*peeled\s*\$20\.00\s*Calculated$/);
  // Two equal columns that end level, under the summary and over Associated Items.
  await expect(async () => {
    const [top, ingredients, directions, notes, associated] = await Promise.all(
      ["at-a-glance", "ingredients", "method", "notes", "associated-items"].map(async (id) => (await block(page, id).boundingBox())!));
    expect(ingredients.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect(Math.abs(directions.y - ingredients.y)).toBeLessThanOrEqual(1);
    expect(directions.x).toBeGreaterThan(ingredients.x + ingredients.width);
    expect(Math.abs(directions.width - ingredients.width)).toBeLessThanOrEqual(2);
    expect(notes.x).toBe(directions.x);
    expect(notes.y).toBeGreaterThan(directions.y);
    expect(Math.abs(notes.y + notes.height - ingredients.y - ingredients.height)).toBeLessThanOrEqual(1);
    expect(associated.y).toBeGreaterThan(notes.y);
    expect(associated.width).toBeGreaterThan(ingredients.width * 1.9);
  }).toPass({ timeout: 5_000 });
});

test("Servings works the quantities out for another number and never changes the recipe", async ({ page }) => {
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  const card = block(page, "ingredients");
  const line = ingredientLine(page, "Synthetic shrimp");
  await expect(servings(page)).toHaveValue("50");
  await expect(line).toContainText("10 lb");
  await expect(card.locator(".recipe-totals")).toContainText("$20.00");

  await servings(page).fill("100");
  await expect(line).toHaveText(/^20 lb\s*Synthetic shrimp\s*peeled\s*20 lb$/);
  await expect(card.getByRole("columnheader")).toHaveText(["Quantity", "Ingredient", "Purchase Units"]);
  await expect(card).not.toContainText("$");
  // Neither nothing nor zero servings can be worked out: the last quantities stay.
  for (const wrong of ["0", ""]) {
    await servings(page).fill(wrong);
    await expect(card.getByRole("alert")).toHaveText("Enter servings above zero.");
    await expect(line).toContainText("20 lb");
  }
  await card.getByRole("button", { name: "Back to 50", exact: true }).click();
  await expect(card.getByRole("alert")).toHaveCount(0);
  await expect(line).toContainText("10 lb");
  await expect(line).toContainText("$20.00");
  await expect(card.getByRole("button", { name: /^Back to/ })).toHaveCount(0);
  await card.getByRole("button", { name: "More Servings" }).click();
  await expect(servings(page)).toHaveValue("51");
  await expect(line).toContainText("10.2 lb");

  // Edit works on the recipe's own quantities, and saves no others.
  await servings(page).fill("100");
  await expect(line).toContainText("20 lb");
  await editRecord(page, "recipes.detail");
  await expect(servings(page)).toHaveCount(0);
  await expect(card.getByRole("group", { name: "Ingredient Line 1" }).getByLabel(/^Quantity/)).toHaveValue("10");
  await summary(page).getByRole("textbox", { name: "Description", exact: true }).fill("Shrimp in a changed crust");
  await saveRecord(page, "recipes.detail");
  await expect(summary(page)).toContainText("Shrimp in a changed crust");
  const saved = await browserDb((db) => getRecipe(db, actor, recipe.id));
  expect(saved.lines.map((each) => [Number(each.quantity), each.unit])).toEqual([[10, "lb"]]);
  expect(Number(saved.yield?.servings)).toBe(50);

  // Another number typed is nothing to lose: leaving asks nothing.
  await servings(page).fill("80");
  await page.getByRole("link", { name: "← Recipe Book" }).click();
  await expect(page.getByRole("heading", { name: "Recipes and Menu Items", level: 1 })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("a recipe with nothing filled in keeps each card with one line and its add action", async ({ page }) => {
  const recipe = await make({ name: "Synthetic bare dish" });
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(title(page, "Synthetic bare dish")).toBeVisible();
  const card = summary(page);
  await expect(card.getByRole("button", { name: "Add Photos" })).toBeVisible();
  await expect(card.locator('[data-glance="yield"]')).toContainText("Not set");
  await expect(card.locator('[data-glance="piecesPerGuest"]')).toContainText("Not set");
  await expect(card.locator('[data-dish-tags="allergens"]')).toContainText("None");
  await expect(card.locator('[data-dish-tags="dietary"]')).toContainText("None");
  for (const [id, line, action] of [["ingredients", "No ingredients yet.", "Add Ingredients"], ["method", "No directions yet.", "Add Directions"], ["notes", "No notes yet.", "Add a Note"]]) {
    await expect(block(page, id)).toContainText(line);
    await expect(block(page, id).getByRole("button", { name: action, exact: true })).toBeVisible();
  }
  // The add action starts the page's Edit.
  await block(page, "notes").getByRole("button", { name: "Add a Note" }).click();
  await expect(block(page, "notes").getByRole("textbox", { name: "Finishing Note" })).toBeVisible();
});

test("a recipe with no yield says what scaling needs", async ({ page }) => {
  const recipe = await seedRecipe({ yield: null });
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(block(page, "ingredients")).toContainText("Set a yield to scale this recipe");
  await expect(servings(page)).toHaveCount(0);
  await expect(block(page, "ingredients").locator(".recipe-totals")).toContainText("Needs a yield");
});

test("an address that names a card opens the page at it", async ({ page }) => {
  const recipe = await seedRecipe({ steps: Array.from({ length: 30 }, (_, index) => `Synthetic step ${index + 1}.`) });
  await page.goto(`/#/recipes/${recipe.id}#associated-items`);
  await expect(title(page, "Synthetic coconut shrimp")).toBeAttached();
  await expect(block(page, "associated-items")).toBeInViewport();
});

test("an added photo shows at once; someone who can't change recipes sees it with no Add or Remove", async ({ page, browser }) => {
  const recipe = await seedRecipe();
  await mockAttachmentsApi(page);
  await page.goto(`/#/recipes/${recipe.id}`);
  const card = summary(page);
  await expect(card.getByRole("button", { name: "Add Photos" })).toBeVisible();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const add = (...names: string[]) => card.locator('input[type="file"]').setInputFiles(names.map((name) => ({ name, mimeType: "image/png", buffer: png })));
  await add("synthetic-one.png");
  await expect(card.getByRole("img", { name: /synthetic-one/ })).toBeVisible();
  await expect(card.getByRole("button", { name: "Remove synthetic-one.png" })).toBeVisible();

  const stored = await page.evaluate(async (url) => (await fetch(url)).json() as Promise<unknown>, `/api/attachments?recordType=recipe&recordId=${recipe.id}`);
  const viewer = await openAs(browser, "part_time_staff");
  await viewer.route(/\/api\/attachments/, (route) => route.fulfill({ json: stored }));
  await viewer.goto(`/#/recipes/${recipe.id}`);
  await expect(summary(viewer).getByRole("img", { name: /synthetic-one/ })).toBeVisible();
  await expect(summary(viewer).getByRole("button")).toHaveCount(0);
  await viewer.context().close();

  // Four fit beside each other, with Add: the last says how many more there are.
  await add("synthetic-two.png", "synthetic-three.png", "synthetic-four.png", "synthetic-five.png", "synthetic-six.png");
  const more = card.getByRole("button", { name: "Show 3 More Photos" });
  await expect(more).toBeVisible();
  await more.click();
  await expect(card.getByRole("img")).toHaveCount(6);
});

test("on a phone the page is one column: photos, facts, Ingredients, a carousel of Directions and Notes, Associated Items", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(title(page, "Synthetic coconut shrimp")).toBeVisible();
  await expect(ingredientLine(page, "Synthetic shrimp")).toContainText("$20.00");
  await expect.poll(() => cardsOnPhone(page)).toEqual(["at-a-glance", "ingredients", ["method", "notes"], "associated-items"]);
  const parts = [summary(page).locator("[data-dish-photos]"), summary(page).locator(".glance-tiles"),
    block(page, "ingredients"), carouselOf(page, "method"), block(page, "associated-items")];
  await expect(async () => {
    const boxes = await Promise.all(parts.map(async (part) => (await part.boundingBox())!));
    for (const [index, box] of boxes.slice(1).entries()) expect(box.y).toBeGreaterThanOrEqual(boxes[index].y + boxes[index].height);
  }).toPass({ timeout: 5_000 });
  await openCard(page, "notes");
  await expect(block(page, "notes").getByRole("heading", { name: "Notes", exact: true })).toBeInViewport();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await servings(page).fill("100");
  await expect(ingredientLine(page, "Synthetic shrimp")).toContainText("20 lb");
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});

test("the recipe page doesn't crowd at 1280×800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(title(page, "Synthetic coconut shrimp")).toBeVisible();
  await servings(page).fill("100");
  await expect(block(page, "ingredients").getByRole("button", { name: "Back to 50" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["at-a-glance", "ingredients", "method", "notes", "associated-items"]) await expectNoCrowding(block(page, id));
});
