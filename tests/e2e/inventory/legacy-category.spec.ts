import { test, expect, type Page } from "../auth-fixture";
import { chairs, consumable } from "../fixtures";
import { seedInventory } from "../database";
import { saveAndExit, startEditing, tableSettings } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Ingredients and Inventory no longer show "Legacy category" in a
// table or drawer, and the optional Type, Pack count, Each size and Each unit
// columns start hidden; Columns shows them. Invented data only.
const header = (page: Page, name: string) => page.getByRole("columnheader", { name, exact: true });
const optional = ["Type", "Pack count", "Each size", "Each unit"];

test("Ingredients: no Legacy category, optional columns hidden until Columns shows one", async ({ page }) => {
  await seedInventory({ items: [consumable("Synthetic flour", { unit: "lb", category: "Baking" })] });
  await page.goto("/#/kitchen/ingredients");
  await expect(page.getByText("Synthetic flour").first()).toBeVisible();
  await expect(header(page, "Category")).toBeVisible();
  await expect(header(page, "Legacy category")).toHaveCount(0);
  for (const name of optional) await expect(header(page, name)).toHaveCount(0);

  await page.getByRole("button", { name: "New ingredient", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox", { name: "Category", exact: true })).toBeVisible();
  await expect(dialog.getByText("Legacy category")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await startEditing(page);
  const picker = await tableSettings(page);
  await expect(picker.getByRole("checkbox", { name: /legacy category/i })).toHaveCount(0);
  await picker.getByRole("checkbox", { name: "Show Pack count", exact: true }).click();
  await saveAndExit(page);
  await expect(header(page, "Pack count")).toBeVisible();
});

test("Inventory: no Legacy category and no Type column by default", async ({ page }) => {
  await seedInventory({ items: [{ ...chairs(), category: "Seating" }] });
  await page.goto("/#/inventory");
  await expect(page.getByText(chairs().name).first()).toBeVisible();
  await expect(header(page, "Category")).toBeVisible();
  await expect(header(page, "Legacy category")).toHaveCount(0);
  for (const name of optional) await expect(header(page, name)).toHaveCount(0);
});

test("Ingredients and Inventory with the editor open at 1280×800 are uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [consumable("Synthetic flour", { unit: "lb" }), chairs()] });
  await page.goto("/#/kitchen/ingredients");
  await startEditing(page);
  await expect(header(page, "Category")).toBeVisible();
  await expectNoCrowding(page.locator(".filter-row").first());
  await page.goto("/#/inventory");
  await expect(header(page, "Category")).toBeVisible();
  await expectNoCrowding(page.locator(".filter-row").first());
});
