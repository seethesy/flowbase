import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { uiCopy, uiLayout } from "../../../worker/db/schema";
import type { LayoutBlock, LayoutDoc } from "../../../shared/layout";
import { builtin, editBlock, editGrid, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { blockTab, cancelEditing, editorBar, inspector, openPanel, resetPage, saveAndExit, startEditing, tableSettings, tool } from "../live-edit";

// The Workspace Builder's rail panels on the real Worker and database:
// Add, Deleted, and any heading or text can be deleted; new items start with no
// heading; the "Heading" placeholder is retired).

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const stored = async (pageKey: string) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout as LayoutDoc | undefined);

// Filters and List side by side in row 1 (30% of the screen: 270 px), row 2 empty.
async function seedBar(page: Page, more: LayoutBlock[] = []) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PATH);
  const doc = rowsDoc([row([5000, 5000], 3000), row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0), ...more]);
  expect((await putLayout(page, KEY, doc)).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
}
const emptyCell = (page: Page, where: string) => editGrid(page, KEY).locator(`[data-empty-cell]`).and(page.getByLabel(new RegExp(`Empty cell, ${where}$`)));
const blockFrames = (page: Page) => editGrid(page, KEY).locator("[data-block-id]");

// ---- the Add panel ----------------------------------------------------------

test("the Add tab lists exactly four organizers; dragging Table into an empty cell makes a titled table, ready in its inspector", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  const add = await openPanel(page, "Add");
  await add.getByRole("tab", { name: "Organizers" }).click();
  await expect(add.getByRole("region", { name: "Organizers" }).getByRole("button")).toHaveText([/^Card/, /^Note/, /^Fields/, /^Table/]);
  await expect(add.getByRole("button", { name: "Text", exact: true })).toHaveCount(0);
  await expect(add.getByRole("button", { name: /^Rows/ })).toHaveCount(0);
  await add.getByRole("button", { name: "Table", exact: true }).dragTo(emptyCell(page, "row 2, column 1"));
  const card = editGrid(page, KEY).locator("[data-block-id^=card-]");
  await expect(card).toHaveAttribute("aria-label", /row 2, column 1/);
  const content = inspector(page).getByRole("group", { name: "Card Content" });
  await expect(content).toBeVisible();
  // Titled "Table"; no Display as.
  await expect(content.getByLabel("Title", { exact: true })).toHaveValue("Table");
  await expect(content.getByText("Display as")).toHaveCount(0);
  await saveAndExit(page);
  const card1 = (await stored(KEY))!.blocks.find((block) => block.kind === "card");
  expect(card1).toMatchObject({ y: 1, x: 0, kind: "card", card: { title: "Table", display: { type: "table" } } });
});

test("a tile dropped between two rows makes a new 180 px row", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  const add = await openPanel(page, "Add");
  const grid = editGrid(page, KEY);
  const rows = grid.locator(":scope > .grid-row");
  const first = (await rows.nth(0).boundingBox())!;
  const second = (await rows.nth(1).boundingBox())!;
  const box = (await grid.boundingBox())!;
  // Only a Divider sits between rows; other content goes into a Card.
  await add.getByRole("button", { name: "Divider", exact: true }).dragTo(grid, {
    targetPosition: { x: box.width / 2, y: (first.y + first.height + second.y) / 2 - box.y },
  });
  await expect(page.locator(".layout-grid-message").first()).toHaveText("Divider goes into a new row between rows 1 and 2, 180 px tall.");
  await saveAndExit(page);
  const doc = (await stored(KEY))!;
  // The seeded 30% rows are 270 px.
  expect(doc.grid.rows.map((line) => line.height)).toEqual([270, 180, 270]);
  expect(doc.blocks.find((block) => block.kind === "text")).toMatchObject({ y: 1, x: 0, variant: "divider" });
});

test("(Add): with the keyboard a tile is picked, then a cell; a full page says why a tile is off", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  const add = await openPanel(page, "Add");
  await add.getByRole("searchbox", { name: "Search elements" }).fill("divider");
  const divider = add.getByRole("button", { name: "Divider", exact: true });
  await divider.focus();
  await page.keyboard.press("Enter");
  const cell = emptyCell(page, "row 2, column 2");
  await expect(cell).toHaveAttribute("aria-label", /^Place Here: /);
  await cell.focus();
  await page.keyboard.press("Enter");
  const added = editGrid(page, KEY).locator("[data-block-id^=divider]");
  await expect(added).toHaveAttribute("aria-label", /^Divider, row 2, column 2/);
  await expect(added.getByRole("separator")).toBeVisible();
  await cancelEditing(page);
});

// There is no Structure panel (one editor panel holds every tool).

// ---- the Deleted panel ----------------------------------------------------------

test("a hidden card and a deleted one land in their sections; Show and Restore put them back", async ({ page }) => {
  // The page keeps its last card, so a text stays beside the two that go.
  await seedBar(page, [{ kind: "text", id: "heading-1", variant: "heading", text: "Bar photos", x: 0, y: 1, w: 1, h: 1 }]);
  await startEditing(page);
  await (await tool(page, "Photo Filters", "Hide Photo Filters")).click();
  await (await tool(page, "Photo Gallery", "Delete Photo Gallery")).click();
  await page.getByRole("dialog", { name: "Delete Photo Gallery?" }).getByRole("button", { name: "Confirm" }).click();
  const panel = await openPanel(page, "Deleted");
  const hidden = panel.getByRole("list", { name: "Hidden on This Page" });
  const deleted = panel.getByRole("list", { name: "Deleted on This Page" });
  await expect(hidden.getByRole("listitem")).toHaveText([/^Photo Filters/]);
  await expect(deleted.getByRole("listitem")).toHaveText([/^Photo Gallery.*Deleted by/]);
  await saveAndExit(page);
  await startEditing(page);
  // The editor reopens in its default view: open the Deleted panel again.
  await openPanel(page, "Deleted");
  await hidden.getByRole("button", { name: "Show Photo Filters" }).click();
  await deleted.getByRole("button", { name: "Restore Photo Gallery" }).click();
  await expect(namedBlock(page, KEY, "Photo Filters")).toHaveAttribute("aria-label", /row 1, column 1/);
  await expect(namedBlock(page, KEY, "Photo Gallery")).toHaveAttribute("aria-label", /row 1, column 2/);
  await expect(panel.getByRole("heading", { name: "Hidden (0)" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Deleted (0)" })).toBeVisible();
  await saveAndExit(page);
  expect((await stored(KEY))!.blocks.filter((block) => (block.kind === "builtin" && block.hidden) || block.deleted)).toEqual([]);
});

test("Reset this page restores the code layout after the confirmation", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  await resetPage(page);
  await saveAndExit(page);
  expect(await stored(KEY)).toBeUndefined();
});

// ---- Reset wording (the Words panel is gone) -------------------------------------

test("the Deleted tab's Reset wording puts Upcoming tasks back to Tasks after a confirm", async ({ page }) => {
  await browserDb((db) => db.insert(uiCopy).values({ key: "task-lists.task-dashboard-page.tasks", text: "Upcoming tasks" }));
  await page.goto("/#/tasks");
  await expect(page.getByRole("heading", { level: 1, name: "Upcoming tasks" })).toBeVisible();
  await startEditing(page);
  await expect(page.getByRole("tablist", { name: "Editor Panel Tabs" }).getByRole("tab", { name: /^(Structure|Words)$/ })).toHaveCount(0);
  const deleted = await openPanel(page, "Deleted");
  const wording = deleted.getByRole("region", { name: "Wording" });
  await expect(wording).toContainText("Changed Wording (1)");
  // Keep leaves it as it is.
  await wording.getByRole("button", { name: "Reset Wording…" }).click();
  await expect(page.getByRole("alertdialog", { name: "Reset wording?" })).toBeVisible();
  await answerDialog(page, "Keep");
  await expect(page.getByRole("heading", { level: 1, name: "Upcoming tasks" })).toBeVisible();
  await wording.getByRole("button", { name: "Reset Wording…" }).click();
  await answerDialog(page, "Reset Wording");
  await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
  await expect(wording).toContainText("Changed Wording (0)");
  await saveAndExit(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
});

// The Menu panel is Company settings › Navigation: settings/navigation-settings.spec.ts.

// ---- deleting headings and text ----------------------------------------------------

test("a renamed card heading deletes and restores while the fixed page header stays", async ({ page, browser }) => {
  await browserDb((db) => db.insert(uiCopy).values({ key: "layout.block-heading.inventory-photos.filters", text: "Bar filters" }));
  await seedBar(page);
  await expect(viewBlock(page, KEY, "filters").getByRole("heading", { name: "Bar filters" })).toBeVisible();
  await startEditing(page);
  // The heading's words: the wording editor's Delete text.
  await editBlock(page, KEY, "filters").getByText("Bar filters", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Edit Text" }).getByRole("button", { name: "Delete Text" }).click();
  await expect(editBlock(page, KEY, "filters").getByRole("heading", { name: "Bar filters" })).toHaveCount(0);
  await saveAndExit(page);
  const doc = (await stored(KEY))!;
  expect(doc.texts?.["layout.block-heading.inventory-photos.filters"]?.deleted).toBeTruthy();
  expect(doc.pageHeader?.hidden).not.toBe(true);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto(PATH);
  await expect(viewBlock(other, KEY, "gallery")).toBeVisible();
  await expect(other.getByRole("heading", { name: "Bar filters" })).toHaveCount(0);
  await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
  await context.close();

  await startEditing(page);
  const deleted = (await openPanel(page, "Deleted")).getByRole("list", { name: "Deleted on This Page" });
  await deleted.getByRole("button", { name: "Restore “Bar filters” in Photo Filters" }).click();
  await saveAndExit(page);
  await expect(viewBlock(page, KEY, "filters").getByRole("heading", { name: "Bar filters" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a new Card, Note and Table each get the next free title, shown at their top left", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  // Each new element is selected with its inspector in front; the
  // rail brings the Add panel's tab back.
  for (const [tile, where] of [["Card", "row 2, column 1"], ["Note", "row 2, column 2"]] as const) {
    await (await openPanel(page, "Add")).getByRole("button", { name: tile, exact: true }).click();
    await emptyCell(page, where).click();
    // The new organizer is selected, so Esc sends the next one to the page.
    await expect(page.locator(".page-zoom [data-selected='true']")).toHaveCount(1);
    await page.keyboard.press("Escape");
  }
  // No empty cell left: it goes into a new row at the bottom at once.
  await (await openPanel(page, "Add")).getByRole("button", { name: "Table", exact: true }).click();
  await expect(blockFrames(page)).toHaveCount(5);
  await saveAndExit(page);
  const cards = (await stored(KEY))!.blocks.filter((block) => block.kind === "card");
  expect(cards.map((block) => block.kind === "card" && block.card.title)).toEqual(["Card", "Note", "Table"]);
  for (const title of ["Card", "Note", "Table"]) await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
});

test("unrenamed Heading placeholders and Heading-titled cards show nothing; a renamed one stays", async ({ page }) => {
  await browserDb((db) => db.insert(uiCopy).values({ key: "layout.block-heading.inventory-photos.filters", text: "Notes - proposal contract payment beo" }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PATH);
  const legacy = { kind: "card" as const, id: "card-1", x: 1, y: 1, w: 1, h: 1, card: { title: "Heading", source: { type: "list" as const, list: "events" as const }, limit: 5, filters: [], display: { type: "table" as const, columns: [{ key: "title" }] } } };
  expect((await putLayout(page, KEY, rowsDoc([row([5000, 5000], 3000), row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0), legacy]))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "filters").getByRole("heading", { name: "Notes - proposal contract payment beo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Heading", exact: true })).toHaveCount(0);
  // Titled from its list on load, and hidden as it showed none.
  await expect(page.locator('[data-card-id="card-1"]')).toHaveAttribute("aria-label", "Events");
});

test("a field box's label hides while its value stays, a table's header row hides, and record values offer no Delete", async ({ page }) => {
  const member = seedUsers.find((user) => user.role === "staff")!;
  await page.goto(`/#/staff/${member.id}`);
  await startEditing(page);
  const content = await blockTab(page, "Address", "Content");
  await content.getByRole("checkbox", { name: "Show the Field's Label" }).uncheck();
  // A record value: no wording editor, so no Delete text.
  await page.getByText(member.name, { exact: true }).first().click();
  await expect(page.getByRole("dialog", { name: "Edit Text" })).toHaveCount(0);
  await saveAndExit(page);
  await expect(page.getByText(member.name, { exact: true }).first()).toBeVisible();
  await expect(page.locator(".layout-box small.sr-only").first()).toBeAttached();

  await page.goto("/#/staff");
  await startEditing(page);
  const table = await tableSettings(page);
  await table.getByRole("checkbox", { name: "Show the Header Row" }).uncheck();
  await saveAndExit(page);
  await expect(page.locator("table thead").first()).toHaveClass(/sr-only/);
  await expect(editorBar(page)).toHaveCount(0);
});
