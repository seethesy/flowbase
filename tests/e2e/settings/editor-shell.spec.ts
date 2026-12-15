import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { builtin, editBlock, namedBlock, openGridPanel, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { addCard, cancelEditing, editorBar, editorPanel, editPage, inspector, inspectorTab, saveAndExit, select, selectElement, startEditing } from "../live-edit";

// On the real Worker and database: the Workspace Builder's editor
// shell. A labelled Edit page button for Admins; the top bar (Undo and Redo,
// the Page dropdown, Preview as, Cancel, Save changes ▾), the one editor panel
// that docks and floats, and the selection's mini toolbar with Lock.

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
// No sidebar while editing; these steps change the page's own words.
const words = (page: Page, text: string) => page.locator(".page-zoom").getByText(text, { exact: true });
const editText = (page: Page) => page.getByRole("dialog", { name: "Edit text" });
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);

async function seed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PATH);
  expect((await putLayout(page, KEY, rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
}
// Filters swaps with List by keyboard: right into column 2, or back left.
async function moveFilters(page: Page, back = false) {
  const filters = namedBlock(page, KEY, "Photo filters");
  await filters.focus();
  // Picked up (Space), the frame's label changes; the keys go to the focused frame.
  await page.keyboard.press("Space");
  await page.keyboard.press(back ? "ArrowLeft" : "ArrowRight");
  await page.keyboard.press("Enter");
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", back ? /row 1, column 1/ : /row 1, column 2/);
}

test("an Admin's Edit page opens the top bar and the editor panel; there is no device switcher; a non-Admin has no Edit page", async ({ page, browser }) => {
  await seed(page);
  await expect(page.getByRole("button", { name: "Edit screen text" })).toHaveCount(0);
  await startEditing(page);
  const bar = editorBar(page);
  for (const name of ["Undo", "Redo", "Cancel"]) await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await expect(bar.getByRole("combobox", { name: "Preview as" })).toBeVisible();
  // One panel with four tabs; no breadcrumb.
  for (const name of ["Inspector", "Add", "Grid", "Deleted"])
    await expect(page.getByRole("tablist", { name: "Editor panel tabs" }).getByRole("tab", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Selection" })).toHaveCount(0);
  // No Desktop / Tablet / Phone switcher.
  for (const name of [/^Desktop$/, /^Tablet$/, /^Phone$/]) await expect(bar.getByRole("button", { name })).toHaveCount(0);
  // The Inspector follows the selection; Esc on an organizer clears it.
  await select(page, namedBlock(page, KEY, "Photo gallery"), "Photo gallery");
  await expect(inspector(page).locator(".editor-inspector-title")).toHaveText("Photo gallery");
  await page.keyboard.press("Escape");
  await expect(inspector(page).locator(".editor-inspector-title")).toHaveText("Nothing selected");
  await cancelEditing(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto(PATH);
  await expect(other.getByRole("heading").first()).toBeVisible();
  await expect(editPage(other)).toHaveCount(0);
  await context.close();
});

test("Undo and Redo step through a move and a wording change, and Cancel restores the saved state", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const bar = editorBar(page);
  await moveFilters(page);
  await words(page, "Upload photos").dblclick();
  await editText(page).getByRole("textbox", { name: "Text" }).fill("Add photos");
  await editText(page).getByRole("button", { name: "Done" }).click();
  await expect(words(page, "Add photos")).toBeVisible();

  // Undo, step by step, back to the start.
  await bar.getByRole("button", { name: "Undo" }).click();
  await expect(words(page, "Upload photos")).toBeVisible();
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /row 1, column 2/);
  // Ctrl+Z works too, outside text fields (focus is on the Undo button).
  await page.keyboard.press("Control+z");
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /row 1, column 1/);
  await expect(bar.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(bar.getByRole("button", { name: "Save changes" })).toBeDisabled();

  // Redo brings each back.
  await bar.getByRole("button", { name: "Redo" }).click();
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /row 1, column 2/);
  await page.keyboard.press("Control+Shift+z");
  await expect(words(page, "Add photos")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Redo" })).toBeDisabled();

  // Cancel discards everything: the saved layout and wording.
  await cancelEditing(page);
  await expect(page.getByText("Upload photos", { exact: true })).toBeVisible();
  const filters = await viewBlock(page, KEY, "filters").boundingBox();
  const list = await viewBlock(page, KEY, "gallery").boundingBox();
  expect(filters!.x).toBeLessThan(list!.x);
  expect((await stored())?.blocks.find((block) => block.id === "filters")).toMatchObject({ x: 0 });
});

test("Save changes ▾ › Save and exit saves wording and layout together once and leaves edit mode", async ({ page }) => {
  await seed(page);
  const puts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes("/api/")) puts.push(new URL(request.url()).pathname);
  });
  await startEditing(page);
  await moveFilters(page);
  await words(page, "Upload photos").dblclick();
  await editText(page).getByRole("textbox", { name: "Text" }).fill("Add photos");
  await editText(page).getByRole("button", { name: "Done" }).click();
  await saveAndExit(page);
  expect(puts.filter((path) => path === "/api/copy")).toHaveLength(1);
  expect(puts.filter((path) => path === `/api/layout/${KEY}`)).toHaveLength(1);
  expect(puts.filter((path) => !path.startsWith("/api/copy") && !path.startsWith("/api/layout/"))).toHaveLength(0);
  await expect(page.getByText("Add photos", { exact: true })).toBeVisible();
  expect((await stored())?.blocks.find((block) => block.id === "filters")).toMatchObject({ x: 1 });
  // Save and keep editing stays in edit mode.
  await startEditing(page);
  await moveFilters(page, true);
  await editorBar(page).getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("menuitem", { name: "Save and keep editing" }).click();
  await expect(editorBar(page).getByRole("button", { name: "Save changes" })).toBeDisabled();
  await expect(editorBar(page)).toBeVisible();
  await cancelEditing(page);
});

test("a locked card can't be moved or deleted; unlocking restores both", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const tools = await select(page, namedBlock(page, KEY, "Photo filters"), "Photo filters");
  await tools.getByRole("button", { name: "Lock Photo filters" }).click();
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("data-locked", "true");
  await expect(editBlock(page, KEY, "filters").getByText("Locked", { exact: true })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Move Photo filters" })).toBeDisabled();
  await expect(tools.getByRole("button", { name: "Delete Photo filters" })).toBeDisabled();
  // The keyboard can't pick it up, and List can't be swapped onto it.
  const filters = namedBlock(page, KEY, "Photo filters");
  await filters.focus();
  await filters.press("Space");
  await expect(editorBar(page).getByRole("status")).toHaveText("Photo filters is locked. Unlock it to move it.");
  const list = namedBlock(page, KEY, "Photo gallery");
  await list.focus();
  await list.press("Space");
  await list.press("ArrowLeft");
  await list.press("Enter");
  await expect(editorBar(page).getByRole("status")).toHaveText("Photo filters is locked. Unlock it first.");
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /row 1, column 1/);
  // Saved locked; unlocking restores Move and Delete.
  await saveAndExit(page);
  expect((await stored())?.blocks.find((block) => block.id === "filters")).toMatchObject({ locked: true });
  await startEditing(page);
  const again = await select(page, namedBlock(page, KEY, "Photo filters"), "Photo filters");
  await again.getByRole("button", { name: "Unlock Photo filters" }).click();
  await expect(again.getByRole("button", { name: "Move Photo filters" })).toBeEnabled();
  await expect(again.getByRole("button", { name: "Delete Photo filters" })).toBeEnabled();
  await moveFilters(page);
  await cancelEditing(page);
});

test("the editor panel floats and docks back; after a reload the editor opens in its default view", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const panel = editorPanel(page);
  await expect(panel).toHaveAttribute("data-mode", "docked");
  await panel.getByRole("button", { name: "Float editor panel" }).click();
  await expect(panel).toHaveAttribute("data-mode", "floating");
  // Drag it by its head.
  const head = panel.locator(".editor-panel-head");
  const start = (await head.boundingBox())!;
  await page.mouse.move(start.x + start.width - 70, start.y + 4);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width + 130, start.y + 104, { steps: 6 });
  await page.mouse.up();
  const moved = (await panel.boundingBox())!;
  expect(moved.x).toBeGreaterThan(start.x + 100);
  // Nothing about the panel is kept; the editor reopens docked.
  await page.reload();
  await startEditing(page);
  await expect(page.locator('[data-mode="floating"]')).toHaveCount(0);
  await expect(editorPanel(page)).toHaveAttribute("data-mode", "docked");
  // Selecting a card shows it on the Inspector tab.
  await openGridPanel(page);
  await select(page, namedBlock(page, KEY, "Photo gallery"), "Photo gallery");
  await expect(inspector(page).getByRole("tab", { name: "Layout" })).toBeVisible();
});

test("Fill the whole space is on by default and can be turned off in the inspector's Layout tab (toggle)", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await select(page, namedBlock(page, KEY, "Photo filters"), "Photo filters");
  await inspector(page).getByRole("tab", { name: "Layout" }).click();
  const fill = inspector(page).getByRole("checkbox", { name: "Fill the whole space" });
  await expect(fill).toBeChecked();
  await fill.uncheck();
  await saveAndExit(page);
  expect((await stored())?.blocks.find((block) => block.id === "filters")).toMatchObject({ fill: false });
  await expect(viewBlock(page, KEY, "filters")).toHaveAttribute("data-fill", "false");
});

test("Preview as a role shows the page as that role sees it, without edit chrome", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PATH);
  const doc = rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0, 1, 1, { visibleTo: ["admin"] })]);
  expect((await putLayout(page, KEY, doc)).status).toBe(200);
  await page.reload();
  await startEditing(page);
  await choose(editorBar(page).getByRole("combobox", { name: "Preview as" }), { label: "Salesperson" });
  await expect(viewBlock(page, KEY, "gallery")).toHaveCount(0);
  await expect(viewBlock(page, KEY, "filters")).toBeVisible();
  await expect(editorPanel(page)).toHaveCount(0);
  await editorBar(page).getByRole("button", { name: "Back to editing" }).click();
  await expect(editBlock(page, KEY, "gallery")).toBeVisible();
  await cancelEditing(page);
});

// ---- headings, text, buttons, filter bars and tables are selectable ----
// ---- their inspectors (button colors, a table's settings in one place) --

// No breadcrumb; the Inspector tab names the selection.
const selectedName = (page: Page) => inspector(page).locator(".editor-inspector-title");
const storedOf = async (pageKey: string) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout as LayoutDoc | undefined);

test("the page header has protected content, layout and visibility settings", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/proposals");
  await startEditing(page);
  await selectElement(page, "Header");
  await expect(selectedName(page)).toHaveText("Header");
  await expect(inspector(page).getByRole("tab", { name: "Style", exact: true })).toHaveCount(0);
  await expect((await inspectorTab(page, "Content")).getByLabel("Title", { exact: true })).toHaveValue("Proposals");
  await expect((await inspectorTab(page, "Visibility")).getByLabel("Show header")).toBeChecked();
  await expect(page.getByRole("button", { name: "Delete Header", exact: true })).toHaveCount(0);
  await cancelEditing(page);
});

test("a filter bar and a table are selected, hidden, and Undo brings them back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/staff");
  await startEditing(page);
  const bar = await selectElement(page, "Filter bar");
  await page.getByRole("toolbar", { name: "Filter bar tools" }).getByRole("button", { name: "Hide Filter bar", exact: true }).click();
  await expect(bar).toHaveCount(0);
  await editorBar(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator("[data-selectable]").and(page.getByRole("group", { name: "Filter bar" })).first()).toBeVisible();

  const table = page.locator('[data-layout-table="staff.staff-directory"]').first();
  await table.focus();
  await table.press("Enter");
  const name = (await table.getAttribute("aria-label"))!;
  await page.getByRole("toolbar", { name: `${name} tools` }).getByRole("button", { name: `Hide ${name}`, exact: true }).click();
  await expect(page.getByRole("table")).toHaveCount(0);
  await editorBar(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await cancelEditing(page);
});

test("Esc from a card's heading selects the card, then clears the selection", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await startEditing(page);
  await selectElement(page, "Notes title");
  await expect(selectedName(page)).toHaveText(/Notes title$/);
  await page.keyboard.press("Escape");
  await expect(selectedName(page)).not.toContainText("Notes title");
  await expect(page.getByRole("toolbar", { name: /tools$/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(selectedName(page)).toHaveText("Nothing selected");
  await expect(page.getByRole("toolbar", { name: /tools$/ })).toHaveCount(0);
  await cancelEditing(page);
});

test("a table's columns, filters and rows per page change from one inspector and Save keeps them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/staff");
  await startEditing(page);
  const table = page.locator('[data-layout-table="staff.staff-directory"]').first();
  await table.focus();
  await table.press("Enter");
  const content = await inspectorTab(page, "Content");
  await content.getByRole("region", { name: "Columns" }).getByRole("checkbox", { name: "Show Notes", exact: true }).check();
  await content.getByRole("region", { name: "Filters" }).getByRole("button", { name: "Hide Has a car filter" }).click();
  await choose(content.getByRole("combobox", { name: "Rows per page default" }), "25");
  await saveAndExit(page);
  await expect(page.getByRole("columnheader", { name: "Notes" })).toBeVisible();
  const saved = (await storedOf("staff.list"))!;
  expect(saved.tables["staff.staff-directory"]).toMatchObject({ pageSize: 25 });
  expect(saved.tables["staff.staff-directory"].columns.map((column) => column.key)).toContain("notes");
  await page.reload();
  await expect(page.getByLabel("Has a car", { exact: true })).toHaveCount(0);
});

test("switching a custom card's source keeps the fields the new source has and names the dropped ones", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/sales/overview");
  await startEditing(page);
  const content = await addCard(page);
  await content.getByRole("checkbox", { name: "Show Guests" }).check();
  await choose(content.getByRole("combobox", { name: "Shows" }), "list:tasks");
  await expect(content.getByText(/^Not in this source, so dropped:/)).toHaveText("Not in this source, so dropped: Guests.");
  // A field the tasks source also has stays picked.
  await expect(content.getByRole("checkbox", { name: /^Show (Title|Task)$/ }).first()).toBeChecked();
  await cancelEditing(page);
});

