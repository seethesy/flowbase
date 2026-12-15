import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { juniper } from "../fixtures";
import { uiLayout } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import {
  boxOf,
  marginBoxOf,
  cellBox,
  edit,
  editBlock,
  editGrid,
  expectFills,
  expectRowsAtLeast,
  expectSameBox,
  GAP,
  measure,
  gridRow,
  openGridPanel,
  pressFrame,
  save,
  screenHeight,
  selectBlock,
  viewBlock,
  viewGrid,
} from "./page-grid-helpers";
import { cancelEditing, editorBar, inspector, inspectorTab, openPanel, resetPage, setCardHeading } from "../live-edit";

// FLOW-322 on the version 5 grid (FLOW-454): end-to-end proof, on the real
// Worker and database, that a grid authored in the editor keeps its
// proportions at two viewports (each row its own column shares of the width
// and its height in px, FLOW-528), survives a reload, looks
// the same in edit and view, and that layouts saved before carry over.
// Synthetic fixtures only (ADR-27).

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
const viewports = [
  { width: 1920, height: 1080 },
  { width: 1024, height: 700 },
];
const exact = async (page: Page, name: string, value: string) => {
  const input = (await gridRow(page, /^Row (\d+)/.exec(name)![1])).getByRole("textbox", { name });
  await input.fill(value);
  await input.press("Enter");
  await expect(input).toHaveValue(value);
};
const emptyCell = (page: Page, y: number, x: number) => editGrid(page, KEY).getByRole("button", { name: `Empty cell, row ${y + 1}, column ${x + 1}` });

// Row 1: Filters (40%) | empty cell (60%), 270 px. Row 2: List
// across both columns of its own. Row 3: an empty row.
async function author(page: Page) {
  await page.goto(PATH);
  await edit(page);
  const panel = await openGridPanel(page);
  await panel.getByRole("button", { name: "Add a column to row 1" }).click();
  await (await gridRow(page, 2)).getByRole("button", { name: "Add a column to row 2" }).click();
  await panel.getByRole("button", { name: "+ Add row" }).click();
  // Pick List's cell and the empty one beside it, then Merge.
  await pressFrame(editBlock(page, KEY, "gallery"));
  await emptyCell(page, 1, 1).click({ modifiers: ["Shift"] });
  // Selecting List showed the dock's Inspector tab; the Grid panel's comes back (FLOW-486).
  await openGridPanel(page);
  await panel.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(editorBar(page).getByRole("status")).toHaveText("Merge row 2, columns 1–2; Photo gallery fills it.");
  await exact(page, "Row 1 height (px)", "270");
  await exact(page, "Row 1, column 1 width (%)", "40");
  await save(page);
}

test("an authored grid keeps its shares, merged area, empty cell and empty row at two viewports, in view and edit alike (AC1, AC2)", async ({ page }) => {
  await page.setViewportSize(viewports[0]);
  await author(page);
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.reload();
    const label = `${viewport.width}×${viewport.height}`;
    const grid = viewGrid(page, KEY);
    await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
    const view = await measure(grid);
    // Rows: 30% as typed, 50% (Photo gallery's code height), and a new 20% row.
    expectRowsAtLeast(view.rows, [30, 50, 20], await screenHeight(page), label);
    expect(Math.abs(view.rowCols[0][0] - (view.box.width - 12) * 0.4), `${label} column 1`).toBeLessThanOrEqual(1);
    expectFills(await boxOf(viewBlock(page, KEY, "filters")), cellBox(view, { x: 0, y: 0, w: 1 }), `${label} filters`);
    expectFills(await boxOf(viewBlock(page, KEY, "gallery")), cellBox(view, { x: 0, y: 1, w: 2 }), `${label} list`);

    await edit(page);
    const frame = await measure(editGrid(page, KEY));
    // Edit mode draws what view mode shows, in the editor's content area.
    expect(frame.rowCols.map((cols) => cols.length)).toEqual(view.rowCols.map((cols) => cols.length));
    expect(Math.abs(frame.rowCols[0][0] / (frame.rowCols[0][0] + frame.rowCols[0][1]) - 0.4), label).toBeLessThan(0.005);
    await expect(emptyCell(page, 0, 1)).toBeVisible();
    await expect(editGrid(page, KEY).getByRole("button", { name: "Empty cell, row 3, column 1" })).toBeVisible();
    await cancelEditing(page);
  }
});

test("Inventory › Photos: a card added in a new row below Photo gallery starts at its boundary at both viewports after save and reload (AC3)", async ({ page }) => {
  await page.setViewportSize(viewports[0]);
  await page.goto(PATH);
  await edit(page);
  const panel = await openGridPanel(page);
  await panel.getByRole("button", { name: "+ Add row" }).click();
  // FLOW-465: the Add panel's Table tile (FLOW-580), then a cell.
  await (await openPanel(page, "Add")).getByRole("button", { name: "Table", exact: true }).click();
  const cell = editGrid(page, KEY).getByRole("button", { name: "Place here: Empty cell, row 3, column 1" });
  const previewed = await boxOf(cell);
  await cell.click();
  // FLOW-459: the card is placed at once and its Content tab opens.
  const builder = inspector(page).getByRole("group", { name: "Card content" });
  await setCardHeading(builder, "Below the list");
  await builder.getByRole("checkbox", { name: /^Show / }).first().check();
  expect(Math.abs((await marginBoxOf(editGrid(page, KEY).locator("[data-block-id^=card-]"))).y - previewed.y)).toBeLessThanOrEqual(1);
  await save(page);
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.reload();
    const grid = viewGrid(page, KEY);
    const card = grid.locator("[data-block-id^=card-]");
    await expect(card).toBeVisible();
    const m = await measure(grid);
    const label = `${viewport.width}×${viewport.height}`;
    // The card's margin box (a new card starts at Fit spacing, FLOW-534) fills the cell.
    expectSameBox(await marginBoxOf(card), cellBox(m, { x: 0, y: 2, w: 1 }), `${label} card`);
    const list = await boxOf(viewBlock(page, KEY, "gallery"));
    expect(Math.abs((await marginBoxOf(card)).y - (list.y + list.height + GAP)), label).toBeLessThanOrEqual(1);
    expectRowsAtLeast(m.rows, [10, 50, 20], await screenHeight(page), label);
  }
});

test("layouts saved before the page grid convert, keep hidden and deleted items, save as version 7 and reset (AC4, FLOW-390, FLOW-454)", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  const deleted = { at: "2026-11-24T10:00:00.000Z", by: seedUsers[0].id, name: "Working Staff" };
  await browserDb((db) =>
    db.insert(uiLayout).values([
      {
        pageKey: "inventory.photos",
        updatedBy: seedUsers[0].id,
        layout: { version: 1, blocks: [{ kind: "builtin", id: "filters", x: 0, y: 0, w: 12, h: 3 }, { kind: "builtin", id: "gallery", x: 0, y: 3, w: 12, h: 24 }], tables: {}, fieldBoxes: {} },
      },
      {
        pageKey: "dashboard.home",
        updatedBy: seedUsers[0].id,
        layout: {
          version: 1,
          blocks: [
            { kind: "builtin", id: "my-leads", x: 0, y: 0, w: 6, h: 12 },
            { kind: "builtin", id: "my-tasks", x: 6, y: 0, w: 6, h: 12, hidden: true },
            { kind: "builtin", id: "upcoming-events", x: 0, y: 12, w: 6, h: 12 },
            { kind: "builtin", id: "working-staff", x: 6, y: 12, w: 6, h: 12, deleted },
            { kind: "builtin", id: "all-tasks", x: 0, y: 24, w: 6, h: 12 },
            { kind: "text", id: "note-1", variant: "note", text: "Migrated note", x: 6, y: 24, w: 6, h: 4 },
            {
              kind: "card",
              id: "card-1",
              x: 6,
              y: 28,
              w: 6,
              h: 8,
              card: { title: "Migrated card", source: { type: "list", list: "events" }, filters: [], limit: 5, display: { type: "table", columns: [{ key: "title" }] } },
            },
          ],
          tables: {},
          fieldBoxes: {},
        },
      },
      {
        pageKey: "clients.detail",
        updatedBy: seedUsers[0].id,
        layout: {
          version: 1,
          blocks: [
            { kind: "builtin", id: "client-facts", x: 0, y: 0, w: 6, h: 12 },
            { kind: "builtin", id: "events", x: 6, y: 0, w: 6, h: 12 },
            { kind: "builtin", id: "contacts", x: 0, y: 12, w: 12, h: 12 },
            { kind: "builtin", id: "files", x: 0, y: 24, w: 12, h: 12 },
          ],
          tables: {},
          fieldBoxes: {},
        },
      },
    ]),
  );
  const stored = async (pageKey: string) =>
    browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout);
  await page.setViewportSize(viewports[0]);

  // Inventory › Photos: rows 11.11% and 88.89% of the screen height, read as 100 and 800 px (FLOW-528).
  await page.goto(PATH);
  let m = await measure(viewGrid(page, KEY));
  expectRowsAtLeast(m.rows, [11.11, 88.89], await screenHeight(page));
  await edit(page);
  await expect((await openGridPanel(page)).getByRole("textbox", { name: "Row 1 height (px)" })).toHaveValue("100");
  await selectBlock(page, KEY, "Photo filters");
  await (await inspectorTab(page, "Layout")).getByRole("checkbox", { name: "Show on phones" }).click();
  await save(page);
  expect((await stored(KEY))?.version).toBe(8);

  // Dashboard: same arrangement, hidden and deleted items in their trays and
  // back in their places on restore; saves as version 4; Reset goes native.
  await page.goto("/#/");
  const dash = viewGrid(page, "dashboard.home");
  await expect(dash.getByText("Migrated note")).toBeVisible();
  await expect(dash.getByRole("heading", { name: "Migrated card" })).toBeVisible();
  m = await measure(dash);
  expect(m.cols).toHaveLength(2);
  expectSameBox(await boxOf(viewBlock(page, "dashboard.home", "upcoming-events")), cellBox(m, { x: 0, y: 1, w: 1 }), "upcoming events");
  await edit(page);
  // FLOW-466: the Deleted panel's Hidden and Deleted lists.
  const trash = await openPanel(page, "Deleted");
  await expect(trash.getByRole("heading", { name: "Hidden (1)", exact: true })).toBeVisible();
  await trash.getByRole("list", { name: "Deleted on this page" }).getByRole("button", { name: /^Restore / }).click();
  await expect(trash.getByRole("heading", { name: "Deleted (0)", exact: true })).toBeVisible();
  await trash.getByRole("list", { name: "Hidden on this page" }).getByRole("button", { name: /^Show / }).click();
  await save(page);
  m = await measure(dash);
  expectSameBox(await boxOf(viewBlock(page, "dashboard.home", "my-tasks")), cellBox(m, { x: 1, y: 0, w: 1 }), "my tasks restored");
  expectSameBox(await boxOf(viewBlock(page, "dashboard.home", "working-staff")), cellBox(m, { x: 1, y: 1, w: 1 }), "working staff restored");
  expect((await stored("dashboard.home"))?.version).toBe(8);
  await edit(page);
  await resetPage(page);
  await save(page);
  await expect(dash).toHaveCount(0);
  expect(await stored("dashboard.home")).toBeUndefined();

  // A client: one page of cards (FLOW-372); every block keeps its place.
  await page.goto(`/#/clients/${juniper().id}`);
  const client = viewGrid(page, "clients.detail");
  await expect(viewBlock(page, "clients.detail", "client-facts")).toBeVisible();
  m = await measure(client);
  // The saved three rows. At a glance and Communications, which the old
  // layout didn't have, join its row of columns at the foot of the right
  // column, under Events (FLOW-849).
  expect(m.rows).toHaveLength(3);
  expect(m.rowCols[0]).toHaveLength(2);
  const [facts, events, glance] = await Promise.all(["client-facts", "events", "at-a-glance"].map((id) => boxOf(viewBlock(page, "clients.detail", id))));
  expect(Math.abs(events.y - facts.y)).toBeLessThanOrEqual(1);
  expect(events.x).toBeGreaterThan(facts.x + facts.width);
  expect(Math.abs(glance.x - events.x)).toBeLessThanOrEqual(1);
  expect(glance.y).toBeGreaterThanOrEqual(events.y + events.height - 1);
  await expect(viewBlock(page, "clients.detail", "files")).toBeVisible();
  await edit(page);
  await selectBlock(page, "clients.detail", "Files");
  await (await inspectorTab(page, "Layout")).getByRole("checkbox", { name: "Show on phones" }).click();
  await save(page);
  const client2 = await stored("clients.detail");
  expect(client2?.version).toBe(8);
  expect(client2?.blocks.map((block) => block.id)).toEqual(expect.arrayContaining(["client-facts", "contacts", "files", "events"]));
});
