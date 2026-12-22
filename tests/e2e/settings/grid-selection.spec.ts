import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { addCard, editorBar, select, startEditing } from "../live-edit";
import { builtin, dragPoint, editBlock, editGrid, namedBlock, openGridPanel, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// On the real Worker and database, at 1280 × 800: the Grid panel shows the
// grid of whatever is selected, and dragging from an empty cell to another
// selects the cells between them.

const KEY = "inventory.photos";

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/photos");
  const doc = rowsDoc([row([5000, 5000], 1500), row([5000, 5000], 1500), row([5000, 5000], 1500)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]);
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload({ waitUntil: "networkidle" });
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
  await startEditing(page);
}
const heading = (panel: Locator) => panel.locator(".editor-grid-of");
// The tab's content, which scrolls inside the panel.
const gridTab = (panel: Locator) => panel.locator(".editor-grid-panel");
const mapRows = (panel: Locator) => panel.getByRole("button", { name: /^Row \d+ in the map$/ });
const cell = (page: Page, y: number, x: number) => editGrid(page, KEY).getByRole("button", { name: `Empty cell, row ${y}, column ${x}`, exact: true });
const pickedCells = (page: Page) => editGrid(page, KEY).locator('.layout-grid-cell[data-picked="true"]');
// Two cells' points on screen, both in view.
async function points(from: Locator, to: Locator) {
  await to.scrollIntoViewIfNeeded();
  const [a, b] = [(await from.boundingBox())!, (await to.boundingBox())!];
  return [{ x: a.x + 14, y: a.y + 14 }, { x: b.x + b.width - 14, y: b.y + b.height - 14 }];
}
async function dragAcross(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

test("selecting an organizer shows its own rows and columns under its name; an empty part of the page brings back the page's grid", async ({ page }) => {
  await seed(page);
  const panel = await openGridPanel(page);
  await expect(heading(panel)).toHaveText("Grid: Page grid");
  await expect(mapRows(panel)).toHaveCount(3);

  await addCard(page, "Card");
  const card = editGrid(page, KEY).locator('[data-block-id^="card"]').first();
  await expect(card).toHaveAttribute("data-selected", "true");
  const name = (await card.getAttribute("aria-label"))!.split(", row")[0];
  const inner = card.locator('[role="group"][data-grid-key^="card:"]').first();
  await openGridPanel(page);
  await expect(heading(panel)).toHaveText(`Grid: ${name}`);
  await expect(mapRows(panel)).toHaveCount(await inner.locator("> .grid-row").count());
  await expectNoCrowding(gridTab(panel));

  // Between two of the page's rows, near the left edge.
  const second = editGrid(page, KEY).locator("> .grid-row").nth(1);
  await second.scrollIntoViewIfNeeded();
  const [above, below] = [(await editGrid(page, KEY).locator("> .grid-row").first().boundingBox())!, (await second.boundingBox())!];
  await page.mouse.click(below.x + 16, (above.y + above.height + below.y) / 2);
  await expect(card).not.toHaveAttribute("data-selected", "true");
  await expect(heading(panel)).toHaveText("Grid: Page grid");
});

test("after Undo the Grid panel still shows the grid of what is selected", async ({ page }) => {
  await seed(page);
  await addCard(page, "Card");
  const card = editGrid(page, KEY).locator('[data-block-id^="card"]').first();
  const name = (await card.getAttribute("aria-label"))!.split(", row")[0];
  const panel = await openGridPanel(page);
  await expect(heading(panel)).toHaveText(`Grid: ${name}`);
  const rows = await mapRows(panel).count();
  await panel.getByRole("button", { name: "+ Add row" }).click();
  await expect(mapRows(panel)).toHaveCount(rows + 1);

  const undo = editorBar(page).getByRole("button", { name: /^Undo/ });
  await undo.click();
  await expect(mapRows(panel)).toHaveCount(rows);
  await expect(heading(panel)).toHaveText(`Grid: ${name}`);
  // Undoing the card itself leaves the page's grid.
  await undo.click();
  await expect(card).toHaveCount(0);
  await expect(heading(panel)).toHaveText("Grid: Page grid");
});

test("dragging across cells selects them, on the page and in the map, and Merge Cells makes them one until Undo", async ({ page }) => {
  await seed(page);
  const panel = await openGridPanel(page);
  const [from, to] = await points(cell(page, 2, 1), cell(page, 3, 2));
  await dragAcross(page, from, to);
  await expect(pickedCells(page)).toHaveCount(4);
  await expect(panel.getByText("4 cells selected.", { exact: true })).toBeVisible();
  await expectNoCrowding(gridTab(panel));
  await panel.getByRole("button", { name: "Merge Cells", exact: true }).click();
  await expect(editGrid(page, KEY).locator("[data-empty-cell]")).toHaveCount(1);
  await editorBar(page).getByRole("button", { name: /^Undo/ }).click();
  await expect(editGrid(page, KEY).locator("[data-empty-cell]")).toHaveCount(4);

  await page.keyboard.press("Escape");
  await expect(pickedCells(page)).toHaveCount(0);
  const map = panel.getByRole("region", { name: "Layout map" });
  const [first, last] = await points(map.getByRole("button", { name: "Empty cell, row 2, column 1" }), map.getByRole("button", { name: "Empty cell, row 2, column 2" }));
  await dragAcross(page, first, last);
  await expect(pickedCells(page)).toHaveCount(2);
  // Shift-click takes in the row below.
  await map.getByRole("button", { name: "Empty cell, row 3, column 2" }).click({ modifiers: ["Shift"] });
  await expect(pickedCells(page)).toHaveCount(4);
});

test("dragging a card by its handle moves the card and selects no cells", async ({ page }) => {
  await seed(page);
  const filters = namedBlock(page, KEY, "Photo filters");
  const tools = await select(page, filters, "Photo filters");
  const move = tools.getByRole("button", { name: "Move Photo filters" });
  // Takes the pointer (the toolbar lets presses through just after it shows).
  await move.hover();
  const handle = (await move.boundingBox())!;
  const target = (await cell(page, 2, 1).boundingBox())!;
  await dragAcross(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, { x: target.x + target.width / 2, y: target.y + target.height / 2 });
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /^Photo filters, row 2, column 1/);
  await expect(pickedCells(page)).toHaveCount(0);
  await expect((await openGridPanel(page)).getByText(/cells selected\./)).toHaveCount(0);

  // So does dragging it by its own body.
  const start = await dragPoint(filters);
  const back = (await cell(page, 1, 1).boundingBox())!;
  await dragAcross(page, start, { x: back.x + back.width / 2, y: back.y + back.height / 2 });
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /^Photo filters, row 1, column 1/);
  await expect(pickedCells(page)).toHaveCount(0);
});
