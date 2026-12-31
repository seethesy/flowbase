import { and, asc, eq, isNull } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedInventory } from "../database";
import { chairs, consumable } from "../fixtures";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { recipeInputSchema } from "../../../shared/recipes";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";

// The recipe page's one Edit (page-wide, as on the client page): the header's
// Edit turns Dish, Ingredients, Directions, Notes, Allergens and dietary tags
// and Associated items into inputs at once, and one Save changes saves them;
// Scale is a calculator outside Edit, so its Servings never count as a change.
// A role without Recipes write sees no Edit. Invented data only.
const pageKey = "recipes.detail";
const header = (page: Page) => recordHeader(page, pageKey);
const recipeCards = ["dish", "tags", "ingredients", "method", "notes", "associated-items"];
const admin = seedUsers[0];
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });

const basil = consumable("Synthetic basil", { unit: "oz" });
const garlic = consumable("Synthetic garlic");
const lamp = { ...chairs(), id: "e0000000-0000-4000-8000-000000000831", name: "Synthetic heat lamp", item: "Synthetic heat lamp", subitem: "", code: "", stock: [], totalQuantity: 0 };
async function seedRecipe() {
  await seedInventory({ items: [basil, garlic, lamp] });
  return browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({
    name: "Synthetic pesto", category: "Mains", description: "Basil and pine nuts",
    lines: [{ itemId: basil.id, quantity: 4, unit: "oz", prepNote: "" }],
    steps: ["Blend the basil."], yield: { servings: 8, portionSize: "" },
  })));
}
const recipeRow = async (id: string) => (await browserDb((db) => db.select().from(s.recipes).where(eq(s.recipes.id, id))))[0];
const lineItems = (id: string) => browserDb(async (db) =>
  (await db.select({ itemId: s.recipeLines.itemId, quantity: s.recipeLines.quantity }).from(s.recipeLines)
    .where(and(eq(s.recipeLines.recipeId, id), isNull(s.recipeLines.archivedAt))).orderBy(asc(s.recipeLines.sortOrder)))
    .map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) })));
const associatedNames = (id: string) => browserDb(async (db) =>
  (await db.select({ items: s.associatedItems.items }).from(s.associatedItems)
    .where(and(eq(s.associatedItems.sourceType, "recipe"), eq(s.associatedItems.sourceId, id))))[0]?.items.map((row) => row.item) ?? []);

test("Edit makes every card editable at once; one Save changes saves a new ingredient, a changed description and an associated item", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic pesto", level: 1 })).toBeVisible();
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual([`${pageKey}.edit`, "record-header.more"]);
  await expectNoCardEdit(page, recipeCards);

  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Recipe · Editing");
  await expect(header(page).getByRole("textbox", { name: "Recipe Name" })).toHaveValue("Synthetic pesto");
  // Every part at once.
  const dish = block(page, "dish");
  await expect(dish.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Basil and pine nuts");
  await expect(block(page, "notes").getByRole("textbox", { name: "BEO Note" })).toBeVisible();
  await expect(block(page, "ingredients").getByRole("group", { name: "Ingredient Line 1" })).toBeVisible();
  await expect(block(page, "method").getByLabel(/^Steps/)).toHaveValue("Blend the basil.");
  await expect(block(page, "tags").getByRole("group", { name: "Allergens" })).toBeVisible();
  await expect(block(page, "associated-items").getByRole("button", { name: "Add Associated Item", exact: true })).toBeVisible();
  // The card has no Save of its own.
  await expect(page.getByRole("button", { name: "Save associated items" })).toHaveCount(0);
  await expectNoCardEdit(page, recipeCards);

  await dish.getByRole("textbox", { name: "Description", exact: true }).fill("Basil, garlic and pine nuts");
  const ingredients = block(page, "ingredients");
  await ingredients.getByRole("button", { name: "Add Ingredient" }).click();
  const line = ingredients.getByRole("group", { name: "Ingredient Line 2" });
  await choose(line.getByRole("combobox", { name: "Ingredient 2", exact: true }), { label: "Synthetic garlic" });
  await line.getByLabel(/^Quantity/).fill("2");
  const associated = block(page, "associated-items");
  await associated.getByRole("button", { name: "Add Associated Item", exact: true }).click();
  await choose(associated.getByRole("combobox", { name: "Item 1" }), { label: "Synthetic heat lamp" });
  await saveRecord(page, pageKey);

  await expect(dish).toContainText("Basil, garlic and pine nuts");
  await expect(ingredients).toContainText("Synthetic garlic");
  await expect(associated).toContainText("Synthetic heat lamp");
  expect((await recipeRow(recipe.id)).description).toBe("Basil, garlic and pine nuts");
  expect(await lineItems(recipe.id)).toEqual([{ itemId: basil.id, quantity: 4 }, { itemId: garlic.id, quantity: 2 }]);
  expect(await associatedNames(recipe.id)).toEqual(["Synthetic heat lamp"]);
});

test("an ingredient that isn't on the list is added from the recipe's line with the keyboard alone, and keeps what was typed", async ({ page }) => {
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await editRecord(page, pageKey);
  const steps = block(page, "method").getByLabel(/^Steps/);
  await steps.fill("Blend the basil.\nStir in the saffron.");
  const ingredients = block(page, "ingredients");
  await ingredients.getByRole("button", { name: "Add Ingredient" }).click();
  const line = ingredients.getByRole("group", { name: "Ingredient Line 2" });
  const picker = line.getByRole("combobox", { name: "Ingredient 2", exact: true });
  const search = page.getByRole("searchbox", { name: "Search Options" });
  const options = page.getByRole("listbox").getByRole("option");
  await picker.press("Enter");
  // A name on the list is offered as it is there, with nothing to add.
  await search.fill("SYNTHETIC  garlic ");
  await expect(options).toHaveText(["Synthetic garlic"]);
  await search.fill("saff");
  await expect(options).toHaveText(["Add “saff”"]);
  await search.press("Enter");
  const form = page.getByRole("dialog", { name: "New Ingredient" });
  await expect(form.getByRole("textbox", { name: /^Name/ })).toBeFocused();
  await expect(form.getByRole("textbox", { name: /^Name/ })).toHaveValue("saff");
  // Escape closes the small form alone: the recipe stays in Edit as it was.
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expectEditing(page, pageKey);
  await expect(steps).toHaveValue("Blend the basil.\nStir in the saffron.");
  await expect(picker).toBeFocused();
  await page.keyboard.press("Enter");
  await search.fill("Synthetic saffron");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(form.getByRole("textbox", { name: /^Name/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await expect(picker).toContainText("Synthetic saffron");
  await expect(line.getByLabel(/^Quantity/)).toBeFocused();
  await page.keyboard.type("3");
  await expect(steps).toHaveValue("Blend the basil.\nStir in the saffron.");
  await saveRecord(page, pageKey);
  await expect(ingredients).toContainText("Synthetic saffron");
  await expect(block(page, "method")).toContainText("Stir in the saffron.");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen" }).first().click();
  await page.getByRole("link", { name: "Ingredients", exact: true }).first().click();
  await expect(page.getByRole("row").filter({ hasText: "Synthetic saffron" })).toBeVisible();
});

test("an archived ingredient is offered with Restore in place of a second one", async ({ page }) => {
  const recipe = await seedRecipe();
  await browserDb((db) => db.update(s.kitchenIngredients).set({ archivedAt: new Date() }).where(eq(s.kitchenIngredients.id, garlic.id)));
  await page.goto(`/#/recipes/${recipe.id}`);
  await editRecord(page, pageKey);
  const ingredients = block(page, "ingredients");
  await ingredients.getByRole("button", { name: "Add Ingredient" }).click();
  const line = ingredients.getByRole("group", { name: "Ingredient Line 2" });
  const picker = line.getByRole("combobox", { name: "Ingredient 2", exact: true });
  await picker.click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("synthetic garlic");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText(["Restore Synthetic garlic (archived)"]);
  await page.keyboard.press("Enter");
  await expect(picker).toHaveAttribute("data-value", garlic.id);
  await expect(line.getByLabel(/^Quantity/)).toBeFocused();
});

test("Save changes names the first problem and keeps every typed value", async ({ page }) => {
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await editRecord(page, pageKey);
  const dish = block(page, "dish");
  await dish.getByRole("textbox", { name: "Description", exact: true }).fill("Kept as typed");
  await block(page, "ingredients").getByRole("button", { name: "Add Ingredient" }).click();
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Ingredients › Ingredient 2: pick an ingredient." })).toBeVisible();
  await expectEditing(page, pageKey);
  await expect(dish.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Kept as typed");
  await block(page, "ingredients").getByRole("group", { name: "Ingredient Line 2" }).getByRole("button", { name: "Remove Ingredient" }).click();
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await recipeRow(recipe.id)).description).toBe("Kept as typed");
});

test("changing Servings in Scale never marks the page as changed", async ({ page }) => {
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  const scale = block(page, "scale");
  await editRecord(page, pageKey);
  await scale.getByLabel("Servings", { exact: true }).fill("40");
  await scale.getByRole("button", { name: "Scale", exact: true }).click();
  await expect(scale.getByLabel("Servings", { exact: true })).toHaveValue("40");
  // Cancel asks nothing: there is nothing to discard.
  await cancelRecord(page, pageKey);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  // Nor does leaving the page.
  await editRecord(page, pageKey);
  await scale.getByLabel("Servings", { exact: true }).fill("80");
  await scale.getByRole("button", { name: "Scale", exact: true }).click();
  await sidebarLink(page).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page).not.toHaveURL(/#\/recipes\//);
});

test("with unsaved changes, leaving the recipe page or Cancel asks first", async ({ page }) => {
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await editRecord(page, pageKey);
  const steps = block(page, "method").getByLabel(/^Steps/);
  await steps.fill("Not saved yet");
  await sidebarLink(page).click();
  await answerDialog(page, "Keep Editing");
  await expect(page).toHaveURL(new RegExp(`#/recipes/${recipe.id}$`));
  await expect(steps).toHaveValue("Not saved yet");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect((await recipeRow(recipe.id)).steps).toEqual(["Blend the basil."]);
});

databaseTest("a role without Recipes write sees no Edit", async ({ page }) => {
  const recipe = await seedRecipe();
  await mockBrowserAuth(page, { userId: partTime.id });
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic pesto", level: 1 })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save Changes", exact: true })).toHaveCount(0);
  await expectNoCardEdit(page, recipeCards);
});

test("the recipe page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of recipeCards) await expectNoCrowding(block(page, id));
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of recipeCards) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});
