import { test, expect, type Page } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { addCard, editorBar, inspector, inspectorTab, saveAndExit, select, startEditing } from "../live-edit";
import { builtin, editGrid, gridRow, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// On the real Worker and database, at 1280 × 800: a page's row holds three
// columns at most, a card's own grid more; and every piece sits in its cell,
// with no depth or free placement to set.

const KEY = "inventory.photos";
const FULL = "This row is full: a row here holds 3 columns at most.";

async function seed(page: Page, doc: unknown) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/photos");
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload({ waitUntil: "networkidle" });
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
  await startEditing(page);
}

test("Add Column is off on a three-column row, in its bar and the Grid panel, and says the row is full", async ({ page }) => {
  await seed(page, rowsDoc([row([3000, 3000, 4000], 3000), row([10000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  const grid = editGrid(page, KEY);
  await grid.getByRole("button", { name: "Empty cell, row 1, column 2" }).click({ position: { x: 12, y: 40 } });
  const bar = grid.getByRole("toolbar", { name: "Row 1 actions" });
  const add = bar.getByRole("button", { name: "Add Column" });
  await expect(add).toHaveAttribute("aria-disabled", "true");
  await expect(add).toHaveAttribute("title", FULL);
  await add.hover();
  await expect(bar.getByRole("menuitem")).toHaveCount(0);
  await expectNoCrowding(bar);

  const panel = await gridRow(page, 1);
  const inPanel = panel.getByRole("group", { name: "Row 1 quick actions", exact: true }).getByRole("button", { name: "Add Column" });
  await expect(inPanel).toHaveAttribute("title", FULL);
  await expect(panel.getByText("A row here holds 3 columns at most.")).toBeVisible();
  await expectNoCrowding(panel);
  // A row with room still takes one.
  const other = await gridRow(page, 2);
  await expect(other.getByRole("group", { name: "Row 2 quick actions", exact: true }).getByRole("button", { name: "Add Column" })).not.toHaveAttribute("aria-disabled", "true");
});

test("a card's own grid takes a fourth column", async ({ page }) => {
  await seed(page, rowsDoc([row([10000], 3000), row([10000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  await addCard(page, "Card");
  const inner = editGrid(page, KEY).locator('[data-block-id^="card"] [role="group"][data-grid-key^="card:"]').first();
  const bar = inner.getByRole("toolbar", { name: "Row 1 actions" });
  const columns = inner.locator('> .grid-row[data-row="0"] > .layout-line-guides .layout-col-label');
  for (let count = await columns.count(); count < 4; count++) {
    await inner.locator("> .grid-row").first().hover();
    await bar.getByRole("button", { name: "Add Column" }).hover();
    await bar.getByRole("menuitem", { name: "Right" }).click();
    await expect(columns).toHaveCount(count + 1);
  }
});

test("no screen offers depth or free placement, and a piece placed freely before opens in its cell and saves", async ({ page }) => {
  const free = (z: number) => ({ free: { x: 1000 * z, y: 1000 * z, w: 5000, h: 5000, z } });
  await seed(page, rowsDoc([row([10000], 5000)], [builtin("filters", 0, 0, 1, 1, free(0)), builtin("gallery", 0, 0, 1, 1, free(1))]));
  const gallery = namedBlock(page, KEY, "Photo gallery");
  await expect(namedBlock(page, KEY, "Photo filters")).toBeVisible();
  await expect(gallery).toBeVisible();
  await select(page, gallery, "Photo gallery");
  const offered = /Bring .*forward|Send .*back$|Snap to grid|^Free$/i;
  await expect(page.getByRole("toolbar", { name: "Photo gallery tools" }).getByRole("button", { name: offered })).toHaveCount(0);
  await inspectorTab(page, "Layout");
  await expect(inspector(page).getByRole("button", { name: offered })).toHaveCount(0);
  const panel = await gridRow(page, 1);
  await expect(panel.getByRole("button", { name: offered })).toHaveCount(0);
  await expect(panel.getByRole("switch", { name: offered })).toHaveCount(0);
  await (await inspectorTab(page, "Layout")).getByRole("checkbox", { name: "Locked" }).check();
  await saveAndExit(page);
  await expect(editorBar(page)).toHaveCount(0);
  await expect(viewBlock(page, KEY, "filters")).toBeVisible();
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
});
