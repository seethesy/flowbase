import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { cardsOnPhone } from "../cards";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, seedLeads, seedRecords } from "../database";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { eq } from "drizzle-orm";
import { events, uiLayout } from "../../../worker/db/schema";
import { defaultBoxGrid } from "../../../shared/page-grid";
import {
  boxOf,
  builtin,
  cellBox,
  contentWidth,
  edit,
  editGrid,
  expectFills,
  expectInCell,
  expectRowsAtLeast,
  gridDoc,
  GAP,
  measure,
  putLayout,
  recordCard,
  row,
  rowsDoc,
  screenHeight,
  settled,
  share,
  stacked,
  stackRow,
  viewBlock,
  viewGrid,
} from "./page-grid-helpers";

// The page grid in view mode against the real Worker and database, version 5:
// each row has its own columns, shares of the content width at
// every viewport; each row is its height in px at least (a saved
// version 5 row converts at a 900 px reference screen); a stack holds short cards beside a tall one; empty
// cells keep their space and empty rows take none; a phone swipes through the cards in their order; absent blocks
// collapse their tracks; view mode has no editor chrome. Every card fills its
// whole cell, so a row that grows stretches every card in it.
// Record pages' grids span the full content width.

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
// Row 1 is 25% of the reference screen (225 px) with columns 25/75; row 2 is
// 70% (630 px) with one column.
const twoRows = rowsDoc([row([2500, 7500], 2500), row([10000], 7000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]);

async function seed(page: import("@playwright/test").Page, doc: unknown, path = PATH, key = KEY) {
  await page.goto(path);
  const result = await putLayout(page, key, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  // The page read its layout before the PUT.
  await page.reload();
  // An event's cards render once the event loads; measure rows only after that.
  if (key === "events.detail") await expect(viewBlock(page, key, "event-notes")).toBeVisible();
}
const rowOf = (page: import("@playwright/test").Page, key: string, id: string) =>
  viewBlock(page, key, id).evaluate((element) => Number(element.closest(".grid-row")?.getAttribute("data-row")));

for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 1024, height: 700 },
])
  test(`each row is its px height whatever the screen height and has its own column shares at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await seed(page, twoRows);
    const screen = await screenHeight(page);
    for (const pass of ["loaded", "reloaded"]) {
      if (pass === "reloaded") await page.reload();
      const grid = viewGrid(page, KEY);
      await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
      const m = await measure(grid);
      expectRowsAtLeast(m.rows, [25, 70], screen, pass);
      // Row 1 keeps 25/75; row 2 is one column.
      expect(Math.abs(share(m.rowCols[0], 0) - 0.25), pass).toBeLessThan(0.005);
      expect(m.rowCols[1], pass).toHaveLength(1);
      // Each block fills its cell.
      expectFills(await boxOf(viewBlock(page, KEY, "filters")), cellBox(m, { x: 0, y: 0, w: 1 }), `${pass} filters`);
      expectFills(await boxOf(viewBlock(page, KEY, "gallery")), cellBox(m, { x: 0, y: 1, w: 1 }), `${pass} list`);
      // No guides, labels or controls in view mode.
      await expect(page.locator(".layout-divider, .layout-grid-cell, .layout-line-guides, .layout-mini-toolbar")).toHaveCount(0);
      await expect(page.getByRole("toolbar", { name: "Page Layout" })).toHaveCount(0);
    }
  });

test("rows with different columns save and render exactly: 40/30/30 above 45/55, and a phone shows their cards in that order", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const doc = rowsDoc([row([4000, 3000, 3000], 4000), row([4500, 5500], 3000)], [
    // Row 2's second cell is left empty; the event's other cards join it
    // (the right column of the lowest row of columns).
    builtin("staff", 0, 0), builtin("event-notes", 1, 0), builtin("kitchen-menu", 2, 0), builtin("pull-list", 0, 1),
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, doc, `/#/events/${fallGala().id}`, "events.detail");
  await expect(viewBlock(page, "events.detail", "pull-list")).toBeVisible();
  const m = await measure(viewGrid(page, "events.detail"));
  const first = await rowOf(page, "events.detail", "staff");
  const second = await rowOf(page, "events.detail", "pull-list");
  expect(m.rowCols[first].map((_, k) => share(m.rowCols[first], k)).map((v) => Math.round(v * 100))).toEqual([40, 30, 30]);
  expect(m.rowCols[second].map((_, k) => share(m.rowCols[second], k)).map((v) => Math.round(v * 100))).toEqual([45, 55]);
  // Side by side, as authored.
  const [staffing, notes] = [await boxOf(viewBlock(page, "events.detail", "staff")), await boxOf(viewBlock(page, "events.detail", "event-notes"))];
  expect(Math.abs(staffing.y - notes.y)).toBeLessThanOrEqual(1);
  expect(notes.x).toBeGreaterThan(staffing.x + staffing.width);

  // On a phone the first row's cards share a carousel; Pull List, alone in its column, is plain.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await cardsOnPhone(page)).slice(0, 2)).toEqual([["staff", "event-notes", "kitchen-menu"], "pull-list"]);
});

test("a v4 block merged across two rows renders beside a stack of the two others, every block in place", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  // Version 4: Menu spans rows 1–2 on the left; Staffing and Notes sit
  // on the right, one above the other. The event's other cards join the empty
  // third row's right column, not the stack under Notes.
  const v4 = gridDoc([6000, 4000], [3000, 3000, 1000], [builtin("kitchen-menu", 0, 0, 1, 2), builtin("staff", 1, 0), builtin("event-notes", 1, 1)],
    [{ x: 0, y: 0, w: 1, h: 2 }]);
  await seed(page, v4, `/#/events/${fallGala().id}`, "events.detail");
  const [saved] = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "events.detail")));
  expect(saved.layout.version).toBe(8);
  await expect(viewBlock(page, "events.detail", "event-notes")).toBeVisible();
  const [menu, staffing, notes] = await Promise.all(["kitchen-menu", "staff", "event-notes"].map((id) => boxOf(viewBlock(page, "events.detail", id))));
  // Staffing above Notes on the right; the columns start level.
  // Menu is as tall as its own content, the merged rows' 60% at
  // least, not stretched to the bottom of Notes.
  expect(staffing.x).toBeGreaterThan(menu.x + menu.width);
  expect(Math.abs(staffing.x - notes.x)).toBeLessThanOrEqual(1);
  expect(notes.y).toBeGreaterThanOrEqual(staffing.y + staffing.height + GAP - 1);
  expect(Math.abs(menu.y - staffing.y)).toBeLessThanOrEqual(1);
  expect(menu.height).toBeGreaterThanOrEqual((await screenHeight(page)) * 0.6 - 1);
});

test("rows adding up to more than the screen make the page scroll; nothing is squeezed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, rowsDoc([row([10000], 8000), row([10000], 9000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]));
  const screen = await screenHeight(page);
  const m = await measure(viewGrid(page, KEY));
  expectRowsAtLeast(m.rows, [80, 90], screen);
  expect(await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)).toBe(true);
});

test("a block fills its merged area and a stack's cells; an empty cell keeps its space and an empty row takes none", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Row 1 (40%): List fills both columns. Row 2 (30%): empty. Row 3 (30%):
  // Filters in a stack's first row, beside an empty cell.
  const doc = rowsDoc([
    row([5000, 5000], 4000, { merges: [{ x: 0, w: 2 }] }),
    row([10000], 3000),
    row([5000, 5000], 3000, { stacks: [{ x: 0, w: 1, rows: [stackRow([10000], 1500), stackRow([10000], 1500)] }] }),
  ], [builtin("gallery", 0, 0, 2), stacked("filters", 2, 0, 0)]);
  await seed(page, doc);
  const screen = await screenHeight(page);
  const m = await measure(viewGrid(page, KEY));
  expectRowsAtLeast(m.rows, [40, 30], screen);
  expect(m.rowCols[1]).toHaveLength(2);
  expectFills(await boxOf(viewBlock(page, KEY, "gallery")), cellBox(m, { x: 0, y: 0, w: 2 }), "list");
  const filters = await boxOf(viewBlock(page, KEY, "filters"));
  const left = cellBox(m, { x: 0, y: 1, w: 1 });
  expect(Math.abs(filters.x - left.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(filters.width - left.width)).toBeLessThanOrEqual(1);
  expect(filters.height).toBeGreaterThanOrEqual(screen * 0.15 - 1);
});

test("a track whose only blocks are absent collapses; the other rows keep their heights", async ({ page, browser }) => {
  await seedRecords({ clients: [juniper()] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#/clients/${juniper().id}`);
  // Row 1: Account info. Row 2: Files, shown to Kitchen Leads only (absent for
  // Admins). Row 3: Contacts, for Admins only. Rows 360/180/360 px.
  const doc = rowsDoc([row([10000], 4000), row([10000], 2000), row([10000], 4000)], [
    builtin("client-facts", 0, 0),
    builtin("files", 0, 1, 1, 1, { visibleTo: ["kitchen_lead"] }),
    builtin("contacts", 0, 2, 1, 1, { visibleTo: ["admin"] }),
  ]);
  expect((await putLayout(page, "clients.detail", doc)).status).toBe(200);
  await page.reload();
  const grid = viewGrid(page, "clients.detail");
  await expect(viewBlock(page, "clients.detail", "client-facts")).toBeVisible();
  const screen = await screenHeight(page);
  // The hidden block's row collapses; 40% and 40% hold. The page's other cards
  // (At a glance, Events, Notes, Communications), missing from the saved
  // layout, take rows of their own at the bottom.
  const m = await measure(grid);
  expect(m.rows).toHaveLength(6);
  for (const id of ["client-facts", "contacts"])
    expect((await boxOf(viewBlock(page, "clients.detail", id))).height, id).toBeGreaterThanOrEqual(screen * 0.4 - 1);
  await expect(viewBlock(page, "clients.detail", "files")).toHaveCount(0);

  // A role the card is hidden from: its row collapses too.
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await other.goto(`/#/clients/${juniper().id}`);
  await expect(viewBlock(other, "clients.detail", "client-facts")).toBeVisible();
  await expect(viewBlock(other, "clients.detail", "contacts")).toHaveCount(0);
  expect((await measure(viewGrid(other, "clients.detail"))).rows).toHaveLength(5);
  await context.close();
});

// The grid spans the content area's full width, in view and edit
// mode (in edit mode the content area makes room for the editor's tool rail).
test("a client page's grid spans the full content width, in view and edit mode", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.setViewportSize({ width: 1440, height: 900 });
  const doc = rowsDoc([row([10000], 3000), row([10000], 3000), row([10000], 3000)],
    [builtin("client-facts", 0, 0), builtin("events", 0, 1), builtin("contacts", 0, 2)]);
  await seed(page, doc, `/#/clients/${juniper().id}`, "clients.detail");
  const width = await contentWidth(page);
  for (const id of ["client-facts", "contacts"]) {
    const block = viewBlock(page, "clients.detail", id);
    await expect(block).toBeVisible();
    expect(Math.abs((await boxOf(viewGrid(page, "clients.detail"))).width - width), id).toBeLessThanOrEqual(1);
    expect(Math.abs((await boxOf(block)).width - width), `${id} block`).toBeLessThanOrEqual(1);
  }
  await edit(page);
  const frame = await measure(editGrid(page, "clients.detail"));
  expect(Math.abs(frame.box.width - (await contentWidth(page)))).toBeLessThanOrEqual(1);
  // The authored rows, then the page's other cards (At a glance, Notes,
  // Communications and Files) in rows of their own at the bottom (a
  // one-column layout).
  expect(frame.rows).toHaveLength(7);
  expectRowsAtLeast(frame.rows.slice(0, 3), [30, 30, 30], await screenHeight(page), "edit");
});

test("lead and event pages' grids span the full content width", async ({ page }) => {
  // A lead has its own page, with its own grid.
  const picked = lead();
  await seedLeads([picked]);
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [path, key, id] of [
    [`/#/leads/${picked.id}`, "leads.detail", "details"],
    [`/#/events/${fallGala().id}`, "events.detail", "event-notes"],
  ] as const) {
    await seed(page, rowsDoc([row([10000], 4000)], [builtin(id, 0, 0)]), path, key);
    await expect(viewBlock(page, key, id)).toBeVisible();
    expect(Math.abs((await boxOf(viewGrid(page, key))).width - (await contentWidth(page))), key).toBeLessThanOrEqual(1);
  }
});

// A row's set height is a minimum in view mode. A card with more rows
// than fit grows, with no inner scroll, and pushes the next row down.
test("a card grows past its row height to fit its rows and pushes the next row down", async ({ page }) => {
  const admin = seedUsers[0];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/tasks");
  await browserDb(async (db) => {
    for (let index = 0; index < 10; index += 1)
      await createTask(db, null, taskInputSchema.parse({ title: `Synthetic task ${index + 1}`, assigneeIds: [admin.id], managerIds: [] }));
  });
  const doc = rowsDoc([row([10000], 1000), row([10000], 1000)], [builtin("my-tasks", 0, 0), builtin("overseeing", 0, 1)]);
  expect((await putLayout(page, "tasks.dashboard", doc)).status).toBe(200);
  await page.reload();
  const mine = viewBlock(page, "tasks.dashboard", "my-tasks");
  // All 10 rows show in full (the first page holds 25).
  await expect(mine.locator("tbody tr")).toHaveCount(10);
  const screen = await screenHeight(page);
  const first = await boxOf(mine);
  expect(first.height).toBeGreaterThan(screen * 0.1 + 2);
  expect(await mine.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
  const second = await boxOf(viewBlock(page, "tasks.dashboard", "overseeing"));
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height + GAP - 1);
});

// ---- every card fills its whole cell ---------------------------------------

test.describe("cards fill their cell, or keep their own height in a column", () => {
  const PAGE = "events.detail";
  const card = (page: import("@playwright/test").Page, id: string, key = PAGE) => viewBlock(page, key, id).locator("section.panel").first();
  // The event page's columns end level, the client page's don't.
  const CLIENT = "clients.detail";
  // Facts (many fields) beside a short card in one 20% row: Contacts, with one
  // contact, on the client page, or Menu (one line) on an event's. The page's other
  // cards join the right column of the lowest row of columns, the empty last row
  // here, so the short card's cell stays as authored.
  const clientFacts = recordCard("card-1", "Facts", ["name", "kind", "salespeople", "assignedSalespersonId", "notes", "createdAt", "updatedAt"], 0);
  const besideContacts = (extra: Partial<import("../../../shared/layout").LayoutBlock> = {}) =>
    rowsDoc([row([6000, 4000], 2000), row([10000], 4000), row([5000, 5000], 1000)], [clientFacts, builtin("contacts", 1, 0, 1, 1, extra), builtin("communications", 0, 1)]);
  const facts = recordCard("card-1", "Facts", ["title", "date", "client", "address", "eventType", "serviceType", "guestCount", "servingsCount", "arrivalTime", "dressCode"], 0);
  const besideMenu = rowsDoc([row([6000, 4000], 2000), row([10000], 4000), row([5000, 5000], 1000)], [facts, builtin("kitchen-menu", 1, 0), builtin("event-notes", 0, 1)]);
  test.beforeEach(async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    // With neither Food nor Drinks the Menu card is one line.
    await browserDb((db) => db.update(events).set({ cardTabs: { food: false, drinks: false } }));
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("Contacts beside Facts keeps its own height, level with it at the top", async ({ page }) => {
    await seed(page, besideContacts(), `/#/clients/${juniper().id}`, CLIENT);
    await expect(card(page, "contacts", CLIENT)).toBeVisible();
    await settled(viewBlock(page, CLIENT, "card-1"));
    const screen = await screenHeight(page);
    const y = await rowOf(page, CLIENT, "contacts");
    // A card in a column is as tall as its own content, the row's 20% at
    // least; the space under it is page background. The client's cards finish
    // loading after Contacts shows; measure the grid and Contacts together.
    await expect(async () => {
      const m = await measure(viewGrid(page, CLIENT));
      const contacts = await boxOf(viewBlock(page, CLIENT, "contacts"));
      const details = await boxOf(viewBlock(page, CLIENT, "card-1"));
      expect(m.rows[y]).toBeGreaterThan(900 * 0.2);
      expect(contacts.height).toBeLessThan(details.height - 20);
      expect(contacts.height).toBeGreaterThanOrEqual(screen * 0.2 - 1);
      expect(Math.abs(contacts.y - details.y)).toBeLessThanOrEqual(1);
      expectInCell(contacts, cellBox(m, { x: 1, y, w: 1 }), "contacts", screen * 0.2);
    }).toPass({ timeout: 10_000 });
  });

  // The short card fills the row's cell, as tall as Facts, and its card
  // (background, border, corners) covers the whole cell.
  async function expectAsTallAsFacts(page: import("@playwright/test").Page, id: string, key: string) {
    await expect(card(page, id, key)).toBeVisible();
    await settled(viewBlock(page, key, "card-1"));
    const y = await rowOf(page, key, id);
    // The page's cards finish loading after this one shows; measure once the
    // row and the block agree (a real gap still fails here).
    await expect.poll(async () => {
      const grid = await measure(viewGrid(page, key));
      return Math.abs((await boxOf(viewBlock(page, key, id))).height - grid.rows[y]);
    }).toBeLessThanOrEqual(1);
    const m = await measure(viewGrid(page, key));
    const details = await boxOf(viewBlock(page, key, "card-1"));
    const block = await boxOf(viewBlock(page, key, id));
    // The row grew to Facts; the short card stretched with it.
    expect(m.rows[y]).toBeGreaterThan(900 * 0.2);
    expectFills(block, cellBox(m, { x: 1, y, w: 1 }), `${id} block`);
    expect(Math.abs(block.height - details.height)).toBeLessThanOrEqual(1);
    const panel = await boxOf(card(page, id, key));
    expect(Math.abs(panel.height - block.height)).toBeLessThanOrEqual(2);
  }

  test("on the event page, whose columns end level, Menu beside Facts is as tall as Facts", async ({ page }) => {
    await seed(page, besideMenu, `/#/events/${fallGala().id}`, PAGE);
    await expectAsTallAsFacts(page, "kitchen-menu", PAGE);
  });

  test("a card with little content in a 40% row fills the whole 40%", async ({ page }) => {
    await seed(page, rowsDoc([row([10000], 4000)], [builtin("kitchen-menu", 0, 0)]), `/#/events/${fallGala().id}`, PAGE);
    await expect(card(page, "kitchen-menu")).toBeVisible();
    const screen = await screenHeight(page);
    const panel = await boxOf(card(page, "kitchen-menu"));
    expect(Math.abs(panel.height - screen * 0.4)).toBeLessThanOrEqual(2);
  });

  test("field boxes fill their cells: no gaps under short values", async ({ page }) => {
    // Field boxes show in view mode once the card's boxes are saved.
    const fields = ["name", "kind", "salespeople", "createdAt", "notes"];
    await seed(page, { ...rowsDoc([row([6000, 4000], 2000)], [builtin("client-facts", 0, 0), builtin("contacts", 1, 0)]), fieldBoxes: { "client-facts": defaultBoxGrid(fields) } },
      `/#/clients/${juniper().id}`, "clients.detail");
    const boxes = page.locator('[data-field-card="client-facts"] .layout-boxes').first();
    await expect(boxes).toBeVisible();
    const rows = await boxes.evaluate((grid) =>
      [...grid.children].filter((child) => child.classList.contains("grid-row")).map((line) => ({
        height: line.getBoundingClientRect().height,
        boxes: [...line.querySelectorAll(":scope > .layout-box")].map((box) => box.getBoundingClientRect().height),
      })));
    expect(rows.length).toBeGreaterThan(1);
    for (const [index, line] of rows.entries())
      for (const height of line.boxes) expect(Math.abs(height - line.height), `card row ${index + 1}`).toBeLessThanOrEqual(1);
  });

  test("with Fill the whole space on, Contacts is as tall as Facts, its card filling the cell", async ({ page }) => {
    await seed(page, besideContacts({ fill: true }), `/#/clients/${juniper().id}`, CLIENT);
    await expectAsTallAsFacts(page, "contacts", CLIENT);
  });

  test("folding one card leaves its neighbour full height and shows only the folded header", async ({ page }) => {
    await seed(page, besideMenu, `/#/events/${fallGala().id}`, PAGE);
    await expect(card(page, "kitchen-menu")).toBeVisible();
    await settled(viewBlock(page, PAGE, "card-1"));
    const before = await boxOf(viewBlock(page, PAGE, "card-1"));
    await viewBlock(page, PAGE, "kitchen-menu").getByRole("button", { name: /^Fold / }).first().click();
    await expect(viewBlock(page, PAGE, "kitchen-menu")).toHaveAttribute("data-folded", "true");
    const menu = await boxOf(viewBlock(page, PAGE, "kitchen-menu"));
    const details = await boxOf(viewBlock(page, PAGE, "card-1"));
    expect(Math.abs(details.height - before.height)).toBeLessThanOrEqual(1);
    expect(menu.height).toBeLessThan(details.height / 2);
    expect(Math.abs(menu.y - details.y)).toBeLessThanOrEqual(1);
  });
});
