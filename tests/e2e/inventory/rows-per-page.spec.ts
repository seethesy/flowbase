import { test, expect } from "../auth-fixture";
import { choose } from "../dropdown";
import { consumable } from "../fixtures";
import { seedInventory } from "../database";

// Against the real Worker: the inventory tables show Rows per page,
// remembered per person and table, and page through more rows than the API's
// first page without a Load more button.
const ingredients = (count: number) =>
  Array.from({ length: count }, (_, index) => consumable(`Ingredient ${String(index + 1).padStart(3, "0")}`, { unit: "lb" }));

test("Kitchen › Ingredients takes 50 rows per page and keeps it for that table only", async ({ page }) => {
  await seedInventory({ items: ingredients(60) });
  await page.goto("/#/kitchen/ingredients");
  const pager = page.locator(".pagination");
  await expect(pager).toContainText("1–25 of 60");
  await expect(page.locator("tbody tr")).toHaveCount(25);

  await choose(page.getByRole("combobox", { name: "Rows per page" }), "50");
  await expect(pager).toContainText("1–50 of 60");
  await expect(page.locator("tbody tr")).toHaveCount(50);

  await page.reload();
  await expect(pager).toContainText("1–50 of 60");
  await expect(page.getByRole("combobox", { name: "Rows per page" })).toHaveAttribute("data-value", "50");

  // Inventory is another table: it keeps its own (default) choice.
  await page.goto("/#/inventory");
  await expect(page.getByRole("combobox", { name: "Rows per page" }).first()).toHaveAttribute("data-value", "25");
});

test("next and previous page through rows beyond the API's first page, with no Load more", async ({ page }) => {
  await seedInventory({ items: ingredients(120) });
  await page.goto("/#/kitchen/ingredients");
  const pager = page.locator(".pagination");
  await choose(page.getByRole("combobox", { name: "Rows per page" }), "50");
  await expect(pager).toContainText("1–50 of 100+");
  await expect(page.getByRole("button", { name: /Load more/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Next page" }).click();
  await expect(pager).toContainText("51–100");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(pager).toContainText("101–120 of 120");
  await expect(page.getByText("Ingredient 120", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();

  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(pager).toContainText("51–100 of 120");
});
