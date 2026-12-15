import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, seedLeads, seedRecords } from "../database";
import { choose } from "../dropdown";
import type { Locator } from "@playwright/test";
import { boxOf, builtin, edit, editBlock, eventColumnsDoc, gridDoc, openGridPanel, putLayout, save, screenHeight, selectBlock, viewBlock, type Box } from "./page-grid-helpers";
import { uiLayout } from "../../../worker/db/schema";
import { editorBar, phoneToggle, select, inspector, inspectorTab } from "../live-edit";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { defaultBoxGrid } from "../../../shared/page-grid";
import { cancelEvent, editEvent, saveEvent } from "../event-page";

// On the real Worker and database:
// - FLOW-461 (replacing FLOW-389's own-height rule): a card fills its cell, as
//   tall as its row's tallest card; field boxes never overlap, clip their
//   values or sit under the edit controls;
// - FLOW-390 / FLOW-454 AC5: card boxes on the card's own version 5 grid (each
//   card row its own columns, merge within a row, stacks, exact cells,
//   keyboard), older boxes converting, phones keeping columns;
// - FLOW-388: record Edit mode turns each shown field box into its input where
//   it shows, and saves edits from two cards in one request;
// - FLOW-392: record-list cards have a pencil; FLOW-531: a built-in card
//   lists its parts.

// Sees every lead, without layout.edit.
const manager = seedUsers.find((user) => user.role === "sales_manager")!;
// A lead is an Events record and opens the Event page (FLOW-375, FLOW-386),
// so its cards are the Event page's. FLOW-718: the Event details card is on
// the event page only (the ops page has none).
const LEAD_KEY = "events.detail";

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

// Version 3 boxes like the reported lead page: pixel tops and heights on 12
// columns, some overlapping and too short for their values. A version 4
// layout may still carry them; they convert on save and read.
const v3Boxes = [
  { id: "field-1", kind: "field", field: "title", x: 0, y: 0, w: 6, h: 30 },
  { id: "field-2", kind: "field", field: "eventType", x: 6, y: 0, w: 6, h: 30 },
  { id: "field-3", kind: "field", field: "address", x: 0, y: 36, w: 6, h: 30 },
  { id: "field-4", kind: "field", field: "date", x: 6, y: 30, w: 6, h: 30 },
  { id: "field-5", kind: "field", field: "serviceType", x: 0, y: 72, w: 6, h: 24 },
  { id: "field-6", kind: "field", field: "guestCount", x: 3, y: 80, w: 6, h: 24 },
  { id: "field-7", kind: "field", field: "dressCode", x: 0, y: 110, w: 12, h: 20 },
];
// Event details (tall) beside Notes (short) in one 10% row; the rest below.
// FLOW-849: the page's other cards join the right column of the lowest row of
// columns, so an empty second row takes them and the first stays as authored.
const sideBySide = (fieldBoxes: unknown) => ({
  ...gridDoc([6000, 4000], [1000, 1000], [builtin("event-details", 0, 0), builtin("event-notes", 1, 0)]),
  fieldBoxes: { "event-facts": { boxes: fieldBoxes } },
});

async function seedLead(page: Page, doc: unknown, overrides = {}) {
  const record = lead({ name: "Synthetic Couple Wedding", location: "Barn at Synthetic Farms, Long Road, VA", eventName: "Synthetic Couple Wedding", ...overrides });
  await seedLeads([record]);
  await page.goto(`/#/events/${record.id}`);
  const result = await putLayout(page, LEAD_KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload();
  return record;
}

for (const width of [1280, 1920])
  test(`a card keeps its own height in a column, and boxes never overlap, clip or sit under controls at ${width}px (FLOW-850 R6, FLOW-389 AC2–AC4, FLOW-390 AC2, AC3)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedLead(page, sideBySide(v3Boxes));

    // Both cards loaded first: the page is still filling in until then.
    const card = page.locator('[data-field-card="event-facts"]');
    const viewBoxes = card.locator("[data-box-id]");
    await expect(viewBoxes).toHaveCount(v3Boxes.length);

    // FLOW-850 R6: Notes beside Event details keeps its own height (at least
    // the row's), level with Event details at the top, measured at one moment.
    const facts = viewBlock(page, LEAD_KEY, "event-details");
    const notes = viewBlock(page, LEAD_KEY, "event-notes");
    await expect.poll(async () => (await facts.evaluate((e) => e.getBoundingClientRect().height)) - (await notes.evaluate((e) => e.getBoundingClientRect().height))).toBeGreaterThan(20);
    expect(Math.abs((await boxOf(notes)).y - (await boxOf(facts)).y)).toBeLessThanOrEqual(1);
    expect((await boxOf(notes)).height).toBeGreaterThanOrEqual((await screenHeight(page)) * 0.1 - 1);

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
    const editor = page.getByRole("group", { name: "Fields of event-facts", exact: true });
    const frames = editor.locator(".layout-card-box-frame");
    await expect(frames).toHaveCount(v3Boxes.length);
    await select(page, frames.first(), "Event");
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

test("an Admin gives a card row its own columns, sets one to 30%, merges two cells, places a field there and moves a box by keyboard; every viewer sees it (FLOW-390 AC1, AC4, FLOW-454 AC5)", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // FLOW-718: the event page's card, given the ops card's old opening boxes
  // (the name first) so the moves below have the same start.
  const record = await seedLead(page, { ...gridDoc([10000], [3000], [builtin("event-details", 0, 0)]),
    fieldBoxes: { "event-facts": defaultBoxGrid(["title", "eventType", "date", "guestCount", "serviceType", "dressCode"]) } });
  await edit(page);
  const editor = page.getByRole("group", { name: "Fields of event-facts", exact: true });
  const toolbar = editor.getByRole("toolbar", { name: "Fields of event-facts: layout" });
  // Selecting a box points the Grid panel at the card's grid.
  await select(page, editor.locator(".layout-card-box-frame").first(), "Event");
  let panel = await openGridPanel(page);
  await expect(panel.getByText("Grid: Fields of event-facts: grid")).toBeVisible();
  await panel.getByRole("button", { name: "Add a column to row 1" }).click();
  const width = panel.getByRole("textbox", { name: "Row 1, column 3 width (%)" });
  await width.fill("30");
  await width.press("Enter");
  await expect(panel.getByRole("textbox", { name: "Row 1, column 3 width (%)" })).toHaveValue("30");
  // Row 2 keeps its two columns.
  await expect(panel.getByRole("textbox", { name: "Row 2, column 3 width (%)" })).toHaveCount(0);

  // FLOW-770: Channel (not on the card yet) is added from the card's Content
  // tab, at once, into its first empty cell: row 1's new one. The card's own
  // toolbar has no Add menus.
  await expect(toolbar.getByRole("combobox", { name: "Add field" })).toHaveCount(0);
  await select(page, editBlock(page, LEAD_KEY, "event-details"), "Event details");
  const content = await inspectorTab(page, "Content");
  await content.getByRole("button", { name: "+ Add a field" }).click();
  await content.getByRole("menu", { name: "Fields to add" }).getByRole("menuitem", { name: "Channel", exact: true }).click();
  const channel = editor.locator(".layout-card-box-frame").filter({ hasText: "Channel" });
  await expect(channel).toHaveAttribute("aria-label", /^Channel, row 1, column 3/);

  // Move the title ("Event") one cell right with the keyboard: it swaps with the box there.
  // By its label: focused, it is selected and its mini toolbar adds text.
  const name = editor.locator(".layout-card-box-frame").and(page.getByLabel(/^Event, row \d/));
  await name.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(name).toHaveAttribute("aria-label", /row 1, column 2/);

  // Split row 2's first cell into a stack (the Grid panel again: the moved box is selected).
  panel = await openGridPanel(page);
  await panel.getByRole("button", { name: "Row 2 in the map", exact: true }).click();
  await choose(panel.getByRole("combobox", { name: "Split a cell of row 2 into a stack" }), { label: "Column 1" });
  await expect(editorBar(page).getByRole("status")).toContainText("Split row 2, column 1 into a stack of 2 rows");
  await save(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: manager.id });
  await other.setViewportSize({ width: 1440, height: 900 });
  await other.goto(`/#/events/${record.id}`);
  const card = other.locator('[data-field-card="event-facts"] .layout-boxes').first();
  await expect(card.locator("[data-box-id]").filter({ hasText: "Channel" })).toBeVisible();
  // The viewer's card re-renders as its permissions and layout settle; read the
  // columns once the saved row is drawn (on main it raced: one column, "none").
  const columns = () => card.locator("> .grid-row").first().evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").map(parseFloat));
  await expect.poll(async () => (await columns()).length).toBe(3);
  const cols = await columns();
  expect(cols).toHaveLength(3);
  const total = cols.reduce((a, b) => a + b, 0);
  expect(Math.abs(cols[2] / total - 0.3)).toBeLessThan(0.01);
  await expect(card.locator("> .grid-row").nth(1).locator("> .grid-stack")).toHaveCount(1);
  await context.close();
});

test("a phone keeps the card's columns (FLOW-390 AC5)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedLead(page, {
    ...gridDoc([10000], [3000], [builtin("event-details", 0, 0)]),
    fieldBoxes: { "event-facts": { grid: { cols: [5000, 5000], rows: [600], regions: [] }, boxes: [
      { id: "field-1", kind: "field", field: "title", x: 0, y: 0, w: 1, h: 1 },
      { id: "field-2", kind: "field", field: "eventType", x: 1, y: 0, w: 1, h: 1 },
    ] } },
  });
  const card = page.locator('[data-field-card="event-facts"]');
  await expect(card.locator('[data-box-id="field-2"]')).toBeVisible();
  // Both boxes measured at one moment: the page above the card may still be
  // settling (other cards loading), which moves the card between two reads.
  const measured = await rects(card.locator('[data-box-id="field-1"], [data-box-id="field-2"]'));
  const [name, email] = ["field-1", "field-2"].map((id) => measured.find((box) => box.name.endsWith(` ${id}`))!);
  expect(Math.abs(name.y - email.y)).toBeLessThanOrEqual(1);
  expect(email.x).toBeGreaterThan(name.x + name.width - 1);
});

test("event Edit mode: a field moved into a This record card is edited there, a hidden one has no input, both cards save in one request (FLOW-388 AC1, AC2, AC5)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const doc = {
    ...gridDoc([10000], [4000, 2000], [builtin("event-details", 0, 0)]),
    blocks: [
      builtin("event-details", 0, 0),
      { kind: "card", id: "card-1", x: 0, y: 1, w: 1, h: 1, card: { title: "Client Details", source: { type: "record" }, filters: [], limit: 10,
        display: { type: "boxes", grid: { cols: [10000], rows: [600], regions: [] }, boxes: [{ id: "field-1", kind: "field", field: "servingsCount", x: 0, y: 0, w: 1, h: 1 }] } } },
    ],
    fieldBoxes: { "event-facts": { grid: { cols: [5000, 5000], rows: [600, 600], regions: [] }, boxes: [
      { id: "field-1", kind: "field", field: "title", x: 0, y: 0, w: 1, h: 1 },
      { id: "field-2", kind: "field", field: "date", x: 1, y: 0, w: 1, h: 1 },
      { id: "field-3", kind: "field", field: "dressCode", x: 0, y: 1, w: 1, h: 1 },
    ] } },
  };
  expect((await putLayout(page, "events.detail", doc)).status).toBe(200);
  await page.reload();
  const facts = page.locator('[data-field-card="event-facts"]');
  const clientCard = page.locator('[data-card-id="card-1"]');
  await expect(clientCard).toBeVisible();

  await editEvent(page);
  // AC1: Servings is edited in the Client Details card, not in Event details.
  // (FLOW-694: Guests and Address are edited in the event page's header.)
  await expect(clientCard.getByRole("spinbutton", { name: "Servings" })).toBeVisible();
  await expect(facts.getByRole("spinbutton", { name: "Servings" })).toHaveCount(0);
  // AC2: Arrival at venue isn't shown anywhere, so it has no input.
  await expect(page.getByLabel("Arrival at venue")).toHaveCount(0);
  // AC5: edits in two cards, one request.
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/events\/[^/]+$/.test(request.url()) && ["PUT", "PATCH"].includes(request.method())) writes.push(request.url());
  });
  await clientCard.getByRole("spinbutton", { name: "Servings" }).fill("140");
  await facts.getByLabel("Dress code").fill("Synthetic black tie");
  await saveEvent(page);
  await expect(clientCard.getByText("140", { exact: true })).toBeVisible();
  await expect(facts.getByText("Synthetic black tie")).toBeVisible();
  expect(writes).toHaveLength(1);

  // Cancel discards both.
  await editEvent(page);
  await clientCard.getByRole("spinbutton", { name: "Servings" }).fill("9");
  await facts.getByLabel("Dress code").fill("Nowhere");
  await cancelEvent(page);
  await answerDialog(page, "Discard");
  await expect(clientCard.getByText("140", { exact: true })).toBeVisible();
  await expect(facts.getByText("Synthetic black tie")).toBeVisible();
});

// The lead page's own Edit mode (FLOW-388 AC3 lead) was retired with the page
// (FLOW-386): the event Edit mode test above covers the Event page.


test("record-list cards have a pencil and save their setup; a built-in card lists its parts (FLOW-392 AC1, FLOW-531 AC3)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/");
  await edit(page);
  await (await selectBlock(page, "dashboard.home", "My Tasks")).getByRole("button", { name: "Edit My Tasks", exact: true }).click();
  // FLOW-459: the card's settings are its inspector's Content tab.
  const builder = inspector(page).getByRole("group", { name: "Card content" });
  await expect(builder.getByRole("spinbutton", { name: "Row limit" })).toHaveValue("10");
  await builder.getByRole("spinbutton", { name: "Row limit" }).fill("5");
  await save(page);
  await expect(page.locator('[data-card-id="my-tasks"]')).toBeVisible();

  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/clients/${juniper().id}`);
  await edit(page);
  await expect((await selectBlock(page, "clients.detail", "Events")).getByRole("button", { name: "Edit Events", exact: true })).toBeEnabled();
  // FLOW-530 to 532: a built-in card lists its parts instead of saying it can't be changed.
  await (await selectBlock(page, "clients.detail", "Files")).getByRole("button", { name: "Edit Files", exact: true }).click();
  const parts = inspector(page).getByRole("list", { name: "Files parts" });
  await expect(parts.getByRole("button", { name: "Upload", exact: true })).toBeVisible();
  await expect(inspector(page)).not.toContainText("can't be changed here");
});

// FLOW-770: a record page's field card adds and selects fields like a Fields
// organizer: its Content tab lists the fields and adds them into the first
// empty cell at once; one press on a field box selects that box.
test("Event details: one press selects a field box, the Content tab adds Guests into the first empty cell, saved boxes stay put (FLOW-770 AC1–AC4)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // Three fields two to a row: row 2, column 2 is empty.
  await seedLead(page, { ...gridDoc([10000], [3000], [builtin("event-details", 0, 0)]), fieldBoxes: { "event-facts": defaultBoxGrid(["title", "eventType", "serviceType"]) } });
  const card = page.locator('[data-field-card="event-facts"]');
  // AC4: the saved boxes show as saved, in their cells.
  const order = () => card.locator("[data-box-id]").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-box-id")));
  await expect(card.locator("[data-box-id]")).toHaveCount(3);
  const saved = await order();

  await edit(page);
  const editor = page.getByRole("group", { name: "Fields of event-facts", exact: true });
  await expect(editor.getByRole("combobox", { name: /Add field|Add text/ })).toHaveCount(0);
  const block = editBlock(page, LEAD_KEY, "event-details");
  // The card's header selects the card; its Content tab lists its fields.
  await block.getByRole("heading", { name: "Event details" }).first().click();
  await expect(page.getByRole("toolbar", { name: "Event details tools" })).toBeVisible();
  const content = await inspectorTab(page, "Content");
  await expect(content.getByText("This card's content is set by the page.")).toHaveCount(0);
  const list = content.getByRole("list", { name: "Shown fields, in order" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByText("Show label", { exact: true })).toHaveCount(3);
  await expectNoCrowding(content);

  // AC1, AC2: "+ Add a field" puts Guests in the first empty cell at once.
  await content.getByRole("button", { name: "+ Add a field" }).click();
  await content.getByRole("menu", { name: "Fields to add" }).getByRole("menuitem", { name: "Guests", exact: true }).click();
  const guests = editor.locator(".layout-card-box-frame").filter({ hasText: "Guests" });
  await expect(guests).toHaveAttribute("aria-label", /^Guests, row 2, column 2/);
  await expect(page.getByText(/Pick an empty cell/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New row at bottom" })).toHaveCount(0);

  // AC3: one press on a field box selects that box, its toolbar and inspector.
  const service = editor.locator(".layout-card-box-frame").filter({ hasText: "Service type" });
  await service.click();
  await expect(service).toHaveAttribute("data-selected", "true");
  await expect(page.getByRole("toolbar", { name: "Service type tools" })).toBeVisible();
  await expect((await inspectorTab(page, "Content")).getByRole("checkbox", { name: "Show the field's label" })).toBeVisible();
  await expectNoCrowding(editor);
  await save(page);

  await expect(card.locator("[data-box-id]").filter({ hasText: "Guests" })).toBeVisible();
  await expect(card.locator("[data-box-id]")).toHaveCount(4);
  // The three saved boxes keep their ids and order; Guests joined after them.
  expect((await order()).slice(0, 3)).toEqual(saved);
});

// FLOW-849 AC6: a card that joined a saved layout (here Influencers, which the
// layout never placed) carries a "New" chip in the editor until the layout is
// saved; the editor open at 1280×800 doesn't crowd it.
test("a card new to the saved layout shows a New chip in the editor until Save (FLOW-849 AC6)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), marketing: true }] });
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await putLayout(page, LEAD_KEY, eventColumnsDoc({ leave: ["influencers"] }))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, LEAD_KEY, "influencers")).toBeVisible();
  // View mode has no chip.
  await expect(page.locator(".layout-new-tag")).toHaveCount(0);
  await edit(page);
  const joined = editBlock(page, LEAD_KEY, "influencers");
  await expect(joined.locator(".layout-new-tag")).toHaveText("New");
  // Only the new card has one.
  await expect(page.locator(".layout-new-tag")).toHaveCount(1);
  await expect(editBlock(page, LEAD_KEY, "client").locator(".layout-new-tag")).toHaveCount(0);
  await joined.scrollIntoViewIfNeeded();
  await expectNoCrowding(joined.locator(".layout-block-tag"));
  await expectNoCrowding(joined);
  // Any change saves the layout with the card's place; the chip is gone.
  await (await phoneToggle(page, "Influencers")).click();
  await save(page);
  const stored = await browserDb(async (db) => (await db.select().from(uiLayout))[0]?.layout as { blocks: { id: string }[] });
  expect(stored.blocks.map((block) => block.id)).toContain("influencers");
  await edit(page);
  await expect(editBlock(page, LEAD_KEY, "influencers")).toBeVisible();
  await expect(page.locator(".layout-new-tag")).toHaveCount(0);
});
