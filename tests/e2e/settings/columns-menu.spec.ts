import { test, expect, type Page } from "../auth-fixture";
import { consumable } from "../fixtures";
import { seedInventory } from "../database";
import { editPage, inspector, saveAndExit, tableSettings } from "../live-edit";

// Against the real Worker; a table's Columns live in
// its inspector's Content tab: drawn beside the page, so its card never clips
// it, it stays on screen, and no two options share a name.
const edit = (page: Page) => editPage(page).click();
const save = async (page: Page) => {
  await saveAndExit(page);
};

test("Kitchen › Ingredients' Columns list shows fully in the inspector, scrolls, and names every option once", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await seedInventory({ items: [consumable("Synthetic flour", { unit: "lb" })] });
  await page.goto("/#/kitchen/ingredients");
  await expect(page.getByText("Synthetic flour").first()).toBeVisible();
  await edit(page);
  const card = page.locator(".table-card").first();
  const before = (await card.boundingBox())!.height;
  const picker = await tableSettings(page);
  await expect(picker.getByRole("list", { name: "Columns" })).toBeVisible();

  // The inspector starts inside the viewport; the card's height is unchanged.
  const box = (await inspector(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeLessThan(520);
  expect((await card.boundingBox())!.height).toBe(before);

  // Every option reachable by scrolling the inspector.
  const last = picker.locator(".layout-column-picker").getByRole("checkbox").last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();

  // No two options share a visible name.
  const names = await picker.locator(".layout-column-picker label").allInnerTexts();
  const trimmed = names.map((name) => name.replace(/\s*\(locked\)$/, "").trim().toLowerCase());
  expect(new Set(trimmed).size).toBe(trimmed.length);
  // The old free-text category is no longer offered.
  expect(trimmed.some((name) => name.includes("legacy category"))).toBe(false);

  // Choosing, reordering and saving still apply.
  await picker.getByRole("checkbox", { name: "Show Unit", exact: true }).click();
  await picker.getByRole("button", { name: "Move Unit left" }).click();
  await save(page);
  await expect(page.getByRole("columnheader", { name: "Unit", exact: true })).toBeVisible();
});
