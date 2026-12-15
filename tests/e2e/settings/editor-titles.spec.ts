import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { boxOf, builtin, editBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { addCard, blockTab, inspectorTab, saveAndExit, selectElement, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Editor titles: new organizers line
// up with built-in cards and a Note is named once; one title per
// table, edited where the card's title is; each Tasks dashboard card
// keeps its own table settings. At 1280 × 800 with the editor open.

const stored = async (pageKey: string) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout as LayoutDoc | undefined);
const DASH = "dashboard.home";
const TASKS = "tasks.dashboard";
const TABLE = "tasks.dashboard.table";
const surface = (page: Page, pageKey: string, id: string) => viewBlock(page, pageKey, id).locator(".panel, .dashboard-card").first();
const fontSize = (page: Page, pageKey: string, id: string) =>
  viewBlock(page, pageKey, id).locator("h2").first().evaluate((element) => getComputedStyle(element).fontSize);
const addTasks = (titles: string[]) =>
  browserDb(async (db) => {
    for (const title of titles) await createTask(db, null, taskInputSchema.parse({ title, managerIds: [], assigneeIds: [seedUsers[0].id] }));
  });

// A saved page grid, so view mode draws the page's blocks in its grid (with no
// saved layout, a page draws its code's own arrangement).
async function seed(page: Page, path: string, pageKey: string, ids: string[]) {
  await page.goto(path);
  const doc = rowsDoc(ids.map(() => row([10000], 3000)), ids.map((id, y) => builtin(id, 0, y)));
  const result = await putLayout(page, pageKey, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload({ waitUntil: "networkidle" });
  await expect(viewBlock(page, pageKey, ids[0])).toBeVisible();
}
const seedDashboard = (page: Page) => seed(page, "/#/", DASH, ["working-staff"]);
const seedTasks = (page: Page) => seed(page, "/#/tasks", TASKS, ["all-tasks", "my-tasks"]);

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("a new Card under a built-in dashboard card has its heading size and its left and right edges", async ({ page }) => {
  await seedDashboard(page);
  await startEditing(page);
  await addCard(page, "Card");
  await saveAndExit(page);
  const id = (await stored(DASH))!.blocks.find((block) => block.kind === "card")!.id;
  await expect(surface(page, DASH, id)).toBeVisible();
  const [builtin, card] = [await boxOf(surface(page, DASH, "working-staff")), await boxOf(surface(page, DASH, id))];
  expect(Math.abs(card.x - builtin.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(card.x + card.width - (builtin.x + builtin.width))).toBeLessThanOrEqual(1);
  expect(await fontSize(page, DASH, id)).toBe(await fontSize(page, DASH, "working-staff"));
  // Fit spacing is no spacing of its own: nothing is saved for it.
  expect((await stored(DASH))!.blocks.find((block) => block.id === id)?.style).toBeUndefined();
});

test("a new Note says Note once; its Grid tab is Inside this card with one + Column and hints; Show header has room", async ({ page }) => {
  await seedDashboard(page);
  await startEditing(page);
  const content = await addCard(page, "Note");
  const id = (await page.locator(`[data-grid-key="page:${DASH}"][data-block-id^=note-]`).first().getAttribute("data-block-id"))!;
  // The standard gap under Show header.
  const show = content.getByRole("checkbox", { name: "Show header" });
  const next = content.getByText("Content", { exact: true });
  const [a, b] = [await boxOf(show.locator("xpath=ancestor::label[1]")), await boxOf(next)];
  expect(b.y - (a.y + a.height)).toBeGreaterThanOrEqual(12);
  await expectNoCrowding(content);
  // The Grid tab.
  const grid = await inspectorTab(page, "Grid");
  await expect(grid.getByText("Inside this card", { exact: true })).toBeVisible();
  await expect(grid.getByText(/^Grid: /)).toHaveCount(0);
  // The row's own "+ Column" (named "Add a column to row 1"), and no second one in its quick actions.
  await expect(grid.getByRole("button", { name: /^Add a column to/ })).toHaveCount(1);
  await expect(grid.getByRole("button", { name: "+ Column", exact: true })).toHaveCount(0);
  await expect(grid.getByText("Merge down: the picked cell takes in the cell below it.")).toBeVisible();
  await expect(grid.getByText("Split a cell: one cell of this row becomes two, one above the other.")).toBeVisible();
  await expectNoCrowding(grid.getByRole("group", { name: "Picked cells" }));
  await saveAndExit(page);
  // "Note" in its header only, and no other name saved.
  const note = viewBlock(page, DASH, id);
  await expect(note.getByRole("heading", { name: "Note", exact: true })).toHaveCount(1);
  await expect(note.getByText(/Notes?/)).toHaveCount(1);
  const saved = JSON.stringify((await stored(DASH))!.blocks.find((block) => block.id === id));
  expect(saved.match(/"Notes?"/g)).toEqual(['"Note"']);
});

test("a built-in card's Content tab starts with Title, which renames its heading; no internal key shows", async ({ page }) => {
  await addTasks(["Stack chairs"]);
  await seedTasks(page);
  await expect(viewBlock(page, TASKS, "my-tasks")).toBeVisible();
  await startEditing(page);
  const content = await blockTab(page, "My tasks", "Content");
  const title = content.getByRole("textbox", { name: "Title", exact: true });
  await expect(content.getByRole("textbox").first()).toHaveAccessibleName("Title");
  // The wording editor (chips for values) is a text box, not an <input>.
  await expect(title).toHaveText("My tasks");
  await expect(content.getByRole("checkbox", { name: "Show header" })).toBeChecked();
  await expectNoCrowding(content);
  // Edit words on the card's heading shows its words, not its key.
  const heading = (await selectElement(page, "My tasks title")).locator("[data-copy-id]").first();
  const key = (await heading.getAttribute("data-copy-id"))!;
  await heading.dblclick();
  const editor = page.getByRole("dialog", { name: "Edit text" });
  await expect(editor).toBeVisible();
  await expect(editor).not.toContainText(key);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  const again = await blockTab(page, "My tasks", "Content");
  await again.getByRole("textbox", { name: "Title", exact: true }).fill("Mine to do");
  await saveAndExit(page);
  await page.reload({ waitUntil: "networkidle" });
  await expect(viewBlock(page, TASKS, "my-tasks").getByRole("heading", { name: "Mine to do", exact: true })).toBeVisible();
  await expect(viewBlock(page, TASKS, "all-tasks").getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
});

test("a table's name, Search and Export CSV are one line inside its card; a titled card shows one title", async ({ page }) => {
  await addTasks(["Stack chairs", "Fold linens", "Polish trays", "Load the truck", "Count glasses", "Sweep the dock", "Charge radios", "Label coolers", "Café order"]);
  // Each Tasks dashboard card's heading is its table's only title.
  await seedTasks(page);
  const all = viewBlock(page, TASKS, "all-tasks");
  await expect(all.getByRole("row", { name: /Stack chairs/ })).toBeVisible();
  await expect(all.getByText("All tasks", { exact: true })).toHaveCount(1);
  await expect(all.locator(".layout-table-title")).toHaveCount(0);
  // Team tasks' table, its head line inside its card.
  await page.goto("/#/tasks/all");
  const card = page.locator(".table-card").first();
  const head = card.locator(".table-card-head");
  await expect(head.locator(".layout-table-title")).toHaveText("All tasks");
  await expect(head.getByRole("textbox", { name: "Search", exact: true })).toBeVisible();
  const parts = [head.locator(".layout-table-title"), head.getByRole("textbox", { name: "Search", exact: true })];
  const tops = await Promise.all(parts.map(async (part) => { const box = await boxOf(part); return box.y + box.height / 2; }));
  expect(Math.abs(tops[0] - tops[1])).toBeLessThanOrEqual(4);
  await startEditing(page);
  await expectNoCrowding(head);
});

test("hiding a column in one Tasks dashboard card leaves the other cards as they were", async ({ page }) => {
  await addTasks(["Stack chairs"]);
  // Saved before one shared setting, still applied to every card.
  await seedTasks(page);
  const mine = viewBlock(page, TASKS, "my-tasks");
  const all = viewBlock(page, TASKS, "all-tasks");
  await expect(mine.getByRole("columnheader", { name: /Position/ })).toBeVisible();
  await startEditing(page);
  const table = editBlock(page, TASKS, "my-tasks").locator("[data-layout-table]").first();
  await table.focus();
  await table.press("Enter");
  await expect(table).toHaveAttribute("data-selected", "true");
  const content = await inspectorTab(page, "Content");
  await content.getByRole("region", { name: "Columns" }).getByRole("checkbox", { name: "Show Position", exact: true }).uncheck();
  await saveAndExit(page);
  await expect(mine.getByRole("columnheader", { name: /Position/ })).toHaveCount(0);
  await expect(all.getByRole("columnheader", { name: /Position/ })).toBeVisible();
  const doc = (await stored(TASKS))!;
  expect(doc.tables[TABLE]).toBeUndefined();
  expect(doc.tables[`${TABLE}.my-tasks`]?.columns.map((column) => column.key)).not.toContain("position");
});
