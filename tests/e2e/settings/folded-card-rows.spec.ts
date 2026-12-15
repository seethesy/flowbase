import { expect, test, type Page } from "../auth-fixture";
import {
  boxOf,
  builtin,
  edit,
  editGrid,
  expectSameBox,
  GAP,
  gridDoc,
  measure,
  putLayout,
  viewBlock,
  viewGrid,
} from "./page-grid-helpers";

// FLOW-422: in view mode a folded card is only as tall as its header; a row
// whose cards are all folded shrinks to them so the cards below move up.
// Unfolding restores the set sizes; live edit keeps them whatever is folded.

// Settings › Inventory (Company has one card per sub-tab since FLOW-745).
const KEY = "settings.inventory";
// Per-guest ratio defaults alone on row 1, Categories and types and Locations
// side by side on row 2, then Pull list buffer and Drink packages a row each
// (placed, so neither joins Locations' column, FLOW-849).
const doc = gridDoc([5000, 5000], [4000, 4000, 2000, 2000], [
  builtin("ratio-defaults", 0, 0, 2, 1),
  builtin("categories", 0, 1),
  builtin("locations", 1, 1),
  builtin("pull-list-buffer", 0, 2, 2, 1),
  builtin("drink-packages", 0, 3, 2, 1),
], [{ x: 0, y: 0, w: 2, h: 1 }, { x: 0, y: 2, w: 2, h: 1 }, { x: 0, y: 3, w: 2, h: 1 }]);

async function seed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/settings?view=inventory");
  expect((await putLayout(page, KEY, doc)).status).toBe(200);
  // The cards first render built-in values, then the saved settings arrive.
  // Measure only after that request settles so folding is the only change.
  await page.reload({ waitUntil: "networkidle" });
  await expect(viewBlock(page, KEY, "categories")).toBeVisible();
}
const block = (page: Page, id: string) => viewBlock(page, KEY, id);
const fold = (page: Page, title: string) => page.getByRole("button", { name: `Fold ${title}`, exact: true }).click();
// All three blocks at one moment, in page coordinates: no scrolling between
// them, so a page taller than the window measures the same.
async function boxes(page: Page) {
  await expect(block(page, "locations")).toBeVisible();
  return page.evaluate((key) => {
    const box = (id: string) => {
      const element = document.querySelector(`.page-grid[data-page-layout="${key}"] > .grid-line > [data-block-id="${id}"]`)!;
      const rect = element.getBoundingClientRect();
      return { x: rect.x + window.scrollX, y: rect.y + window.scrollY, width: rect.width, height: rect.height };
    };
    return { company: box("ratio-defaults"), defaults: box("categories"), email: box("locations") };
  }, KEY);
}

test("a folded card alone on its row leaves no gap; in a shared row only it shrinks; Expand restores every size (AC1–AC3)", async ({ page }) => {
  await seed(page);
  const before = await boxes(page);
  const header = async (id: string) => boxOf(block(page, id).locator(".section-heading"));

  // AC1: Ratio defaults alone on its row folds to its header; Categories starts
  // one gap below it.
  await fold(page, "Per-guest ratio defaults");
  await expect(block(page, "ratio-defaults")).toHaveAttribute("data-folded", "true");
  const company = await boxOf(block(page, "ratio-defaults"));
  expect(company.height).toBeLessThan(before.company.height);
  // The block is just the folded card: its title bar.
  const panel = await boxOf(block(page, "ratio-defaults").locator("section.panel--folded"));
  expect(Math.abs(company.height - panel.height)).toBeLessThanOrEqual(1);
  expect(panel.height).toBeLessThan((await header("ratio-defaults")).height + 80);
  const defaults = await boxOf(block(page, "categories"));
  expect(Math.abs(defaults.y - (company.y + company.height + GAP))).toBeLessThanOrEqual(1);

  // AC2: Categories folds to its header; Locations beside it keeps its height.
  await fold(page, "Categories and types");
  const folded = await boxes(page);
  expect(folded.defaults.height).toBeLessThan(before.defaults.height);
  expect(Math.abs(folded.defaults.y - folded.email.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(folded.email.height - before.email.height)).toBeLessThanOrEqual(1);

  // AC3: Expand restores every card and row.
  await page.getByRole("button", { name: "Expand", exact: true }).click();
  await expect(block(page, "ratio-defaults")).not.toHaveAttribute("data-folded", "true");
  const after = await boxes(page);
  for (const id of ["company", "defaults", "email"] as const) expectSameBox(after[id], before[id], id);
});

test("in live edit folding changes no row or column size and saves nothing (AC4)", async ({ page }) => {
  await seed(page);
  const puts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes("/api/layout/")) puts.push(request.url());
  });
  await edit(page);
  const grid = editGrid(page, KEY);
  await expect(grid).toBeVisible();
  const open = await measure(grid);
  await fold(page, "Per-guest ratio defaults");
  await fold(page, "Categories and types");
  const folded = await measure(grid);
  expect(folded.rows).toEqual(open.rows);
  expect(folded.cols).toEqual(open.cols);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(viewGrid(page, KEY)).toBeVisible();
  expect(puts).toEqual([]);
});
