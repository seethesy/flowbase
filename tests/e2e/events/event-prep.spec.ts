import type { Locator } from "@playwright/test";
import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { chairs, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The Menu and pull list cards start folded.
async function unfold(block: Locator) {
  await expect(block.locator("h2").first()).toBeVisible();
  const button = block.getByRole("button", { name: /^Unfold/ });
  if (await button.count()) await button.first().click();
}

// The Sales Manager (like the Admin and the Salesperson) adds and
// removes dishes and pull list items; hand-added ones say Added.
const manager = () => seedUsers.find((u) => u.role === "sales_manager")!;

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
  await unfold(menu);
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

databaseTest("a Sales Manager adds and removes pull list items and Regenerate shows under the lines", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockBrowserAuth(page, { userId: manager().id });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const rental = page.locator('[data-pull-list="rental"]');
  await unfold(page.locator('[data-block-id="rental-pull-list"]'));
  await rental.scrollIntoViewIfNeeded();
  await expect(rental.getByRole("button", { name: "Regenerate", exact: true })).toBeVisible();
  await rental.getByRole("combobox", { name: "New line item" }).fill("Balloon arch kit");
  await page.keyboard.press("Enter");
  const added = rental.locator(".pull-lines > li", { hasText: "Balloon arch kit" });
  await expect(added.locator(".prep-added")).toHaveText("Added");

  await expectNoCrowding(rental);

  // Any line, generated or added, has its ×.
  await rental.getByRole("button", { name: "Remove Chiavari Chair" }).click();
  await expect(rental.locator(".pull-item", { hasText: "Chiavari Chair" })).toHaveCount(0);
  await expect.poll(() => browserDb(async (db) =>
    (await db.select().from(s.pullListLines).where(eq(s.pullListLines.name, "Chiavari Chair")))[0]?.archivedAt !== null)).toBe(true);
});

// The page editor is the Admin's: the Menu card and a pull list card stay
// uncrowded with it open.
test("the Menu card and the pull list cards aren't crowded with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const menu = page.locator('[data-block-id="kitchen-menu"]');
  await unfold(menu);
  await unfold(page.locator('[data-block-id="rental-pull-list"]'));
  await startEditing(page);
  await expectNoCrowding(menu);
  await expectNoCrowding(page.locator('[data-pull-list="rental"]'));
  await cancelEditing(page);
});
