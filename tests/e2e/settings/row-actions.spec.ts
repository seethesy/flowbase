import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { addCard, editorBar, startEditing } from "../live-edit";
import { builtin, editGrid, putLayout, reloadWithLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// The row bar on the real Worker and database, at 1280 × 800 with the editor
// open: its buttons in order, Add Row and Add Column opening under the pointer
// and with the keyboard, on the page's grid and on a grid inside an organizer.

const KEY = "inventory.photos";
const LABELS = ["Add Row", "Add Column", "Delete Column", "Equal Columns", "Fit Content", "Duplicate Row", "Delete Row"];

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/photos");
  const result = await putLayout(page, KEY, rowsDoc([row([5000, 5000], 3000), row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await reloadWithLayout(page, KEY);
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
  await startEditing(page);
}
const columns = (grid: Locator, y: number) => grid.locator(`> .grid-row[data-row="${y}"] > .layout-line-guides .layout-col-label`);
const undo = (page: Page) => editorBar(page).getByRole("button", { name: "Undo", exact: true });

test("the row bar opens Add Row and Add Column by hover and by keyboard, and its buttons have room", async ({ page }) => {
  await seed(page);
  const grid = editGrid(page, KEY);
  // Pick row 1's empty second cell.
  await grid.getByRole("button", { name: "Empty cell, row 1, column 2" }).click({ position: { x: 12, y: 40 } });
  const bar = grid.getByRole("toolbar", { name: "Row 1 Actions" });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("button")).toHaveText([/^(Unmerge|Merge) Down$/, ...LABELS]);
  await expectNoCrowding(bar);

  await bar.getByRole("button", { name: "Add Row" }).hover();
  await expect(bar.getByRole("menu", { name: "Add Row" }).getByRole("menuitem")).toHaveText(["Above", "Below"]);
  await expectNoCrowding(bar.getByRole("menu", { name: "Add Row" }));
  await bar.getByRole("button", { name: "Add Column" }).hover();
  await expect(bar.getByRole("menuitem")).toHaveText(["Left", "Right"]);
  await bar.getByRole("menuitem", { name: "Left" }).click();
  await expect(columns(grid, 0)).toHaveCount(3);

  // One Undo takes the column back, and one the keyboard adds.
  await undo(page).click();
  await expect(columns(grid, 0)).toHaveCount(2);
  await bar.getByRole("button", { name: "Add Row" }).focus();
  await page.keyboard.press("Enter");
  await expect(bar.getByRole("menuitem", { name: "Above" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(grid.locator("> .grid-row")).toHaveCount(3);
  await undo(page).click();
  await expect(grid.locator("> .grid-row")).toHaveCount(2);
});

test("the same bar works on the grid inside an organizer", async ({ page }) => {
  await seed(page);
  await addCard(page, "Card");
  const inner = editGrid(page, KEY).locator('[data-block-id^="card"] [role="group"][data-grid-key^="card:"]').first();
  await inner.locator("> .grid-row").first().hover();
  const bar = inner.getByRole("toolbar", { name: "Row 1 Actions" });
  await expect(bar).toBeVisible();
  const before = await columns(inner, 0).count();
  await bar.getByRole("button", { name: "Add Column" }).hover();
  await bar.getByRole("menuitem", { name: "Right" }).click();
  await expect(columns(inner, 0)).toHaveCount(before + 1);
  // The page's own rows keep their columns.
  await expect(columns(editGrid(page, KEY), 0)).toHaveCount(2);
});
