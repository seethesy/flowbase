import { test, expect, type Page } from "../auth-fixture";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Company settings › Setup › Inventory's categories are a list: a drag handle, the
// name, the category's types as chips with an inline Add type, and Archive in
// a menu. On the real Worker and database.
const list = (page: Page) => page.getByRole("list", { name: "Categories" });
const names = (page: Page) => list(page).locator(":scope > li.category-row").evaluateAll(
  (rows) => rows.map((row) => row.getAttribute("data-category")));
const addCategory = async (page: Page, name: string) => {
  await page.getByLabel("New Category Name").fill(name);
  await page.getByRole("button", { name: "Add Category" }).click();
  await expect(list(page).locator(`li[data-category="${name}"]`)).toBeVisible();
};

test("dragging a category by its handle saves the new order", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=inventory");
  await addCategory(page, "Synthetic first");
  await addCategory(page, "Synthetic second");
  const before = await names(page);
  const [from, to] = [before.indexOf("Synthetic second"), before.indexOf("Synthetic first")];
  expect(from).toBeGreaterThan(to);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/inventory/categories/order") && r.request().method() === "PUT");
  await page.getByRole("button", { name: "Move Synthetic second", exact: true })
    .dragTo(list(page).locator('li[data-category="Synthetic first"]'));
  expect((await saved).status()).toBe(200);
  const expected = [...before];
  expected.splice(from, 1);
  expected.splice(to, 0, "Synthetic second");
  await expect.poll(() => names(page)).toEqual(expected);
  await page.reload();
  await expect.poll(() => names(page)).toEqual(expected);
  // The arrow keys move it back.
  await page.getByRole("button", { name: "Move Synthetic second", exact: true }).press("ArrowDown");
  await expect.poll(() => names(page)).toEqual(before);
});

test("types show under their category; Add type and Archive work", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=inventory");
  await addCategory(page, "Synthetic linens");
  const row = list(page).locator('li[data-category="Synthetic linens"]');
  await row.getByLabel("New Type for Synthetic linens").fill("Synthetic napkins");
  await row.getByRole("button", { name: "Add type" }).click();
  const types = row.getByRole("list", { name: "Types of Synthetic linens" });
  await expect(types.getByLabel("Rename Synthetic napkins")).toBeVisible();
  await types.getByRole("button", { name: "Archive Synthetic napkins" }).click();
  await expect(types.getByLabel("Rename Synthetic napkins")).toHaveCount(0);
  await row.getByRole("button", { name: "More for Synthetic linens" }).click();
  await row.getByRole("menu").getByRole("menuitem", { name: "Archive" }).click();
  await expect(row).toHaveCount(0);
});

test("Company settings › Setup › Inventory fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=inventory");
  await addCategory(page, "Synthetic glassware with a long name");
  const row = list(page).locator('li[data-category="Synthetic glassware with a long name"]');
  await expectNoCrowding(row);
  // The live editor keeps the categories table for its columns.
  await startEditing(page);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Categories and Types", exact: true }) });
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByRole("button", { name: "Add Category" })).toBeVisible();
  await expectNoCrowding(card.locator(".form-grid").first());
});
