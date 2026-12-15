import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { test, expect, type Page } from "../auth-fixture";
import type { Locator } from "@playwright/test";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { seedUsers } from "../../../worker/db/seed";
import {
  boxOf,
  builtin,
  cellBox,
  centre,
  edit,
  editBlock,
  editGrid,
  expectRowsAtLeast,
  GAP,
  measure,
  namedBlock,
  gridRow,
  openGridPanel,
  putLayout,
  row,
  rowsDoc,
  save,
  screenHeight,
  viewBlock,
  viewGrid,
} from "./page-grid-helpers";
import { editorBar, select } from "../live-edit";

// FLOW-458 against the real Worker and database: canvas editing and the Grid
// panel on the version 6 grid (FLOW-454, rows in px FLOW-528). Over each row
// its own columns' percentages with dividers that change only that row; at its
// left "Row N · <px>"; the Grid panel sets exact heights and columns, adds rows
// and columns, splits a cell into a stack and merges within a row; Show grid
// lines and Snap to grid last for the edit session (FLOW-536); elements move by
// drag or keyboard. Every edit applies at once (Undo takes it back, FLOW-455).
// FLOW-528: the active row is highlighted and has quick actions.
// The seeds are version 5 (rows as % of the screen); PUT stores them as px at
// a 900 px screen, so 25% is 225 px.

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
// Row n's guides: the .layout-line-guides element marked data-guides="n-1".
const lineGuides = (page: Page, n: number) => editGrid(page, KEY).locator(`.layout-line-guides[data-guides="${n - 1}"]`);
const rowLabel = (page: Page, n: number) => lineGuides(page, n).locator(".layout-row-label button");
const colLabels = (page: Page, n: number) => lineGuides(page, n).locator(".layout-col-label button");
const stored = async (key = KEY) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, key)))[0]?.layout as LayoutDoc);

async function seed(page: Page, doc: unknown, path = PATH, key = KEY) {
  await page.goto(path);
  const result = await putLayout(page, key, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload();
}
async function drag(page: Page, from: Locator, to: Locator) {
  await from.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = await boxOf(from);
  const [sx, sy] = await page.evaluate(() => [window.scrollX, window.scrollY]);
  // The frame's own edge, clear of the card's controls.
  const start = { x: box.x + 4 - sx, y: box.y + 4 - sy };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // Past the drag threshold, then bring the target on screen: a drop needs a
  // point in the window, and a tall row can put the target below it.
  await page.mouse.move(start.x + 20, start.y + 20, { steps: 4 });
  await to.scrollIntoViewIfNeeded();
  const end = await centre(page, await boxOf(to));
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("each row's guides show its own columns and its height in px, in live edit only (FLOW-528 AC2)", async ({ page }) => {
  await seed(page, rowsDoc([row([4000, 3000, 3000], 2500), row([4500, 5500], 7000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  await expect(page.locator(".layout-line-guides")).toHaveCount(0);
  await edit(page);
  await expect(colLabels(page, 1)).toHaveText(["40%", "30%", "30%"]);
  await expect(colLabels(page, 2)).toHaveText(["45%", "55%"]);
  await expect(rowLabel(page, 1)).toHaveText("Row 1 · 225");
  await expect(rowLabel(page, 2)).toHaveText("Row 2 · 630");
  // No "% of screen" anywhere in the editor; columns stay %.
  await openGridPanel(page);
  await expect(page.getByText(/% of (the )?screen/)).toHaveCount(0);
  // Empty cells are outlined with "+" to place an element.
  await expect(editGrid(page, KEY).getByRole("button", { name: "Add to row 1, column 2" })).toBeAttached();
  await expect(editGrid(page, KEY).getByRole("separator", { name: "Divider between column 1 and column 2 of row 1" })).toBeVisible();
});

test("dragging the divider between row 2's columns changes row 2 only (AC1)", async ({ page }) => {
  await seed(page, rowsDoc([row([5000, 5000], 3000), row([4000, 6000], 5000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  await edit(page);
  const divider = editGrid(page, KEY).getByRole("separator", { name: "Divider between column 1 and column 2 of row 2" });
  await divider.scrollIntoViewIfNeeded();
  const box = await boxOf(divider);
  const at = await centre(page, box);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 120, at.y, { steps: 6 });
  await page.mouse.up();
  await expect(colLabels(page, 2).first()).not.toHaveText("40%");
  await expect(colLabels(page, 1)).toHaveText(["50%", "50%"]);
  // The arrow keys move it in 1% steps.
  const before = Number((await colLabels(page, 2).first().textContent())!.replace("%", ""));
  await divider.focus();
  await divider.press("ArrowRight");
  await expect(colLabels(page, 2).first()).toHaveText(`${before + 1}%`);
  await save(page);
  const layout = await stored();
  expect(layout.version).toBe(8);
  expect(layout.grid.rows[0].cols).toEqual([5000, 5000]);
  expect(layout.grid.rows[1].cols[0]).toBe((before + 1) * 100);
});

test("row 1 set to 360 px and row 2 to 495 px in the Grid panel; the gutter shows the numbers (AC2)", async ({ page }) => {
  await seed(page, rowsDoc([row([10000], 2000), row([10000], 2000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  await edit(page);
  for (const [n, value] of [[1, "360"], [2, "495"]] as const) {
    const field = (await gridRow(page, n)).getByRole("textbox", { name: `Row ${n} height (px)` });
    await field.fill(value);
    await field.press("Enter");
  }
  await expect(rowLabel(page, 1)).toHaveText("Row 1 · 360");
  await expect(rowLabel(page, 2)).toHaveText("Row 2 · 495");
  // The exact px is one click from the canvas too.
  await rowLabel(page, 1).click();
  await expect(page.getByRole("textbox", { name: "Row 1 height (px)" }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await save(page);
  expect((await stored()).grid).toMatchObject({ rows: [{ height: 360 }, { height: 495 }] });
  expectRowsAtLeast((await measure(viewGrid(page, KEY))).rows, [40, 55], await screenHeight(page));
});

test("a cell split into a stack of two holds two cards beside one tall card (AC3)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const key = "events.detail";
  // FLOW-849: the event's other cards join the right column of the lowest row
  // of columns: the empty second row, so Client's cell stays a plain cell.
  await seed(page, rowsDoc([row([6000, 4000], 4000), row([5000, 5000], 1000)], [builtin("event-details", 0, 0), builtin("client", 1, 0)]), `/#/events/${fallGala().id}`, key);
  await edit(page);
  // Read Client's row once the event's cards have loaded.
  await expect(editBlock(page, key, "client")).toBeVisible();
  // Selecting a card points the Grid panel at the page's grid (the page also
  // has card grids).
  const clientFrame = editBlock(page, key, "client");
  const rowNumber = Number(/row (\d+)/.exec((await clientFrame.getAttribute("aria-label")) ?? "")?.[1]);
  await clientFrame.focus();
  const panel = await openGridPanel(page);
  await expect(panel.getByText("Grid: Page grid", { exact: true })).toBeVisible();
  await choose(panel.getByRole("combobox", { name: `Split a cell of row ${rowNumber} into a stack` }), { label: "Column 2" });
  await expect(editorBar(page).getByRole("status")).toContainText(`Split row ${rowNumber}, column 2 into a stack of 2 rows`);
  // Notes goes into the stack's second row by drag.
  const target = editGrid(page, key).getByRole("button", { name: `Empty cell, row ${rowNumber}, stack row 2, column 1` });
  await drag(page, namedBlock(page, key, "Notes"), target);
  await expect(editBlock(page, key, "event-notes")).toHaveAttribute("aria-label", new RegExp(`^Notes, row ${rowNumber}, stack row 2, column 1`));
  await save(page);
  await expect(viewBlock(page, key, "event-notes")).toBeVisible();
  const [details, client, notes] = await Promise.all(["event-details", "client", "event-notes"].map((id) => boxOf(viewBlock(page, key, id))));
  expect(client.x).toBeGreaterThan(details.x + details.width);
  expect(Math.abs(notes.x - client.x)).toBeLessThanOrEqual(1);
  expect(notes.y).toBeGreaterThanOrEqual(client.y + client.height + GAP - 1);
  // FLOW-850 R6: the columns start level; each card is as tall as its own
  // content, not stretched to the other column's bottom.
  expect(Math.abs(details.y - client.y)).toBeLessThanOrEqual(1);
});

test("Show grid lines off hides the guides but keeps the selection outline; both toggles last for the session (AC4, FLOW-536)", async ({ page }) => {
  await seed(page, rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]));
  await edit(page);
  const panel = await openGridPanel(page);
  await panel.getByRole("switch", { name: "Show grid lines" }).uncheck();
  await panel.getByRole("switch", { name: "Snap to grid" }).uncheck();
  await expect(page.locator(".layout-line-guides")).toHaveCount(0);
  await select(page, namedBlock(page, KEY, "Photo gallery"), "Photo gallery");
  const list = editBlock(page, KEY, "gallery");
  await expect(list).toHaveAttribute("data-selected", "true");
  expect(await list.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
  // FLOW-536: the next edit session opens in the default view, guides on.
  await page.reload();
  await edit(page);
  const again = await openGridPanel(page);
  await expect(again.getByRole("switch", { name: "Show grid lines" })).toBeChecked();
  await expect(again.getByRole("switch", { name: "Snap to grid" })).toBeChecked();
  await expect(page.locator(".layout-line-guides").first()).toBeAttached();
});

test("a card moves with the keyboard only: Space picks up (FLOW-578), an arrow key moves, Enter drops (AC5)", async ({ page }) => {
  await seed(page, rowsDoc([row([5000, 5000], 3000), row([10000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]));
  await edit(page);
  const filters = namedBlock(page, KEY, "Photo filters");
  await filters.focus();
  await filters.press("Space");
  await expect(editorBar(page).getByRole("status")).toContainText("Picked up Photo filters");
  await filters.press("ArrowRight");
  await expect(editBlock(page, KEY, "gallery")).toHaveAttribute("data-drop-target", "ok");
  await filters.press("Enter");
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /^Photo filters, row 1, column 2/);
  // FLOW-591: a taken cell no longer swaps; Photo gallery moves down into a new row 2.
  await expect(editBlock(page, KEY, "gallery")).toHaveAttribute("aria-label", /^Photo gallery, row 2, column 2/);
  // Esc cancels a pick-up with no change.
  await filters.press("Space");
  await filters.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /^Photo filters, row 1, column 2/);
  await save(page);
  const m = await measure(viewGrid(page, KEY));
  const filtersBox = await boxOf(viewBlock(page, KEY, "filters"));
  expect(Math.abs(filtersBox.x - cellBox(m, { x: 1, y: 0, w: 1 }).x)).toBeLessThanOrEqual(1);
});

test("a cell's + adds a Card there; a refused edit says why without a preview step", async ({ page }) => {
  await seed(page, rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 0, 0, 1, 1, { hidden: true })]));
  await edit(page);
  await editGrid(page, KEY).getByRole("button", { name: "Add to row 1, column 2" }).click();
  await page.getByRole("menu", { name: "Add to row 1, column 2" }).getByRole("menuitem", { name: "Card" }).click();
  // FLOW-580, FLOW-581: content sits in a Card, so the cell's + offers organizers.
  await expect(editGrid(page, KEY).locator('[data-block-id^="card"]')).toHaveAttribute("aria-label", /row 1, column 2/);
  // No Apply step anywhere; a refused removal says why.
  const panel = await openGridPanel(page);
  await panel.getByRole("button", { name: "Remove row 1" }).click();
  await expect(editorBar(page).getByRole("status")).toContainText("A grid keeps at least one row.");
  await expect(page.getByRole("button", { name: "Apply", exact: true })).toHaveCount(0);
});

test("a saved version 2 layout opens converted, the first Save writes version 8, and older PUTs are refused (FLOW-454, FLOW-528)", async ({ page }) => {
  await browserDb((db) =>
    db.insert(uiLayout).values({
      pageKey: KEY,
      updatedBy: seedUsers[0].id,
      layout: {
        version: 2,
        grid: { cols: [10000], rows: [3000, 7000], regions: [] },
        blocks: [
          { kind: "builtin", id: "filters", x: 0, y: 0, w: 1, h: 1 },
          { kind: "builtin", id: "gallery", x: 0, y: 1, w: 1, h: 1 },
        ],
        tables: {},
        fieldBoxes: {},
      },
    }),
  );
  await page.goto(PATH);
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
  expectRowsAtLeast((await measure(viewGrid(page, KEY))).rows, [30, 70], await screenHeight(page), "converted");
  await edit(page);
  await expect(rowLabel(page, 1)).toHaveText("Row 1 · 270");
  const panel = await openGridPanel(page);
  const field = panel.getByRole("textbox", { name: "Row 1 height (px)" });
  await field.fill("225");
  await field.press("Enter");
  await save(page);
  expect(await stored()).toMatchObject({ version: 8, grid: { rows: [{ height: 225, cols: [10000] }, { height: 630, cols: [10000] }] } });
  for (const version of [1, 2, 3, 4])
    expect((await putLayout(page, KEY, { version, grid: { cols: [10000], rows: [10000], regions: [] }, blocks: [], tables: {}, fieldBoxes: {} }, { asIs: true })).status).toBe(400);
});

test("a version 5 row of 40% renders at least 360 px whatever the window's height (FLOW-528 AC1)", async ({ page }) => {
  await seed(page, rowsDoc([row([10000], 4000), row([10000], 2000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  for (const height of [700, 1200]) {
    await page.setViewportSize({ width: 1440, height });
    await page.reload();
    await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
    const { rows } = await measure(viewGrid(page, KEY));
    expect(rows[0], `${height}px window`).toBeGreaterThanOrEqual(359);
    expect(rows[1], `${height}px window`).toBeGreaterThanOrEqual(179);
  }
  expect((await stored()).grid.rows.map((r) => r.height)).toEqual([360, 180]);
});

test("the row under the pointer or holding the selection is outlined and the others fade (FLOW-528 AC3)", async ({ page }) => {
  await seed(page, rowsDoc([row([10000], 2500), row([10000], 2500)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  await edit(page);
  const opacity = (n: number) => lineGuides(page, n).evaluate((element) => Number(getComputedStyle(element).opacity));
  const outline = (n: number) => lineGuides(page, n).evaluate((element) => getComputedStyle(element).outlineStyle);
  await namedBlock(page, KEY, "Photo filters").hover();
  await expect.poll(() => outline(1)).toBe("solid");
  await expect.poll(() => opacity(2)).toBeLessThan(0.6);
  await expect(page.getByRole("toolbar", { name: "Row 1 actions" })).toBeVisible();
  // Selecting List makes row 2 the active row, with the pointer away from the grid.
  await select(page, namedBlock(page, KEY, "Photo gallery"), "Photo gallery");
  await page.mouse.move(2, 2);
  await expect(lineGuides(page, 2)).toHaveAttribute("data-active-row", "true");
  await expect.poll(() => outline(2)).toBe("solid");
  await expect.poll(() => opacity(1)).toBeLessThan(0.6);
  await expect(page.getByRole("toolbar", { name: "Row 2 actions" })).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Row 1 actions" })).toBeHidden();
});

test("the active row's quick actions add a row, even its columns and refuse to delete a row with elements (FLOW-528 AC4)", async ({ page }) => {
  await seed(page, rowsDoc([row([7000, 3000], 2500), row([10000], 2500)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  await edit(page);
  await select(page, namedBlock(page, KEY, "Photo filters"), "Photo filters");
  const bar = page.getByRole("toolbar", { name: "Row 1 actions" });
  await bar.getByRole("button", { name: "Equal columns" }).click();
  await expect(colLabels(page, 1)).toHaveText(["50%", "50%"]);
  await bar.getByRole("button", { name: "+ Row below" }).click();
  await expect(editorBar(page).getByRole("status")).toContainText("180 px tall");
  await expect(editGrid(page, KEY).locator(".layout-line-guides:not(.is-sub)")).toHaveCount(3);
  // The new row is empty, with row 1's columns.
  await expect(colLabels(page, 2)).toHaveText(["50%", "50%"]);
  await bar.getByRole("button", { name: "Delete row" }).click();
  await expect(editorBar(page).getByRole("status")).toContainText("Move Photo filters out of row 1 first.");
  // The same actions are in the Grid panel.
  const panel = await gridRow(page, 2);
  await expect(panel.getByRole("group", { name: "Row 2 quick actions" }).getByRole("button", { name: "Fit content" })).toBeVisible();
  await save(page);
  const layout = await stored();
  expect(layout.grid.rows.map((r) => [r.height, r.cols])).toEqual([[225, [5000, 5000]], [180, [5000, 5000]], [225, [10000]]]);
});
