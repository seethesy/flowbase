import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { chairs, consumable, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { openEventTab } from "../event-page";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { expectOnTop } from "../on-top";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The Sales Manager (like the Admin and the Salesperson) adds and removes dishes
// and pull list items; hand-added ones say Added. The Item Name box of a pull
// list's add row lists the Inventory items before anything is typed.
const manager = () => seedUsers.find((u) => u.role === "sales_manager")!;

const pullList = (page: Page) => page.locator('[data-block-id="pull-list"]').first();
const itemBox = (page: Page) => pullList(page).getByRole("combobox", { name: "Item Name", exact: true });
const suggestions = (page: Page) => page.getByRole("listbox", { name: "Inventory items" });

async function seed() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), foodServiceStyle: "Plated" }] });
  await seedInventory({ items: [chairs()] });
  await browserDb(async (db) => {
    const [risotto] = await db.insert(s.recipes).values([
      { name: "Mushroom risotto", category: "Mains", yieldServings: 10 },
      { name: "Garden salad", category: "Starters", yieldServings: 10 },
    ]).returning();
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: risotto.id, course: "Mains", plannedQuantity: 120,
      sourceKey: `recipe:${risotto.id}` });
    const [list] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values({ pullListId: list.id, list: "rental", itemId: chairs().id, name: "Chiavari Chair",
      quantity: 40, sourceKey: "line:chairs" });
  });
}

databaseTest("the Menu card is one Dish, Dietary and Servings table a Sales Manager adds to and removes from", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockBrowserAuth(page, { userId: manager().id });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  // The loaded page's card, not the first-load placeholder's.
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(page.locator("[data-placeholder='record']")).toHaveCount(0);
  const menu = page.locator('[data-block-id="kitchen-menu"]');
  await menu.scrollIntoViewIfNeeded();
  await expect(menu.getByRole("columnheader")).toHaveText(["Dish", "Dietary", "Servings", "Remove"]);
  // No Service style, Food leaves the kitchen or course headings on the
  // card (the hidden kitchen print sheet keeps them).
  await expect(menu.getByText("Service style").filter({ visible: true })).toHaveCount(0);
  await expect(menu.getByText("Plated").filter({ visible: true })).toHaveCount(0);
  await expect(menu.getByText(/Food leaves the kitchen/).filter({ visible: true })).toHaveCount(0);
  await expect(menu.getByRole("heading", { name: "Mains" })).toHaveCount(0);
  await expect(menu.getByLabel("Servings of Mushroom risotto")).toHaveValue("120");

  await choose(menu.getByRole("combobox", { name: "Add a dish from the recipe book" }), { label: "Garden salad Recipe" });
  const salad = menu.getByRole("row").filter({ hasText: "Garden salad" });
  await expect(salad).toBeVisible();
  // No "Added" pill on the Menu card.
  await expect(menu.locator(".prep-added")).toHaveCount(0);

  await expectNoCrowding(menu);

  await menu.getByRole("button", { name: "Remove Mushroom risotto" }).click();
  await expect(menu.getByRole("row").filter({ hasText: "Mushroom risotto" })).toHaveCount(0);
  await expect.poll(() => browserDb(async (db) =>
    (await db.select().from(s.kitchenMenuLines)).filter((line) => line.archivedAt === null).length)).toBe(1);
  // Removing a dish shows Undo, which puts it back.
  const undo = page.getByRole("status").filter({ hasText: "Removed Mushroom risotto." });
  await undo.getByRole("button", { name: "Undo" }).click();
  await expect(menu.getByRole("row").filter({ hasText: "Mushroom risotto" })).toBeVisible();
  await expect.poll(() => browserDb(async (db) =>
    (await db.select().from(s.kitchenMenuLines)).filter((line) => line.archivedAt === null).length)).toBe(2);
});

databaseTest("a Sales Manager adds and removes pull list items, and Generate is in the card's heading", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockBrowserAuth(page, { userId: manager().id });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const card = pullList(page);
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByRole("button", { name: "Generate", exact: true })).toBeVisible();
  await itemBox(page).fill("Balloon arch kit");
  await page.keyboard.press("Enter");
  const added = card.locator(".pull-lines > li", { hasText: "Balloon arch kit" });
  await expect(added.locator(".prep-added")).toHaveText("Added");

  await expectNoCrowding(card);

  // Any line, generated or added, has its ×.
  await card.getByRole("button", { name: "Remove Chiavari Chair" }).click();
  await expect(card.locator(".pull-item", { hasText: "Chiavari Chair" })).toHaveCount(0);
  await expect.poll(() => browserDb(async (db) =>
    (await db.select().from(s.pullListLines).where(eq(s.pullListLines.name, "Chiavari Chair")))[0]?.archivedAt !== null)).toBe(true);
});

const chafing = () => ({ ...chairs(), id: "e0000000-0000-4000-8000-000000000894", code: "CD-894", name: "Chafing dish", subtype: "equipment" });
const lines = () => browserDb(async (db) => (await db.select().from(s.pullListLines)).filter((line) => line.archivedAt === null)
  .map((line) => ({ list: line.list, name: line.name, itemId: line.itemId })));

test("Rentals' Item Name lists the items before typing, narrows as you type, and Enter picks the highlighted one", async ({ page }) => {
  await seed();
  await seedInventory({ items: [chafing()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventTab(page, "pull-list", "Rentals");
  await itemBox(page).click();
  const options = suggestions(page).getByRole("option");
  await expect(options.filter({ hasText: "Chiavari Chair" })).toBeVisible();
  await expect(options.filter({ hasText: "Chafing dish" })).toBeVisible();
  await page.keyboard.type("chaf");
  await expect(options.first()).toContainText("Chafing dish");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await expect(options.filter({ hasText: "Chiavari Chair" })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(itemBox(page)).toHaveValue("Chafing dish");
  await expect(suggestions(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(pullList(page).locator(".pull-item", { hasText: "Chafing dish" })).toBeVisible();
  await expect.poll(lines).toContainEqual({ list: "rental", name: "Chafing dish", itemId: chafing().id });
  // Linked, so it has no unlinked warning.
  await expect(pullList(page).locator(".pull-lines > li", { hasText: "Chafing dish" }).locator('[data-warning="unlinked"]')).toHaveCount(0);
});

test("Bar's Item Name also lists Bar Inventory", async ({ page }) => {
  const red = consumable("Synthetic house red", { subtype: "bar", unit: "each", onHand: 12 });
  await seed();
  await seedInventory({ items: [red] });
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventTab(page, "pull-list", "Bar");
  await itemBox(page).click();
  await expect(suggestions(page).getByRole("option", { name: /^Synthetic house red/ })).toBeVisible();
  // The Rentals tab offers the inventory list only.
  await openEventTab(page, "pull-list", "Rentals");
  await itemBox(page).fill("synthetic house");
  await expect(suggestions(page).getByRole("option", { name: /^Synthetic house red/ })).toHaveCount(0);
});

test("a name that isn't an item adds an unlinked line from the list's last row", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventTab(page, "pull-list", "Misc");
  await itemBox(page).fill("Custom arch");
  await suggestions(page).getByRole("option", { name: 'Add "Custom arch" as a line without an item', exact: true }).click();
  await expect(pullList(page).locator(".pull-item")).toHaveText(["Custom arch"]);
  await expect.poll(lines).toContainEqual({ list: "misc", name: "Custom arch", itemId: null });
  await expect(pullList(page).locator('[data-warning="unlinked"]')).toHaveCount(1);
});

test("the item list is fully visible with the add row at the bottom of the window", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await seedInventory({ items: [chafing()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(itemBox(page)).toBeVisible();
  await itemBox(page).evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().bottom - window.innerHeight + 8));
  await itemBox(page).click();
  await expect(suggestions(page)).toBeVisible();
  await expectOnTop(suggestions(page));
  const box = (await suggestions(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
});

// The page editor is the Admin's: the Menu and Pull List cards stay uncrowded
// with it open.
test("the Menu and Pull List cards aren't crowded with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const menu = page.locator('[data-block-id="kitchen-menu"]').first();
  await expect(menu.getByLabel("Servings of Mushroom risotto")).toBeVisible();
  await expect(itemBox(page)).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(menu);
  await expectNoCrowding(pullList(page));
  await cancelEditing(page);
});
