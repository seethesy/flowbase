import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import type { Locator } from "@playwright/test";
import { addColumn, boxOf, builtin, edit, editBlock, eventColumnsDoc, gridDoc, openGridPanel, putLayout, recordCard, row, rowsDoc, save, screenHeight, selectBlock, viewBlock, type Box } from "./page-grid-helpers";
import { uiLayout, vendors } from "../../../worker/db/schema";
import { editorBar, phoneToggle, select, inspector, inspectorTab } from "../live-edit";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { defaultBoxGrid } from "../../../shared/page-grid";
import { cancelEvent, editEvent, saveEvent } from "../event-page";

// On the real Worker and database:
// - a card fills its cell, as
//   tall as its row's tallest card; field boxes never overlap, clip their
//   values or sit under the edit controls;
// - card boxes on the card's own version 5 grid (each
//   card row its own columns, merge within a row, stacks, exact cells,
//   keyboard), older boxes converting, phones keeping columns;
// - record Edit mode turns each shown field box into its input where
//   it shows, and saves edits from two cards in one request;
// - record-list cards have a pencil; a built-in card
//   lists its parts.

// Sees every event, without layout.edit.
const manager = seedUsers.find((user) => user.role === "sales_manager")!;
const PAGE_KEY = "events.detail";
// The vendor page's Ordering facts is a field card with fields of every kind.
const VENDOR_KEY = "vendors.detail";
const vendorId = "f0000000-0000-4000-8000-0000000000e7";

const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
const inside = (inner: Box, outer: Box) =>
  inner.x >= outer.x - 1 && inner.y >= outer.y - 1 && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1;
const boxes = async (locator: Locator) => Promise.all((await locator.all()).map(boxOf));
// Every match's box at one moment, in viewport coordinates: the editor may sit
// in a scrolling cell, so boxes are measured without scrolling between them.
const rects = (locator: Locator): Promise<(Box & { name: string })[]> =>
  locator.evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect();
    const frame = element.closest("[data-box-id]")?.getAttribute("data-box-id") ?? "";
    return { x: box.x, y: box.y, width: box.width, height: box.height, name: `${element.className} ${element.getAttribute("aria-label") ?? ""} ${frame}` };
  }));

// Version 3 boxes like a reported record page: pixel tops and heights on 12
// columns, some overlapping and too short for their values. A version 4
// layout may still carry them; they convert on save and read.
const v3Boxes = [
  { id: "field-1", kind: "field", field: "name", x: 0, y: 0, w: 6, h: 30 },
  { id: "field-2", kind: "field", field: "type", x: 6, y: 0, w: 6, h: 30 },
  { id: "field-3", kind: "field", field: "orderingInstructions", x: 0, y: 36, w: 6, h: 30 },
  { id: "field-4", kind: "field", field: "orderCutoff", x: 6, y: 30, w: 6, h: 30 },
  { id: "field-5", kind: "field", field: "portalUrl", x: 0, y: 72, w: 6, h: 24 },
  { id: "field-6", kind: "field", field: "leadTimeDays", x: 3, y: 80, w: 6, h: 24 },
  { id: "field-7", kind: "field", field: "notes", x: 0, y: 110, w: 12, h: 20 },
];
// Ordering facts (tall) beside Ordering instructions (short) in one 10% row; the rest below.
// The page's other cards join the right column of the lowest row of
// columns, so an empty second row takes them and the first stays as authored.
const sideBySide = (fieldBoxes: unknown) => ({
  ...gridDoc([6000, 4000], [1000, 1000], [builtin("vendor-facts", 0, 0), builtin("ordering-instructions", 1, 0)]),
  fieldBoxes: { "vendor-facts": { boxes: fieldBoxes } },
});

// A vendor with a long name and instructions, opened on its page with `doc`
// saved as the page's layout.
async function seedVendor(page: Page, doc: unknown) {
  await browserDb((db) => db.insert(vendors).values({ id: vendorId, name: "Synthetic Couple Provisions", type: "food_distributor",
    orderingInstructions: "Deliver to the barn at Synthetic Farms, Long Road, VA", orderCutoff: "Tuesday at 2 pm", leadTimeDays: 3 }));
  await page.goto(`/#/vendors/${vendorId}`);
  const result = await putLayout(page, VENDOR_KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload();
}

for (const width of [1280, 1920])
  test(`a card keeps its own height in a column, and boxes never overlap, clip or sit under controls at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedVendor(page, sideBySide(v3Boxes));

    // Both cards loaded first: the page is still filling in until then.
    const card = page.locator('[data-field-card="vendor-facts"]');
    const viewBoxes = card.locator("[data-box-id]");
    await expect(viewBoxes).toHaveCount(v3Boxes.length);

    // Ordering instructions beside Ordering facts keeps its own height (at
    // least the row's), level with it at the top, measured at one moment.
    const facts = viewBlock(page, VENDOR_KEY, "vendor-facts");
    const instructions = viewBlock(page, VENDOR_KEY, "ordering-instructions");
    await expect.poll(async () => (await facts.evaluate((e) => e.getBoundingClientRect().height)) - (await instructions.evaluate((e) => e.getBoundingClientRect().height))).toBeGreaterThan(20);
    expect(Math.abs((await boxOf(instructions)).y - (await boxOf(facts)).y)).toBeLessThanOrEqual(1);
    expect((await boxOf(instructions)).height).toBeGreaterThanOrEqual((await screenHeight(page)) * 0.1 - 1);

    // View mode: every converted box shows, none overlaps, no value is cut off.
    const placed = await boxes(viewBoxes);
    for (const [i, a] of placed.entries()) for (const b of placed.slice(i + 1)) expect(intersects(a, b)).toBe(false);
    for (const box of await viewBoxes.all()) {
      const outer = await boxOf(box);
      for (const part of await box.locator("small, strong").all()) expect(inside(await boxOf(part), outer)).toBe(true);
      expect(await box.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
    }

    // Edit mode: no guide or control covers a box's label or value, no two
    // boxes overlap, and every delete icon sits in a toolbar or a heading's line.
    await edit(page);
    const editor = page.getByRole("group", { name: "Fields of vendor-facts", exact: true });
    const frames = editor.locator(".layout-card-box-frame");
    await expect(frames).toHaveCount(v3Boxes.length);
    await select(page, frames.first(), "Vendor");
    const texts = await rects(editor.locator(".layout-card-box-frame > .layout-box :is(small, strong)"));
    const framed = await rects(frames);
    for (const [i, a] of framed.entries()) for (const b of framed.slice(i + 1)) expect(intersects(a, b)).toBe(false);
    const controls = await rects(editor.locator(".layout-line-guides button, .layout-divider, .layout-add-here button"));
    for (const control of controls)
      for (const text of texts)
        expect(intersects(control, text), `${JSON.stringify(control)} over ${JSON.stringify(text)}`).toBe(false);
    for (const content of await editor.locator(".layout-card-box-frame > .layout-box").all())
      expect(await content.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
    const section = card.locator("xpath=ancestor::section[1]");
    for (const trash of await section.locator("button.layout-delete").all())
      expect(await trash.evaluate((element) => Boolean(element.closest(".layout-mini-toolbar, .layout-header")))).toBe(true);
  });

test("an Admin gives a card row its own columns, sets one to 30%, merges two cells, places a field there and moves a box by keyboard; every viewer sees it", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Six boxes, two to a row, the name first.
  await seedVendor(page, { ...gridDoc([10000], [3000], [builtin("vendor-facts", 0, 0)]),
    fieldBoxes: { "vendor-facts": defaultBoxGrid(["name", "type", "orderCutoff", "minimumOrderCents", "portalUrl", "notes"]) } });
  await edit(page);
  const editor = page.getByRole("group", { name: "Fields of vendor-facts", exact: true });
  const toolbar = editor.getByRole("toolbar", { name: "Fields of vendor-facts: Layout" });
  // Selecting a box points the Grid panel at the card's grid.
  await select(page, editor.locator(".layout-card-box-frame").first(), "Vendor");
  let panel = await openGridPanel(page);
  await expect(panel.getByText("Grid: Ordering Facts", { exact: true })).toBeVisible();
  // Right of the picked box: the row's second column.
  await addColumn(page, 1);
  const width = panel.getByRole("textbox", { name: "Row 1, column 2 width (%)" });
  await width.fill("30");
  await width.press("Enter");
  await expect(panel.getByRole("textbox", { name: "Row 1, column 2 width (%)" })).toHaveValue("30");
  // Row 2 keeps its two columns.
  await expect(panel.getByRole("textbox", { name: "Row 2, column 3 width (%)" })).toHaveCount(0);

  // Delivery days (not on the card yet) is added from the card's Content
  // tab, at once, into its first empty cell: row 1's new one. The card's own
  // toolbar has no Add menus.
  await expect(toolbar.getByRole("combobox", { name: "Add Field" })).toHaveCount(0);
  await select(page, editBlock(page, VENDOR_KEY, "vendor-facts"), "Ordering Facts");
  const content = await inspectorTab(page, "Content");
  await content.getByRole("button", { name: "+ Add a Field" }).click();
  await content.getByRole("menu", { name: "Fields to Add" }).getByRole("menuitem", { name: "Delivery Days", exact: true }).click();
  const days = editor.locator(".layout-card-box-frame").filter({ hasText: "Delivery Days" });
  await expect(days).toHaveAttribute("aria-label", /^Delivery Days, row 1, column 2/);

  // Move the name ("Vendor") one cell right with the keyboard: it swaps with the box there.
  // By its label: focused, it is selected and its mini toolbar adds text.
  const name = editor.locator(".layout-card-box-frame").and(page.getByLabel(/^Vendor, row \d/));
  await name.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(name).toHaveAttribute("aria-label", /row 1, column 2/);

  // Split row 2's first cell into a stack (the Grid panel again: the moved box is selected).
  panel = await openGridPanel(page);
  await panel.getByRole("button", { name: "Row 2 in the Map", exact: true }).click();
  await choose(panel.getByRole("combobox", { name: "Split a Cell of Row 2 Into a Stack" }), { label: "Column 1" });
  await expect(editorBar(page).getByRole("status")).toContainText("Split row 2, column 1 into a stack of 2 rows");
  await save(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: manager.id });
  await other.setViewportSize({ width: 1440, height: 900 });
  await other.goto(`/#/vendors/${vendorId}`);
  const card = other.locator('[data-field-card="vendor-facts"] .layout-boxes').first();
  await expect(card.locator("[data-box-id]").filter({ hasText: "Delivery Days" })).toBeVisible();
  // The viewer's card re-renders as its permissions and layout settle; read the
  // columns once the saved row is drawn.
  const columns = () => card.locator("> .grid-row").first().evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").map(parseFloat));
  await expect.poll(async () => (await columns()).length).toBe(3);
  const cols = await columns();
  expect(cols).toHaveLength(3);
  const total = cols.reduce((a, b) => a + b, 0);
  expect(Math.abs(cols[1] / total - 0.3)).toBeLessThan(0.01);
  await expect(card.locator("> .grid-row").nth(1).locator("> .grid-stack")).toHaveCount(1);
  await context.close();
});

test("a phone keeps the card's columns", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedVendor(page, {
    ...gridDoc([10000], [3000], [builtin("vendor-facts", 0, 0)]),
    fieldBoxes: { "vendor-facts": { grid: { cols: [5000, 5000], rows: [600], regions: [] }, boxes: [
      { id: "field-1", kind: "field", field: "name", x: 0, y: 0, w: 1, h: 1 },
      { id: "field-2", kind: "field", field: "type", x: 1, y: 0, w: 1, h: 1 },
    ] } },
  });
  const card = page.locator('[data-field-card="vendor-facts"]');
  await expect(card.locator('[data-box-id="field-2"]')).toBeVisible();
  // Both boxes measured at one moment: the page above the card may still be
  // settling (other cards loading), which moves the card between two reads.
  const measured = await rects(card.locator('[data-box-id="field-1"], [data-box-id="field-2"]'));
  const [name, type] = ["field-1", "field-2"].map((id) => measured.find((box) => box.name.endsWith(` ${id}`))!);
  expect(Math.abs(name.y - type.y)).toBeLessThanOrEqual(1);
  expect(type.x).toBeGreaterThan(name.x + name.width - 1);
});

test("event Edit mode: each This record card edits its own fields, a field on no card has no input, both cards save in one request", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const doc = rowsDoc([row([10000], 4000), row([10000], 2000)],
    [recordCard("card-1", "Service", ["dressCode", "foodServiceStyle"], 0), recordCard("card-2", "Counts", ["servingsCount"], 1)]);
  expect((await putLayout(page, PAGE_KEY, doc)).status).toBe(200);
  await page.reload();
  const service = page.locator('[data-card-id="card-1"]').first();
  const counts = page.locator('[data-card-id="card-2"]').first();
  await expect(counts).toBeVisible();

  await editEvent(page);
  await expect(counts.getByRole("spinbutton", { name: "Servings" })).toBeVisible();
  await expect(service.getByRole("spinbutton", { name: "Servings" })).toHaveCount(0);
  // Arrival at venue isn't shown anywhere, so it has no input.
  await expect(page.getByLabel("Arrival At Venue")).toHaveCount(0);
  // Edits in two cards, one request.
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/events\/[^/]+$/.test(request.url()) && ["PUT", "PATCH"].includes(request.method())) writes.push(request.url());
  });
  await counts.getByRole("spinbutton", { name: "Servings" }).fill("140");
  await service.getByLabel("Dress Code").fill("Synthetic black tie");
  await saveEvent(page);
  await expect(counts.getByText("140", { exact: true })).toBeVisible();
  await expect(service.getByText("Synthetic black tie")).toBeVisible();
  expect(writes).toHaveLength(1);

  // Cancel discards both.
  await editEvent(page);
  await counts.getByRole("spinbutton", { name: "Servings" }).fill("9");
  await service.getByLabel("Dress Code").fill("Nowhere");
  await cancelEvent(page);
  await answerDialog(page, "Discard");
  await expect(counts.getByText("140", { exact: true })).toBeVisible();
  await expect(service.getByText("Synthetic black tie")).toBeVisible();
});

test("record-list cards have a pencil and save their setup; a built-in card lists its parts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/");
  await edit(page);
  await (await selectBlock(page, "dashboard.home", "My Tasks")).getByRole("button", { name: "Edit My Tasks", exact: true }).click();
  // The card's settings are its inspector's Content tab.
  const builder = inspector(page).getByRole("group", { name: "Card Content" });
  await expect(builder.getByRole("spinbutton", { name: "Row Limit" })).toHaveValue("10");
  await builder.getByRole("spinbutton", { name: "Row Limit" }).fill("5");
  await save(page);
  await expect(page.locator('[data-card-id="my-tasks"]')).toBeVisible();

  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/clients/${juniper().id}`);
  // Edit the loaded page, not its first-load placeholder.
  await expect(page.locator("[data-placeholder='record']")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await edit(page);
  await expect((await selectBlock(page, "clients.detail", "Events")).getByRole("button", { name: "Edit Events", exact: true })).toBeEnabled();
  // A built-in card lists its parts instead of saying it can't be changed.
  await (await selectBlock(page, "clients.detail", "Files")).getByRole("button", { name: "Edit Files", exact: true }).click();
  const parts = inspector(page).getByRole("list", { name: "Files Parts" });
  await expect(parts.getByRole("button", { name: "Upload", exact: true })).toBeVisible();
  await expect(inspector(page)).not.toContainText("can't be changed here");
});

// A record page's field card adds and selects fields like a Fields
// organizer: its Content tab lists the fields and adds them into the first
// empty cell at once; one press on a field box selects that box.
test("Ordering facts: one press selects a field box, the Content tab adds Minimum order into the first empty cell, saved boxes stay put", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // Three fields two to a row: row 2, column 2 is empty.
  await seedVendor(page, { ...gridDoc([10000], [3000], [builtin("vendor-facts", 0, 0)]), fieldBoxes: { "vendor-facts": defaultBoxGrid(["name", "type", "portalUrl"]) } });
  const card = page.locator('[data-field-card="vendor-facts"]');
  // The saved boxes show as saved, in their cells.
  const order = () => card.locator("[data-box-id]").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-box-id")));
  await expect(card.locator("[data-box-id]")).toHaveCount(3);
  const saved = await order();

  await edit(page);
  const editor = page.getByRole("group", { name: "Fields of vendor-facts", exact: true });
  await expect(editor.getByRole("combobox", { name: /Add Field|Add Text/ })).toHaveCount(0);
  const block = editBlock(page, VENDOR_KEY, "vendor-facts");
  // The card's header selects the card; its Content tab lists its fields.
  await block.getByRole("heading", { name: "Ordering Facts" }).first().click();
  await expect(page.getByRole("toolbar", { name: "Ordering Facts Tools" })).toBeVisible();
  const content = await inspectorTab(page, "Content");
  await expect(content.getByText("This card's content is set by the page.")).toHaveCount(0);
  const list = content.getByRole("list", { name: "Shown Fields, in Order" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByText("Show Label", { exact: true })).toHaveCount(3);
  await expectNoCrowding(content);

  // "+ Add a field" puts Minimum order in the first empty cell at once.
  await content.getByRole("button", { name: "+ Add a Field" }).click();
  await content.getByRole("menu", { name: "Fields to Add" }).getByRole("menuitem", { name: "Minimum Order", exact: true }).click();
  const minimum = editor.locator(".layout-card-box-frame").filter({ hasText: "Minimum Order" });
  await expect(minimum).toHaveAttribute("aria-label", /^Minimum Order, row 2, column 2/);
  await expect(page.getByText(/Pick an empty cell/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New Row At Bottom" })).toHaveCount(0);

  // One press on a field box selects that box, its toolbar and inspector.
  const portal = editor.locator(".layout-card-box-frame").filter({ hasText: "Portal" });
  await portal.click();
  await expect(portal).toHaveAttribute("data-selected", "true");
  await expect(page.getByRole("toolbar", { name: "Portal Tools" })).toBeVisible();
  await expect((await inspectorTab(page, "Content")).getByRole("checkbox", { name: "Show the Field's Label" })).toBeVisible();
  await expectNoCrowding(editor);
  await save(page);

  await expect(card.locator("[data-box-id]").filter({ hasText: "Minimum Order" })).toBeVisible();
  await expect(card.locator("[data-box-id]")).toHaveCount(4);
  // The three saved boxes keep their ids and order; Minimum order joined after them.
  expect((await order()).slice(0, 3)).toEqual(saved);
});

// A card that joined a saved layout (here Influencers, which the
// layout never placed) carries a "New" chip in the editor until the layout is
// saved; the editor open at 1280×800 doesn't crowd it.
test("a card new to the saved layout shows a New chip in the editor until Save", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), marketing: true }] });
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await putLayout(page, PAGE_KEY, eventColumnsDoc({ leave: ["influencers"] }))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, PAGE_KEY, "influencers")).toBeVisible();
  // View mode has no chip.
  await expect(page.locator(".layout-new-tag")).toHaveCount(0);
  await edit(page);
  const joined = editBlock(page, PAGE_KEY, "influencers");
  await expect(joined.locator(".layout-new-tag")).toHaveText("New");
  // Only the new card has one.
  await expect(page.locator(".layout-new-tag")).toHaveCount(1);
  await expect(editBlock(page, PAGE_KEY, "staff").locator(".layout-new-tag")).toHaveCount(0);
  await joined.scrollIntoViewIfNeeded();
  await expectNoCrowding(joined.locator(".layout-block-tag"));
  await expectNoCrowding(joined);
  // Any change saves the layout with the card's place; the chip is gone.
  await (await phoneToggle(page, "Influencers")).click();
  await save(page);
  const stored = await browserDb(async (db) => (await db.select().from(uiLayout))[0]?.layout as { blocks: { id: string }[] });
  expect(stored.blocks.map((block) => block.id)).toContain("influencers");
  await edit(page);
  await expect(editBlock(page, PAGE_KEY, "influencers")).toBeVisible();
  await expect(page.locator(".layout-new-tag")).toHaveCount(0);
});
