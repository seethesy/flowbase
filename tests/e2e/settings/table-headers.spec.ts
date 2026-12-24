import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { builtin, editBlock, editGrid, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { addCard, inspectorTab, saveAndExit, startEditing, tableSettings } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Every organizer and every built-in table shows a named header by
// default; the editor renames it and shows or hides it (Style › Show header),
// apart from a table's column header row. At 1280 × 800 with the editor open.

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
const stored = async (pageKey: string) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout as LayoutDoc | undefined);

// Inventory › Photos with Photo filters and Photo gallery in row 1 and an empty row 2.
async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
  const doc = rowsDoc([row([5000, 5000], 3000), row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]);
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload({ waitUntil: "networkidle" });
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
}
const organizerId = async (page: Page, prefix: "card" | "note") =>
  (await editGrid(page, KEY).locator(`[data-block-id^=${prefix}-]`).first().getAttribute("data-block-id"))!;
const header = (page: Page, id: string, name: string) => editBlock(page, KEY, id).getByRole("heading", { name, exact: true });

test("a new Table organizer shows a Table header, and the name it is given after reload", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await seed(page);
  await startEditing(page);
  const content = await addCard(page, "Table");
  await expect(content.getByLabel("Title", { exact: true })).toHaveValue("Table");
  const id = await organizerId(page, "card");
  await expect(header(page, id, "Table")).toBeVisible();
  const style = await inspectorTab(page, "Style");
  await expect(style.getByRole("checkbox", { name: "Show Header" })).toBeChecked();
  await expectNoCrowding(editBlock(page, KEY, id));
  await (await inspectorTab(page, "Content")).getByLabel("Title", { exact: true }).fill("Open Orders");
  await saveAndExit(page);
  await page.reload({ waitUntil: "networkidle" });
  await expect(viewBlock(page, KEY, id).getByRole("heading", { name: "Open Orders", exact: true })).toBeVisible();
});

test("Show header off hides a Note's bar; on brings it back with the same name", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await seed(page);
  await startEditing(page);
  await addCard(page, "Note");
  const id = await organizerId(page, "note");
  await expect(header(page, id, "Note")).toBeVisible();
  const style = await inspectorTab(page, "Style");
  const show = style.getByRole("checkbox", { name: "Show Header" });
  await show.uncheck();
  await expect(header(page, id, "Note")).toHaveCount(0);
  await show.check();
  await expect(header(page, id, "Note")).toBeVisible();
  await expectNoCrowding(editBlock(page, KEY, id));
  await saveAndExit(page);
  const note = (await stored(KEY))?.blocks.find((block) => block.id === id);
  expect(note).toMatchObject({ card: { title: "Note" } });
  expect(note?.style?.titleHidden).toBeUndefined();
  await expect(viewBlock(page, KEY, id).getByRole("heading", { name: "Note", exact: true })).toBeVisible();
});

test("the task tables are named: the dashboard's cards and the All tasks list", async ({ page }) => {
  // Each list draws its table (and so its bar) once it has a task.
  await browserDb((db) => createTask(db, null, taskInputSchema.parse({ managerIds: [], title: "Stack chairs", assigneeIds: [seedUsers[0].id] })));
  await page.goto("/#/tasks");
  for (const name of ["All Tasks", "My Tasks", "Managing", "Needs approval"])
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /Stack chairs/ }).first()).toBeVisible();
  // Each dashboard card's heading is its table's name: no second bar inside it.
  await expect(page.locator(".layout-table-title")).toHaveCount(0);
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("group", { name: "All Tasks", exact: true }).locator(".layout-table-title")).toHaveText("All Tasks");
});

test("a built-in table is renamed, its column header row hides on its own, and Show header hides the bar", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staff");
  const bar = page.locator(".layout-table-title");
  // The default name "Staff" repeats the page title (Staff directory),
  // so the bar starts hidden; a name of its own shows it.
  await expect(page.locator("table").first()).toBeVisible();
  await expect(bar).toHaveCount(0);
  await startEditing(page);
  const content = await tableSettings(page);
  // The table's Content tab starts with Title and Show header.
  await content.getByLabel("Title", { exact: true }).fill("Our team");
  await content.getByRole("checkbox", { name: "Show the Header Row" }).uncheck();
  await expect(bar).toHaveText("Our team");
  // The name is the first line inside the table's own card.
  await expect(page.locator(".table-card").first().locator(".table-card-head .layout-table-title")).toHaveText("Our team");
  await expectNoCrowding(page.locator(".table-card-head").first());
  await expectNoCrowding(content.locator(".layout-card-heading"));
  await expect(content.getByRole("checkbox", { name: "Show Header" })).toBeChecked();
  await saveAndExit(page);
  await expect(page.locator("table thead").first()).toHaveClass(/sr-only/);
  await expect(bar).toHaveText("Our team");
  expect((await stored("staff.list"))?.tables["staff.staff-directory"]).toMatchObject({ title: "Our team", headerHidden: true });

  await startEditing(page);
  await tableSettings(page);
  await (await inspectorTab(page, "Style")).getByRole("checkbox", { name: "Show Header" }).uncheck();
  await saveAndExit(page);
  await expect(bar).toHaveCount(0);
  // Hidden, the name still labels the table.
  await expect(page.getByRole("group", { name: "Our team", exact: true })).toBeVisible();
});
