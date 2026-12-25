import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { caughtUp } from "../settled";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import { isNull } from "drizzle-orm";
import { tasks as taskRows } from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { businessDay } from "../business-day";

// Task clicks show at once; one request archives many.

const admin = seedUsers[0];
const seedTasks = (inputs: TaskInput[]) =>
  browserDb(async (db) => {
    const ids: string[] = [];
    for (const input of inputs) ids.push(await createTask(db, null, taskInputSchema.parse({ managerIds: [], ...input })));
    return ids;
  });
const table = (page: Page) => page.getByRole("table").first();
const row = (page: Page, title: string) => table(page).getByRole("row", { name: new RegExp(title) });
// The Tasks dashboard's All Tasks keeps a done task listed (green); Team tasks
// (/tasks/all) shows open tasks only.
const allTasks = (page: Page) => page.getByRole("region", { name: "All Tasks" });
const dashboardRow = (page: Page, title: string) => allTasks(page).getByRole("row", { name: new RegExp(title) });
const dueSoon = () => businessDay().at("12:00", 3).toISOString();
// Delays every task save (not loads) by 1.5 s.
const slowTaskSaves = (page: Page) =>
  page.route((url) => url.pathname.startsWith("/api/tasks/"), async (route) => {
    if (route.request().method() !== "GET") await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });

// Three selected tasks leave at once, in one request; Undo brings them back.
test("deletes three selected tasks at once in one request, and Undo restores them", async ({ page }) => {
  await seedTasks(["Stack chairs", "Fold napkins", "Polish trays", "Count linens"].map((title) => ({ title, assigneeIds: [admin.id] })));
  await slowTaskSaves(page);
  const archives: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET" && path.startsWith("/api/tasks/")) archives.push(path);
  });
  await page.goto("/#/tasks/all");
  for (const title of ["Stack chairs", "Fold napkins", "Polish trays"])
    await row(page, title).getByRole("cell").nth(2).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Selected Rows" });
  await expect(bar).toContainText("3 Selected");
  await bar.getByRole("button", { name: "Delete" }).click();
  // Gone before the 1.5 s save answers.
  for (const title of ["Stack chairs", "Fold napkins", "Polish trays"])
    await expect(row(page, title)).toHaveCount(0, { timeout: 1000 });
  await expect(row(page, "Count linens")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "3 deleted." })).toBeVisible();
  expect(archives).toEqual(["/api/tasks/archive"]);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(taskRows).where(isNull(taskRows.archivedAt))).length)).toBe(1);

  await page.getByRole("button", { name: "Undo" }).click();
  for (const title of ["Stack chairs", "Fold napkins", "Polish trays"])
    await expect(row(page, title)).toBeVisible();
  expect(archives).toEqual(["/api/tasks/archive", "/api/tasks/restore"]);
});

// Done in the table and Status on the task page show the new state at once.
test("shows Done in the table and a new Status on the task page at once while the save is slow", async ({ page }) => {
  const [taskId] = await seedTasks([{ title: "Wipe tables", assigneeIds: [admin.id], dueAt: dueSoon() }]);
  await slowTaskSaves(page);
  await page.goto("/#/tasks");
  await allTasks(page).getByRole("checkbox", { name: "Done: Wipe tables" }).check();
  await expect(dashboardRow(page, "Wipe tables")).toHaveClass(/task-row--done/, { timeout: 1000 });
  await expect.poll(() => browserDb(async (db) => (await db.select().from(taskRows))[0].status)).toBe("done");

  await page.goto(`/#/tasks/${taskId}`);
  const status = page.getByRole("combobox", { name: "Status", exact: true });
  await expect(status).toContainText("Done");
  await choose(status, "in_progress");
  await expect(status).toContainText("In Progress", { timeout: 1000 });
  await expect.poll(() => browserDb(async (db) => (await db.select().from(taskRows))[0].status)).toBe("in_progress");
  await expect(status).toContainText("In Progress");
});

// After one click the Tasks dashboard is fetched at most once, not twice.
test("fetches the task list at most once after ticking Done", async ({ page }) => {
  await seedTasks([{ title: "Sweep the dock", assigneeIds: [admin.id], dueAt: dueSoon() }]);
  await page.goto("/#/tasks");
  await expect(dashboardRow(page, "Sweep the dock")).toBeVisible();
  let fetches = 0;
  page.on("request", (request) => {
    if (request.method() === "GET" && new URL(request.url()).pathname === "/api/tasks/dashboard") fetches += 1;
  });
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && new URL(response.url()).pathname.startsWith("/api/tasks/"));
  await allTasks(page).getByRole("checkbox", { name: "Done: Sweep the dock" }).check();
  await saved;
  // A follow-up load would start as the page takes the save's answer.
  await caughtUp(page);
  expect(fetches).toBeLessThanOrEqual(1);
  await expect(dashboardRow(page, "Sweep the dock")).toHaveClass(/task-row--done/);
});

// verification: the task table is uncrowded at 1280×800 with the editor open.
test("the task table is uncrowded at 1280×800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedTasks([{ title: "Label bins", assigneeIds: [admin.id], dueAt: dueSoon() }]);
  await page.goto("/#/tasks");
  await allTasks(page).getByRole("checkbox", { name: "Done: Label bins" }).check();
  await expect(dashboardRow(page, "Label bins")).toHaveClass(/task-row--done/);
  await startEditing(page);
  await expectNoCrowding(dashboardRow(page, "Label bins"));
});
