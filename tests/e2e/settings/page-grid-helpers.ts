import { expect, type Locator, type Page } from "@playwright/test";
import { caughtUp, motionEnded } from "../settled";
import { pageLoaded } from "../loading";
import type { LayoutBlock, LayoutDocV4, LayoutDocV5 } from "../../../shared/layout";
import { convertV4, REFERENCE_SCREEN_PX, type GridRow } from "../../../shared/page-grid";
import { editorBar, openPanel, startEditing, saveAndExit, select } from "../live-edit";

// Page grid (versions 5 and 6) helpers
// for the specs in this folder: seeding a layout through the real API, entering and saving live
// edit, selecting elements, and measuring a grid's rows and boxes.

export const GAP = 12;

// A version 4 document: one set of columns for every row
// and merged regions, rows as % of the screen; card grids likewise. putLayout
// sends it as version 5 (convertV4, every row gets these columns, a
// region across rows becomes a stack beside it), which PUT /api/layout accepts
// and stores as version 6.
export const gridDoc = (
  cols: number[],
  rows: number[],
  blocks: LayoutBlock[],
  regions: LayoutDocV4["grid"]["regions"] = [],
): LayoutDocV4 => ({ version: 4, grid: { cols, rows, regions }, blocks, tables: {}, fieldBoxes: {} }) as LayoutDocV4;
// A version 5 row: its height (% of the screen, basis points) and its own
// columns. PUT stores it as version 6, the height in px at a 900 px screen,
// so 30% is 270 px.
export const row = (cols: number[], height: number, extra: Partial<GridRow> = {}): GridRow => ({ height, cols, merges: [], stacks: [], ...extra });
export const stackRow = (cols: number[], height: number) => ({ height, cols, merges: [] });
export const rowsDoc = (rows: GridRow[], blocks: LayoutBlock[]): LayoutDocV5 => ({ version: 5, grid: { rows }, blocks, tables: {}, fieldBoxes: {} });
// A version 5 height (basis points of the screen) as the px it is stored as.
export const px = (basis: number) => Math.round((basis * REFERENCE_SCREEN_PX) / 10000);
export const builtin = (id: string, x: number, y: number, w = 1, h = 1, extra: Partial<LayoutBlock> = {}) =>
  ({ kind: "builtin", id, x, y, w, h, ...extra }) as LayoutBlock;
// A built-in in sub-row `sub` of the stack at column `at` of row y.
export const stacked = (id: string, y: number, at: number, sub: number, x = 0, w = 1, extra: Partial<LayoutBlock> = {}) =>
  builtin(id, x, y, w, 1, { at, sub, ...extra });

// The event page saved as the code default draws it: At a glance across the
// top, a stack per column, then the marketing cards side by side and
// Financials across the page. `leave` are cards the layout never placed;
// `hide` are placed but hidden (no cell, as the editor's Hide leaves them).
export const eventLeftColumn = ["event-notes", "guest-restrictions", "kitchen-menu"];
export const eventRightColumn = ["staff", "pull-list"];
export const eventMarketingRow = ["poster", "canva-designs", "influencers"];
// `heights`: a card's height set by hand, in basis points of the 900 px
// screen (a column card's default is 2000, the others' 1500).
export function eventColumnsDoc({ leave = [], hide = [], heights = {} }: { leave?: string[]; hide?: string[]; heights?: Record<string, number> } = {}): LayoutDocV5 {
  const placed = (id: string) => !leave.includes(id) && !hide.includes(id);
  const left = eventLeftColumn.filter(placed);
  const right = eventRightColumn.filter(placed);
  const marketing = eventMarketingRow.filter(placed);
  const cols = marketing.map((_, index) => (index < marketing.length - 1 ? Math.floor(10000 / marketing.length) : 10000 - Math.floor(10000 / marketing.length) * (marketing.length - 1)));
  const financialsRow = marketing.length ? 3 : 2;
  const blocks = [
    builtin("at-a-glance", 0, 0),
    ...left.map((id, sub) => stacked(id, 1, 0, sub)),
    ...right.map((id, sub) => stacked(id, 1, 1, sub)),
    ...marketing.map((id, x) => builtin(id, x, 2)),
    ...(placed("financials") ? [builtin("financials", 0, financialsRow)] : []),
    ...hide.map((id) => builtin(id, 0, 0, 1, 1, { hidden: true })),
  ];
  return rowsDoc([
    row([10000], 1000),
    row([5000, 5000], 4000, { stacks: [
      { x: 0, w: 1, rows: left.map((id) => stackRow([10000], heights[id] ?? 2000)) },
      { x: 1, w: 1, rows: right.map((id) => stackRow([10000], heights[id] ?? 2000)) },
    ] }),
    ...(marketing.length ? [row(cols, 1500)] : []),
    ...(placed("financials") ? [row([10000], heights.financials ?? 1500)] : []),
  ], blocks);
}

// A Card of the page's own record, laid out as boxes: one row per field, in
// the order given. On a record page, Edit turns the boxes into inputs. Box ids
// are "field-1", "field-2", ...
export const recordCard = (id: string, title: string, fields: string[], y: number, h = 1) =>
  ({
    kind: "card", id, x: 0, y, w: 1, h,
    card: {
      title, source: { type: "record" }, limit: 1, filters: [],
      display: {
        type: "boxes",
        grid: { rows: fields.map(() => row([10000], 600)) },
        boxes: fields.map((field, index) => ({ id: `field-${index + 1}`, kind: "field", field, x: 0, y: index, w: 1, h: 1 })),
      },
    },
  }) as unknown as LayoutBlock;
// The event page's default with one such card ("card-1") in a row of its own
// under At a glance.
export function eventWithRecordCard(title: string, fields: string[]): LayoutDocV5 {
  const doc = eventColumnsDoc();
  const [glance, ...rest] = doc.grid.rows;
  return {
    ...doc,
    grid: { rows: [glance, row([10000], 3000), ...rest] },
    blocks: [...doc.blocks.map((block) => (block.y > 0 ? { ...block, y: block.y + 1 } : block)), recordCard("card-1", title, fields, 1)],
  };
}

// Opens an event whose page has such a card, and returns the card.
export async function openEventWithRecordCard(page: Page, eventId: string, title: string, fields: string[]) {
  await page.goto(`/#/events/${eventId}`);
  expect((await putLayout(page, "events.detail", eventWithRecordCard(title, fields))).status).toBe(200);
  await page.reload();
  const card = page.locator('[data-card-id="card-1"]').first();
  await expect(card).toBeVisible();
  return card;
}

// PUT /api/layout/:pageKey as the signed-in browser user.
export async function putLayout(page: Page, pageKey: string, doc: unknown, { asIs = false } = {}) {
  // PUT takes versions 5 and 6; a version 4 seed goes as version 5
  // unless sent as is.
  const layout = !asIs && (doc as { version?: number } | null)?.version === 4 ? convertV4(doc as LayoutDocV4) : doc;
  return page.evaluate(
    async ({ pageKey, layout }) => {
      const token = JSON.parse(localStorage.getItem("sb-test-auth-token") ?? "{}").access_token as string;
      const response = await fetch(`/api/layout/${pageKey}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(layout),
      });
      return { status: response.status, body: (await response.json().catch(() => null)) as unknown };
    },
    { pageKey, layout },
  );
}

export const edit = (page: Page) => startEditing(page);
export async function save(page: Page) {
  await saveAndExit(page);
}
// The page's own grid toolbar is drawn beside the page; a nested grid's stays in its cell.
export const toolbar = (page: Page, pageKey: string) =>
  page.locator(`[data-page-layout="${pageKey}"] > [role="toolbar"], .app-shell > [role="toolbar"][aria-label="Page Layout"]`).first();

// The grid element: the frame in edit mode, the grid itself in view mode.
// Reloads the page and waits for what it shows to be in: the saved layout of
// `pageKey`, drawn, and its cards' own data.
export async function reloadWithLayout(page: Page, pageKey: string) {
  const layout = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === `/api/layout/${encodeURIComponent(pageKey)}`);
  await page.reload();
  await layout;
  await caughtUp(page);
  await pageLoaded(page);
}

export const viewGrid = (page: Page, pageKey: string) => page.locator(`.page-grid[data-page-layout="${pageKey}"]`);
export const editGrid = (page: Page, pageKey: string) => page.locator(`[data-page-layout="${pageKey}"] > .page-grid-frame`);
// A block in view mode: in a row, or in a row's stack.
export const viewBlock = (page: Page, pageKey: string, id: string) =>
  viewGrid(page, pageKey).locator(`> .grid-line > [data-block-id="${id}"], > .grid-line > .grid-stack > .grid-subrow > [data-block-id="${id}"]`);
export const editBlock = (page: Page, pageKey: string, id: string) => page.locator(`[data-grid-key="page:${pageKey}"][data-block-id="${id}"]`);
// A block in edit mode by its name (its frame's label starts "<name>, row").
export const namedBlock = (page: Page, pageKey: string, name: string) =>
  page
    .locator(`[data-grid-key="page:${pageKey}"][data-block-id]`)
    .and(page.getByLabel(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, row \\d`)));
// Selects a block in edit mode; its mini toolbar.
export const selectBlock = (page: Page, pageKey: string, name: string) => select(page, namedBlock(page, pageKey, name), name);
// The page's own grid's guides, controls and dividers.
export const dividers = (grid: Locator) => grid.locator(".layout-divider");
// Gives the block's row a second column from the row's own bar (the block is
// then half width) and moves the block into it with the keyboard. The Grid
// panel would show the block's own grid, if it has one.
export async function halfWidthAndMove(page: Page, pageKey: string, name: string) {
  const item = namedBlock(page, pageKey, name);
  const label = (await item.getAttribute("aria-label")) ?? "";
  const rowNumber = Number(/, row (\d+)/.exec(label)?.[1] ?? "1");
  await pressFrame(item);
  const bar = editGrid(page, pageKey).locator(`> .grid-row[data-row="${rowNumber - 1}"] > .layout-line-guides`).getByRole("toolbar", { name: `Row ${rowNumber} Actions`, exact: true });
  await bar.getByRole("button", { name: "Add Column" }).hover();
  await bar.getByRole("menuitem", { name: "Right" }).click();
  // The page's own cell: a card's grid in it can have one in the same place.
  await expect(page.locator(`[data-empty-cell][data-grid-key="page:${pageKey}"]`)
    .and(page.getByRole("button", { name: `Empty cell, row ${rowNumber}, column 2`, exact: true }))).toBeVisible();
  await item.focus();
  // Space picks an organizer up (Enter steps inside it).
  await page.keyboard.press("Space");
  await expect(editorBar(page).getByRole("status")).toContainText(`Picked up ${name}`);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(namedBlock(page, pageKey, name)).toHaveAttribute("aria-label", new RegExp(`row ${rowNumber}, column 2`));
}
// The editor panel's Grid tab.
export const openGridPanel = (page: Page) => openPanel(page, "Grid");
// The Grid tab with row n active (its actions are the active row's;
// clicking the row in the layout map makes it active).
export async function gridRow(page: Page, n: number | string) {
  const panel = await openGridPanel(page);
  await panel.getByRole("button", { name: `Row ${n} in the Map`, exact: true }).click();
  return panel;
}

// Adds a column to row n from the Grid tab's row actions: beside its picked
// cell, else at the row's start or end.
export async function addColumn(page: Page, n: number | string, side: "Left" | "Right" = "Right") {
  const panel = await gridRow(page, n);
  const actions = panel.getByRole("group", { name: `Row ${n} Quick Actions`, exact: true });
  await actions.getByRole("button", { name: "Add Column" }).hover();
  await actions.getByRole("menuitem", { name: side }).click();
  return panel;
}

// Boxes are in page coordinates, so a grid taller than the viewport measures
// the same however far the page has scrolled.
export type Box = { x: number; y: number; width: number; height: number };
// The grid's box, each row's box, and each row's resolved column sizes in px.
// `rows` are the rows' heights and `cols` the first row's columns.
export async function measure(grid: Locator) {
  await grid.scrollIntoViewIfNeeded();
  return grid.evaluate((element) => {
    const px = (value: string) => value.split(" ").filter(Boolean).map((part) => parseFloat(part));
    const boxOf = (node: Element) => {
      const r = node.getBoundingClientRect();
      return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
    };
    const lines = [...element.children].filter((child) => child.classList.contains("grid-row"));
    const rowBoxes = lines.map(boxOf);
    const rowCols = lines.map((line) => px(getComputedStyle(line).gridTemplateColumns));
    return { box: boxOf(element), rowBoxes, rows: rowBoxes.map((r) => r.height), rowCols, cols: rowCols[0] ?? [] };
  });
}
// A cell (or merged area) of a row as a box, from a grid's measure.
export function cellBox(grid: Awaited<ReturnType<typeof measure>>, r: { x: number; y: number; w: number }): Box {
  const cols = grid.rowCols[r.y];
  const row = grid.rowBoxes[r.y];
  const offset = cols.slice(0, r.x).reduce((a, b) => a + b, 0) + GAP * r.x;
  return { x: row.x + offset, y: row.y, width: cols.slice(r.x, r.x + r.w).reduce((a, b) => a + b, 0) + GAP * (r.w - 1), height: row.height };
}
export async function boxOf(locator: Locator): Promise<Box> {
  await locator.scrollIntoViewIfNeeded();
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.x + window.scrollX, y: box.y + window.scrollY, width: box.width, height: box.height };
  });
}
// An element's box with its margin (a new card starts at Fit
// spacing, an 8 px margin inside its cell), in screen px at any editor zoom.
export async function marginBoxOf(locator: Locator): Promise<Box> {
  await locator.scrollIntoViewIfNeeded();
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const scale = (element as HTMLElement).offsetWidth ? box.width / (element as HTMLElement).offsetWidth : 1;
    const [top, right, bottom, left] = ["Top", "Right", "Bottom", "Left"].map((side) => (Number.parseFloat(style.getPropertyValue(`margin-${side.toLowerCase()}`)) || 0) * scale);
    return { x: box.x + window.scrollX - left, y: box.y + window.scrollY - top, width: box.width + left + right, height: box.height + top + bottom };
  });
}
// A page-coordinate box's centre in the viewport, for the mouse.
// Waits until a block's height holds still across two reads: a card's
// fields arrive after it shows, and its row grows to fit them.
export async function settled(locator: Locator) {
  let last = -1;
  await expect
    .poll(async () => {
      const height = (await boxOf(locator)).height;
      const still = Math.abs(height - last) < 0.5;
      last = height;
      return still;
    }, { intervals: [100, 200, 200, 400] })
    .toBe(true);
}
export async function centre(page: Page, box: Box) {
  const [x, y] = await page.evaluate(() => [window.scrollX, window.scrollY]);
  return { x: box.x + box.width / 2 - x, y: box.y + box.height / 2 - y };
}
// Two boxes within 1px on every edge.
export function expectSameBox(actual: Box, expected: Box, label: string) {
  for (const key of ["x", "y", "width", "height"] as const)
    expect(Math.abs(actual[key] - expected[key]), `${label} ${key}: ${actual[key]} vs ${expected[key]}`).toBeLessThanOrEqual(1);
}
// A view-mode block fills its whole cell, as tall as its row.
export const expectFills = (actual: Box, cell: Box, label: string) => expectSameBox(actual, cell, label);
// "Fill the whole space" off (rule): left, top and
// width are the cell's; it is its row's set height at least (`setHeight`) and
// grows only for its own content, so a row grown by a neighbour leaves it
// shorter than the cell.
export function expectInCell(actual: Box, cell: Box, label: string, setHeight = 0) {
  expectSameBox({ ...actual, height: cell.height }, cell, label);
  expect(actual.height, `${label} height ${actual.height} within ${cell.height}`).toBeLessThanOrEqual(cell.height + 1);
  expect(actual.height, `${label} height ${actual.height} at least ${setHeight}`).toBeGreaterThanOrEqual(setHeight - 1);
}
// The screen the specs' % rows are converted at: rows are px, a
// version 5 row's % of a 900 px screen, the same on every device. In live
// edit it is as drawn at the editor's zoom, so rows measured on
// screen compare with it.
export async function screenHeight(page: Page) {
  // The app shell (and its header, or the editor's top bar) must be on screen first.
  await expect(page.locator(".top-header, .editor-top-bar").first()).toBeVisible();
  const zoom = await page.evaluate(() =>
    document.body.classList.contains("workspace-editing")
      ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--page-zoom")) || 1
      : 1);
  return REFERENCE_SCREEN_PX * zoom;
}
// Each row within 1px of its percentage of the reference screen.
export function expectRowHeights(rows: number[], percents: number[], screen: number, label = "") {
  expect(rows, label).toHaveLength(percents.length);
  percents.forEach((percent, index) =>
    expect(Math.abs(rows[index] - (screen * percent) / 100), `${label} row ${index + 1}: ${rows[index]}px`).toBeLessThanOrEqual(1));
}
// View mode: each row is at least its height (% × 900 px);
// it grows to fit a card that doesn't fit.
export function expectRowsAtLeast(rows: number[], percents: number[], screen: number, label = "") {
  expect(rows, label).toHaveLength(percents.length);
  percents.forEach((percent, index) =>
    expect(rows[index], `${label} row ${index + 1}: ${rows[index]}px`).toBeGreaterThanOrEqual((screen * percent) / 100 - 1));
}
// Two boxes in the same columns (x and width within 1px).
export function expectSameColumns(actual: Box, expected: Box, label: string) {
  for (const key of ["x", "width"] as const)
    expect(Math.abs(actual[key] - expected[key]), `${label} ${key}: ${actual[key]} vs ${expected[key]}`).toBeLessThanOrEqual(1);
}
// The main area's content width: what a full-width page grid spans.
export async function contentWidth(page: Page) {
  return page.locator("main#main-content").evaluate((main) => {
    const style = getComputedStyle(main);
    return main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
}
// A track's share of the tracks' total size (gaps excluded).
export const share = (sizes: number[], index: number) => sizes[index] / sizes.reduce((a, b) => a + b, 0);

// A point on a grid element where a press drags the element itself: not on a
// control, an inner selectable part or a resize handle. The page is
// laid out at its reference width while editing, so an element's
// own controls can sit anywhere in its frame; this looks from its top right.
export async function dragPoint(frame: Locator) {
  await frame.scrollIntoViewIfNeeded();
  const point = await frame.evaluate((el) => {
    const skip = "input, textarea, select, button, a, [contenteditable='true'], [role='button'], [role='separator'], [role='menuitem'], label, [data-selectable], [data-handle]";
    const box = el.getBoundingClientRect();
    // A mini toolbar inside the frame lets presses through just after
    // it shows, so elementFromPoint misses it: its area is left out too.
    const tools = [...el.querySelectorAll(".layout-mini-toolbar")].map((tool) => tool.getBoundingClientRect());
    const free = (x: number, y: number) => {
      if (tools.some((r) => box.x + x >= r.left - 2 && box.x + x <= r.right + 2 && box.y + y >= r.top - 2 && box.y + y <= r.bottom + 2)) return false;
      const hit = document.elementFromPoint(box.x + x, box.y + y);
      if (!hit || !el.contains(hit)) return false;
      const inner = hit.closest(skip);
      return !inner || !el.contains(inner) || inner === el;
    };
    for (let y = 4; y < box.height - 4; y += 4) {
      for (let x = box.width - 22; x > 4; x -= 6) if (free(x, y)) return { x: box.x + x, y: box.y + y };
    }
    // An element its content fills (a table takes its own presses)
    // is still dragged by its frame's top edge.
    for (const d of [0.5, 1.5, 2.5, 3.5]) {
      // A pixel lower on the top edge: the open row bar ends flush on it.
      for (let x = box.width - 22; x > 16; x -= 6) if (free(x, d + 1)) return { x: box.x + x, y: box.y + d + 1 };
      for (let y = 16; y < box.height - 16; y += 6) {
        if (free(d, y)) return { x: box.x + d, y: box.y + y };
        if (free(box.width - d, y)) return { x: box.x + box.width - d, y: box.y + y };
      }
      for (let x = box.width - 22; x > 16; x -= 6) if (free(x, box.height - d)) return { x: box.x + x, y: box.y + box.height - d };
    }
    const seen = [4, 12, 24].map((y) => {
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + y);
      return hit ? `${hit.tagName.toLowerCase()}.${hit.className}${hit.closest("[data-selectable]") ? " in selectable" : ""}${el.contains(hit) ? "" : " (outside)"}` : "nothing";
    });
    return { miss: seen.join(" | ") };
  });
  if ("miss" in point) throw new Error(`No free spot to drag the element by: ${point.miss}`);
  return point;
}

// Presses an element's frame where the element itself takes the press (not a
// control or an inner selectable part), with Shift when asked.
export async function pressFrame(frame: Locator, shift = false) {
  const page = frame.page();
  // No clear spot (a small element its content fills): its corner, as before.
  const point = () => dragPoint(frame).catch(async () => {
    const box = (await frame.boundingBox())!;
    return { x: box.x + 3, y: box.y + 3 };
  });
  const at = await point();
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(at.x, at.y);
  if (shift) await page.keyboard.up("Shift");
  // An element in a nested grid takes a press per organizer around it. Each
  // press is read once the page has taken it and stopped moving, and the next
  // is aimed again: a card that is still loading can move or grow.
  const selected = async () => {
    await caughtUp(page);
    await motionEnded(page.locator("body"));
    return (await frame.getAttribute("data-selected")) === "true";
  };
  for (let more = 0; !shift && more < 3 && !(await selected()); more += 1) {
    const again = await point();
    await page.mouse.click(again.x, again.y);
  }
}
