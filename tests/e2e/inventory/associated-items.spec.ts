import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedInventory } from "../database";
import { chairs, consumable } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { recipeInputSchema } from "../../../shared/recipes";
import { masterInventoryItems } from "../../../worker/db/schema";
import { block, cancelRecord, editRecord, recordHeader, saveRecord } from "../record-page";

const master = (name: string, item = name, subitem = "") => ({ ...chairs(), id: crypto.randomUUID(), name, item, subitem, code: "", stock: [], totalQuantity: 0 });

test("edits a Master Subitem and keeps its generated name", async ({ page }) => {
  const table = master("Round Table – 5 foot", "Round Table", "5 foot");
  await seedInventory({ items: [table] });
  await page.goto(`/#/inventory/${table.id}`);
  // FLOW-831: the page's Edit, in its header.
  await editRecord(page, "inventory.detail");
  await page.getByRole("textbox", { name: "Subitem", exact: true }).fill("6 foot");
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Round Table – 6 foot");
  await saveRecord(page, "inventory.detail");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Round Table – 6 foot" })).toBeVisible();
  await expect(page.getByText("6 foot", { exact: true })).toBeVisible();
});

test("saves recipe associations and warns for an archived Master Item", async ({ page }) => {
  const lamp = master("Heat Lamp");
  const dish = master("Chafing Dish – Full", "Chafing Dish", "Full");
  const smallDish = master("Chafing Dish – Half", "Chafing Dish", "Half");
  const tongs = master("Serving Tongs");
  await seedInventory({ items: [lamp, dish, smallDish, tongs] });
  const admin = seedUsers[0];
  const recipe = await browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({ name: "Coconut Shrimp", category: "Mains" })));
  await page.goto(`/#/recipes/${recipe.id}`);
  // FLOW-831: the rows are edited in the page's Edit and saved by its Save
  // changes; the card has no Save of its own.
  await expect(block(page, "associated-items").getByRole("button", { name: "Add associated item", exact: true })).toHaveCount(0);
  await editRecord(page, "recipes.detail");
  for (const [index, item] of ["Heat Lamp", "Chafing Dish", "Serving Tongs"].entries()) {
    await page.getByRole("button", { name: "Add associated item", exact: true }).click();
    await choose(page.getByRole("combobox", { name: `Item ${index + 1}` }), { label: item });
  }
  await choose(page.getByRole("combobox", { name: "Basis 2" }), "guests");
  await expect(page.getByRole("combobox", { name: "Subitem 2" })).toHaveAttribute("data-value", "");
  await page.getByRole("spinbutton", { name: "Guests per unit 2" }).fill("50");
  await page.getByRole("spinbutton", { name: "Quantity 3" }).fill("2");
  await choose(page.getByRole("combobox", { name: "Buffer 3" }), "none");
  await expect(page.getByRole("button", { name: "Save associated items" })).toHaveCount(0);
  await saveRecord(page, "recipes.detail");
  await page.reload();
  const rows = block(page, "associated-items").getByRole("row");
  await expect(rows.nth(1)).toContainText("Heat Lamp");
  await expect(rows.nth(3)).toContainText("None");
  await editRecord(page, "recipes.detail");
  await expect(page.getByRole("combobox", { name: "Item 1" })).toHaveAttribute("data-value", "Heat Lamp");
  await expect(page.getByRole("combobox", { name: "Buffer 3" })).toHaveAttribute("data-value", "none");
  await cancelRecord(page, "recipes.detail");
  await browserDb((db) => db.update(masterInventoryItems).set({ archivedAt: new Date() }).where(eq(masterInventoryItems.id, lamp.id)));
  await page.reload();
  await expect(page.getByText("Archived Master Item or Subitem")).toBeVisible();
});

test("saves a bar item's selected Subitem and uses the Settings buffer", async ({ page }) => {
  const stemless = master("Wine Glass – Stemless", "Wine Glass", "Stemless");
  const stemmed = master("Wine Glass – Stemmed", "Wine Glass", "Stemmed");
  const wine = consumable("Sample Wine", { subtype: "bar", category: "Wine", bar: { brand: "", subcategory: "Red", container: "bottle", housePick: false } });
  await seedInventory({ items: [stemless, stemmed, wine] });
  await page.goto("/#/settings?view=inventory");
  await page.getByRole("spinbutton", { name: "Default buffer (%)" }).fill("20");
  await page.locator("section", { has: page.getByRole("heading", { name: "Pull list buffer" }) }).getByRole("button", { name: "Save buffer" }).click();
  await page.goto(`/#/inventory/${wine.id}`);
  await editRecord(page, "inventory.detail");
  await page.getByRole("button", { name: "Add associated item", exact: true }).click();
  await choose(page.getByRole("combobox", { name: "Item 1" }), { label: "Wine Glass" });
  await choose(page.getByRole("combobox", { name: "Subitem 1" }), { label: "Stemless" });
  await expect(page.getByText("Default (20%)")).toBeVisible();
  await page.getByRole("spinbutton", { name: "Quantity 1" }).fill("5");
  await choose(page.getByRole("combobox", { name: "Basis 1" }), "source_unit");
  await choose(page.getByRole("combobox", { name: "Buffer 1" }), "custom");
  await page.getByRole("spinbutton", { name: "Buffer percent 1" }).fill("20");
  await saveRecord(page, "inventory.detail");
  await page.reload();
  await expect(block(page, "associated-items").getByRole("row").nth(1)).toContainText("Stemless");
  await editRecord(page, "inventory.detail");
  await expect(page.getByRole("combobox", { name: "Subitem 1" })).toHaveAttribute("data-value", "Stemless");
  await expect(page.getByRole("spinbutton", { name: "Buffer percent 1" })).toHaveValue("20");
});

test("a recipe viewer sees associated items without edit controls", async ({ browser }) => {
  const lamp = master("Heat Lamp");
  await seedInventory({ items: [lamp] });
  const admin = seedUsers[0];
  const recipe = await browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({ name: "Sample dish", category: "Mains" })));
  await browserDb(async (db) => {
    const { associatedItems } = await import("../../../worker/db/schema");
    await db.insert(associatedItems).values({ sourceType: "recipe", sourceId: recipe.id, items: [{ item: "Heat Lamp", subitem: null, quantity: 1, basis: "event", perGuests: null, countOnce: false, buffer: { mode: "default" } }] });
  });
  const viewer = seedUsers.find((user) => user.role === "part_time_staff")!;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await mockBrowserAuth(page, { userId: viewer.id });
    await page.goto(`/#/recipes/${recipe.id}`);
    await expect(page.getByRole("cell", { name: "Heat Lamp" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add associated item", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save associated items" })).toHaveCount(0);
    // FLOW-831: no page Edit either.
    await expect(recordHeader(page, "recipes.detail").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
