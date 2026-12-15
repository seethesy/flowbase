import type { Page } from "@playwright/test";
import { setTime, shownTime, timeGroup } from "../time-input";
import { choose, optionTexts } from "../dropdown";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { and, eq, isNull } from "drizzle-orm";
import { taskAssignees, tasks as taskRows, users } from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { businessDay } from "../business-day";

// Task lists, delegation, the dashboard and templates (FLOW-59/60/61/62) on the
// real Worker and database. seedUsers: each role full-time then part-time.

const admin = seedUsers[0];
const kitchenLead = seedUsers.find(
  (u) => u.role === "kitchen_lead",
)!;
const fullTimeStaff = seedUsers.find(
  (u) => u.role === "staff",
)!;
const partTimeStaff = seedUsers.find(
  (u) => u.role === "part_time_staff",
)!;

const seedTasks = (inputs: TaskInput[]) =>
  browserDb(async (db) => {
    const ids: string[] = [];
    for (const input of inputs)
      ids.push(await createTask(db, null, taskInputSchema.parse("managerIds" in input || "overseerId" in input ? input : { ...input, managerIds: [] })));
    return ids;
  });
const today = () => utcToBusinessTime(new Date()).date;
// The task page (FLOW-832: one page-wide Edit).
const pageKey = "tasks.detail";
const taskCards = ["at-a-glance", "details", "notes", "assignments", "comments", "attachments"];
const inDays = (days: number, time = "12:00") =>
  businessTimeToUtc(addLocalDays(today(), days), time).toISOString();

test("FLOW-343: All Tasks filters by several roles and remembers them on reload", async ({ page }) => {
  await seedTasks([
    { title: "Admin task", assigneeIds: [admin.id] },
    { title: "Kitchen task", assigneeIds: [kitchenLead.id] },
    { title: "Staff task", assigneeIds: [fullTimeStaff.id] },
  ]);
  await page.goto("/#/");
  const card = page.locator(".dashboard-card--all-tasks");
  const filter = card.getByRole("combobox", { name: "Filter All Tasks by role" });
  await filter.click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("kitchen");
  await page.getByRole("option", { name: "Kitchen Lead" }).click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("staff");
  await page.getByRole("option", { name: "Staff", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(card.getByRole("link", { name: "Kitchen task" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Staff task" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Admin task" })).toHaveCount(0);
  await expect(page).toHaveURL(/role=kitchen_lead%2Cstaff/);
  await page.reload();
  await expect(filter).toHaveAttribute("data-value", "kitchen_lead,staff");
});

test("adds, claims, completes and filters tasks, and saves a view (FLOW-59)", async ({
  page,
}) => {
  await seedTasks([
    { title: "Polish chafing dishes", type: "kitchen", overseerId: kitchenLead.id },
    { title: "Load truck 2", type: "prep", assigneeIds: [fullTimeStaff.id] },
  ]);
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("heading", { name: "Team tasks" })).toBeVisible();
  // The task table (FLOW-345): one title link per row.
  const tasks = page.getByRole("region", { name: "Tasks" });
  await expect(tasks.locator("a.task-title")).toHaveText(["Load truck 2", "Polish chafing dishes"]);

  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill("Call the florist");
  await choose(form.getByLabel("Type"), { label: "Core team" });
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(form).toBeHidden();
  await expect(tasks.getByRole("link", { name: "Call the florist" })).toBeVisible();

  // Pick up: the Admin is now on it, so Pick up goes away.
  await page.getByRole("button", { name: "Pick up Polish chafing dishes" }).click();
  await expect(page.getByRole("button", { name: "Pick up Polish chafing dishes" })).toHaveCount(0);

  // Filters combine, and a saved view brings them back. FLOW-586: Type and
  // Assignee pick any number; Clear empties them.
  await choose(page.getByRole("combobox", { name: "Type", exact: true }), ["kitchen"]);
  await expect(page.getByRole("combobox", { name: "Type", exact: true })).toHaveText("Type · 1");
  await choose(page.getByRole("combobox", { name: "Assignee", exact: true }), [admin.id]);
  await expect(tasks.locator("a.task-title")).toHaveText(["Polish chafing dishes"]);
  // FLOW-735: the Saved views menu from Leads: "Save view" names the filters.
  const savedViews = page.getByRole("combobox", { name: "Saved views" });
  await savedViews.click();
  await page.getByRole("textbox", { name: "Name this view" }).fill("My kitchen work");
  await page.getByRole("textbox", { name: "Name this view" }).press("Enter");
  await expect(savedViews).toHaveText("My kitchen work");
  await page.getByRole("button", { name: "Clear all filters" }).click();
  await expect(page.getByRole("button", { name: "Clear all filters" })).toBeDisabled();
  await expect(tasks.locator("a.task-title")).toHaveCount(3);
  await choose(savedViews, { label: "My kitchen work" });
  await expect(tasks.locator("a.task-title")).toHaveText(["Polish chafing dishes"]);

  // The check circle marks it done (FLOW-345): done tasks leave the open list.
  await page.getByRole("checkbox", { name: "Done: Polish chafing dishes" }).check();
  await expect(page.getByText("No tasks match these filters.")).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["done"]);
  await expect(tasks.locator("a.task-title")).toHaveText(["Polish chafing dishes"]);
});

// FLOW-366: the form starts with the current user as manager and assignee and
// empty Type, Event, Due date and Due time; roles that can't manage tasks still
// get the configured default managers (FLOW-324).
test("FLOW-366: new tasks default to me, then FLOW-324's saved managers for others", async ({ page, browser }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await expect.poll(async () => drawer.getByLabel("Managers").getAttribute("data-value")).toBe(admin.id);
  await expect.poll(async () => drawer.getByLabel("Assign to").getAttribute("data-value")).toBe(admin.id);
  await expect(drawer.getByLabel("Type")).toHaveAttribute("data-value", "none");
  await expect(drawer.getByLabel("Event")).toHaveAttribute("data-value", "");
  await expect(drawer.getByLabel("Due date")).toHaveValue("");
  expect(await shownTime(drawer, "Due time")).toBe("");
  await expect(drawer.getByLabel("SOP")).toHaveCount(0);
  await drawer.getByRole("button", { name: "Cancel" }).click();

  const admins = seedUsers.filter((user) => user.role === "admin");
  await page.goto("/#/settings?view=company&tab=defaults");
  await choose(page.getByLabel("Default task managers"), { label: "Specific people" });
  const named = admins.slice(0, 2);
  await choose(page.getByLabel("Specific task managers"), named.map((user) => user.id));
  await page.getByRole("button", { name: "Save defaults" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Defaults saved." })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: kitchenLead.id });
  await other.goto("/#/tasks/all");
  await other.getByRole("button", { name: "New task" }).click();
  await expect.poll(async () => (await other.getByRole("dialog").getByLabel("Managers").getAttribute("data-value"))?.split(",").sort())
    .toEqual(named.map((user) => user.id).sort());
  await context.close();
});

test("FLOW-366: a new task saves its notes and type none", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Count the chairs");
  await drawer.getByLabel("Notes").fill("Folding chairs only.");
  await drawer.getByRole("button", { name: "Add task" }).click();
  await expect(drawer).toBeHidden();
  await page.getByRole("link", { name: "Count the chairs" }).click();
  // FLOW-609: the Notes card shows the notes; its own Edit makes them a textarea.
  await expect(page.locator('[data-block-id="notes"]')).toContainText("Folding chairs only.");
  const [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Count the chairs")));
  expect(row.type).toBe("none");
});

databaseTest("part-time staff see their own and unassigned tasks, and pick one up (FLOW-59 AC1, FLOW-272)", async ({ page }) => {
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  await seedTasks([
    { title: "Fold napkins", assigneeIds: [partTimeStaff.id], dueAt: inDays(1) },
    { title: "Someone else's task", assigneeIds: [fullTimeStaff.id] },
    { title: "Sweep the loading dock" },
  ]);
  await page.goto("/#/tasks");
  await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Team tasks" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "My Tasks" })).toContainText("Fold napkins");
  await page.getByRole("region", { name: "All Tasks" }).getByRole("link", { name: "View all" }).click();
  await expect(page.getByRole("heading", { name: "All tasks" })).toBeVisible();
  const tasks = page.getByRole("region", { name: "Tasks" });
  // FLOW-750: soonest due first; a task with no due date last.
  await expect(tasks.locator("a.task-title")).toHaveText(["Fold napkins", "Sweep the loading dock"]);
  // Nothing on someone else's task offers a way to take it; their own offers
  // Drop in its row menu (FLOW-750).
  await expect(page.getByRole("button", { name: /^Pick up Someone else's task/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pick up Fold napkins" })).toHaveCount(0);
  expect(await optionTexts(page.getByRole("combobox", { name: "More for Fold napkins" }))).toEqual(["Drop"]);
  await page.getByRole("button", { name: "Pick up Sweep the loading dock" }).click();
  await expect(page.getByRole("button", { name: "Pick up Sweep the loading dock" })).toHaveCount(0);
  await page.goto("/#/tasks");
  await expect(page.getByRole("region", { name: "My Tasks" })).toContainText("Sweep the loading dock");
});

databaseTest("a Sales Manager can join a task someone else holds (FLOW-344 AC2)", async ({ page }) => {
  const manager = seedUsers.find((u) => u.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  const [taskId] = await seedTasks([{ title: "Hold the door", assigneeIds: [fullTimeStaff.id] }]);
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "Pick up Hold the door" }).click();
  await expect(page.getByRole("combobox", { name: "More for Hold the door" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pick up Hold the door" })).toHaveCount(0);
  await page.goto(`/#/tasks/${taskId}`);
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: manager.name })).toBeVisible();
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: fullTimeStaff.name })).toBeVisible();
});

test("delegates from Needs delegation, then reassigns on the task (FLOW-60/61)", async ({
  page,
}) => {
  const event = { ...fallGala(), date: addLocalDays(today(), 5) };
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTasks([
    { title: "Build the bar", type: "production", eventId: event.id },
    { title: "Late task", assigneeIds: [admin.id], dueAt: inDays(-1) },
  ]);
  await page.goto("/#/tasks");
  // My Tasks is one table (FLOW-345): the overdue task's row is pastel red.
  const mine = page.getByRole("region", { name: "My Tasks" });
  await expect(mine.getByRole("row", { name: /Late task/ })).toHaveClass(/task-row--overdue/);
  const needs = page.getByRole("region", { name: "Needs Delegation" });
  await expect(needs).toContainText("Build the bar");
  await choose(needs.getByLabel("Assign Build the bar to"), fullTimeStaff.id);
  await needs.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(needs).toContainText("Every task coming up has someone on it.");
  // The Admin assigned it, so the Admin oversees it (AC1).
  const overseeing = page.getByRole("region", { name: "Managing" });
  await expect(overseeing).toContainText("Build the bar");
  await expect(overseeing).toContainText(fullTimeStaff.name);

  // View all opens the list of the same tasks (FLOW-61 AC2).
  await mine.getByRole("link", { name: "View all" }).click();
  await expect(page.getByRole("region", { name: "Tasks" }).locator("a.task-title")).toHaveText(["Late task"]);

  await page.goto("/#/tasks");
  await overseeing.getByRole("link", { name: "Build the bar" }).click();
  // FLOW-832: reassigning is in the page's Edit.
  await editRecord(page, pageKey);
  await choose(block(page, "details").getByRole("combobox", { name: "Assigned to", exact: true }), [kitchenLead.id]);
  await saveRecord(page, pageKey);
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: kitchenLead.name })).toBeVisible();
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: fullTimeStaff.name })).toHaveCount(0);
});

test("builds a task template and applies it to an event once (FLOW-62)", async ({ page }) => {
  const event = { ...fallGala(), date: "2026-09-17", startTime: "18:00" };
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto("/#/tasks/templates");
  await page.getByRole("button", { name: "New template" }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Template name").fill("Balloon arch (Large)");
  const first = editor.getByRole("listitem", { name: "Task 1" });
  await first.getByLabel("Task", { exact: true }).fill("Order balloons");
  await first.getByLabel("Days", { exact: true }).fill("14");
  await editor.getByRole("button", { name: "Add another task" }).click();
  const second = editor.getByRole("listitem", { name: "Task 2" });
  await second.getByLabel("Task", { exact: true }).fill("Inflate and build the frame");
  await setTime(second, "Time for step 2", "16:00");
  await expect(second).toContainText("Day before 4:00 PM");
  await editor.getByRole("button", { name: "Save template" }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByRole("heading", { name: "Balloon arch (Large)" })).toBeVisible();
  await expect(page.getByText("T-14 days · Production")).toBeVisible();

  // FLOW-601: the event's Tasks card is on Operations.
  await page.goto(`/#/events/${event.id}/operations`);
  await choose(page.getByLabel("Task template"), { label: "Balloon arch (Large)" });
  await page.getByRole("button", { name: "Apply template" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added 2 tasks." })).toBeVisible();
  // FLOW-719: the Tasks card is the shared task table (Task, Status, Assigned to, Due).
  const tasks = page.getByRole("region", { name: "Event tasks" });
  const balloons = tasks.getByRole("row", { name: /Order balloons/ });
  await expect(balloons).toContainText("Sep 3, 2026");
  await expect(balloons).toContainText("6:00 PM");
  const frame = tasks.getByRole("row", { name: /Inflate and build the frame/ });
  await expect(frame).toContainText("Sep 16, 2026");
  await expect(frame).toContainText("4:00 PM");
  await page.getByRole("button", { name: "Apply template" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Added 0 tasks; 2 already on this event." }),
  ).toBeVisible();
  await expect(tasks.locator("tbody").getByRole("row")).toHaveCount(2);
});

// FLOW-345 on the Tasks subtab's tables: the check circle, row colors, Pick up /
// Drop, Delete with Undo, and the searchable assignee multi-select.
test("task tables: done turns the row green, Pick up becomes Drop, Delete has Undo (FLOW-345 AC2–AC5)", async ({ page }) => {
  // One business day for the seed and the clock (FLOW-549): reading "today"
  // twice could seed one day and pin the page to the next around midnight.
  const day = businessDay();
  await seedTasks([
    { title: "Today task", assigneeIds: [admin.id], dueAt: day.at("23:30").toISOString() },
    { title: "Open task", assigneeIds: [fullTimeStaff.id], dueAt: day.at("12:00", 3).toISOString() },
  ]);
  // The page's clock is noon that day (business time), so "due today at 23:30"
  // is still to come whenever the test runs (it read as overdue after 23:30).
  await page.clock.setFixedTime(day.at("12:00"));
  await page.goto("/#/tasks");
  const all = page.getByRole("region", { name: "All Tasks" });
  await expect(all.getByRole("row", { name: /Today task/ })).toHaveClass(/task-row--today/);

  // AC2: done → green, struck through, still listed.
  await all.getByRole("checkbox", { name: "Done: Today task" }).check();
  const done = all.getByRole("row", { name: /Today task/ });
  await expect(done).toHaveClass(/task-row--done/);
  await expect(done.locator("a.task-title")).toHaveCSS("text-decoration-line", "line-through");
  // Un-done brings it back to To do.
  await all.getByRole("checkbox", { name: "Done: Today task" }).uncheck();
  await expect(all.getByRole("row", { name: /Today task/ })).not.toHaveClass(/task-row--done/);

  // AC4: Pick up adds me, then Drop (in the row menu, FLOW-750) removes only me.
  const menu = all.getByRole("combobox", { name: "More for Open task" });
  await all.getByRole("button", { name: "Pick up Open task" }).click();
  await expect(all.getByRole("button", { name: "Pick up Open task" })).toHaveCount(0);
  await expect(all.getByRole("row", { name: /Open task/ })).toContainText(fullTimeStaff.name);
  await choose(menu, { label: "Drop" });
  await expect(all.getByRole("button", { name: "Pick up Open task" })).toBeVisible();
  await expect(all.getByRole("row", { name: /Open task/ })).toContainText(fullTimeStaff.name);

  // AC5: Delete (in the row menu) removes the row; Undo restores it.
  await choose(menu, { label: "Delete" });
  await expect(all.getByRole("row", { name: /Open task/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(all.getByRole("row", { name: /Open task/ })).toBeVisible();
});

test("assignees edit inline with the searchable multi-select, staff without accounts included (FLOW-345 AC6)", async ({ page }) => {
  // Staff without an account (FLOW-270) can be assigned too.
  await browserDb((db) =>
    db.insert(users).values({ email: "", name: "Robin Driver", mobile: "202-555-7715", role: "part_time_staff", status: "active", hasAccount: false }));
  const [taskId] = await seedTasks([{ title: "Stack chairs", assigneeIds: [fullTimeStaff.id] }]);
  await page.goto("/#/tasks/all");
  const row = page.getByRole("region", { name: "Tasks" }).getByRole("row", { name: /Stack chairs/ });
  await row.getByRole("button", { name: fullTimeStaff.name }).click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("Robin");
  await page.getByRole("option", { name: "Robin Driver" }).click();
  await page.keyboard.press("Escape");
  const saved = page.waitForResponse((response) =>
    response.url().includes(`/api/tasks/${taskId}`) && response.request().method() === "PATCH");
  await row.getByRole("button", { name: "Save" }).click();
  expect((await saved).ok()).toBeTruthy();
  await page.goto(`/#/tasks/${taskId}`);
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: "Robin Driver" })).toContainText(fullTimeStaff.name);
});

// FLOW-346: the task page saves people and notes, lists history newest first,
// and More › Delete task (FLOW-738) asks first and offers Undo. FLOW-832: the
// page's one Edit saves Details and Notes together.
test("the task page saves assignees, managers and notes, and deletes with a confirm and Undo (FLOW-346)", async ({ page }) => {
  const [taskId] = await seedTasks([{ title: "Print menus", assigneeIds: [fullTimeStaff.id] }]);
  await page.goto(`/#/tasks/${taskId}`);
  // FLOW-609 removed the page-wide forms and fields: Reassign, Save notes,
  // the checklist, priority, the title editor and the Linked SOP picker.
  await expect(page.getByRole("form", { name: "Reassign" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Save notes|Save assignment|Edit title|New checklist item)$/ })).toHaveCount(0);
  await expect(page.getByLabel("Linked SOP")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^(Checklist|Priority)$/ })).toHaveCount(0);

  await editRecord(page, pageKey);
  const details = block(page, "details");
  await choose(details.getByRole("combobox", { name: "Assigned to", exact: true }), [fullTimeStaff.id, kitchenLead.id]);
  await choose(details.getByRole("combobox", { name: "Managers", exact: true }), [admin.id]);
  const notes = block(page, "notes");
  await notes.getByLabel("Task notes").fill("Use the cream card stock.");
  await saveRecord(page, pageKey);
  await expect(notes.getByLabel("Task notes")).toHaveCount(0);
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: kitchenLead.name })).toContainText(fullTimeStaff.name);
  await page.reload();
  await expect(notes).toContainText("Use the cream card stock.");
  await expect(page.getByRole("list", { name: "Assignment history" }).getByRole("listitem").first()).toContainText(kitchenLead.name);

  // FLOW-738: Delete task sits in More (no footer button); it asks first, then offers Undo.
  await expect(page.locator(".task-delete-footer")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete task" })).toHaveCount(0);
  const more = page.getByRole("combobox", { name: "More", exact: true });
  await choose(more, { label: "Delete task" });
  const confirm = page.getByRole("alertdialog", { name: "Delete this task?" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Print menus" })).toBeVisible();
  await choose(more, { label: "Delete task" });
  await page.getByRole("alertdialog", { name: "Delete this task?" }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Task deleted." })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("combobox", { name: "More", exact: true })).toBeVisible();
});

// FLOW-832: the task page's one Edit (page-wide, as on the client page). The
// header's Edit makes Details and Notes editable at once and one Save changes
// saves them together; the status and Pick up work without it; no card has its
// own Edit, Save or Cancel. Invented data only.
const taskRow = async (taskId: string) => (await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.id, taskId))))[0];
// Counts the task's PATCHes from here on.
const taskWrites = (page: Page, taskId: string) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(`/api/tasks/${taskId}`) && request.method() === "PATCH") writes.push(request.url());
  });
  return writes;
};

test("FLOW-832 AC1: Edit makes Details and Notes editable at once; one Save changes saves a new due date and note together", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const [taskId] = await seedTasks([{ title: "Set the head table", assigneeIds: [fullTimeStaff.id], dueAt: inDays(2, "10:00") }]);
  await page.goto(`/#/tasks/${taskId}`);
  const header = recordHeader(page, pageKey);
  await expect(header.getByRole("heading", { name: "Set the head table", level: 1 })).toBeVisible();
  // The header rule: Pick up (the main action), Edit, then More (Delete task).
  const actions = await header.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["tasks.detail.claim", "tasks.detail.edit", "record-header.more"]);
  await expectNoCardEdit(page, taskCards);

  const writes = taskWrites(page, taskId);
  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Task · Editing");
  await expect(header.getByRole("textbox", { name: "Task title" })).toHaveValue("Set the head table");
  const details = block(page, "details");
  for (const name of ["Type", "Assigned to", "Managers", "Event"])
    await expect(details.getByRole("combobox", { name, exact: true })).toBeVisible();
  await expect(details.getByLabel("Due date", { exact: true })).toBeVisible();
  await expect(details.getByRole("textbox", { name: "Description", exact: true })).toBeVisible();
  const notes = block(page, "notes").getByRole("textbox", { name: "Task notes" });
  await expect(notes).toBeVisible();
  // The status stays the header's, outside Edit.
  await expect(details.getByRole("combobox", { name: "Status" })).toHaveCount(0);
  await expectNoCardEdit(page, taskCards);

  const due = addLocalDays(today(), 4);
  await details.getByLabel("Due date", { exact: true }).fill(due);
  await setTime(details, "Due time", "15:30");
  await notes.fill("Use the long tablecloths.");
  await saveRecord(page, pageKey);
  await expect(notes).toHaveCount(0);
  await expect(block(page, "notes")).toContainText("Use the long tablecloths.");
  expect(writes).toHaveLength(1);
  const row = await taskRow(taskId);
  expect(row.notes).toBe("Use the long tablecloths.");
  expect(row.dueAt?.toISOString()).toBe(businessTimeToUtc(due, "15:30").toISOString());
  expect(row.title).toBe("Set the head table");
});

test("FLOW-832 AC2: the status and Pick up work without Edit", async ({ page }) => {
  const [taskId] = await seedTasks([{ title: "Stack the crates" }]);
  await page.goto(`/#/tasks/${taskId}`);
  const header = recordHeader(page, pageKey);
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await choose(header.getByRole("combobox", { name: "Status", exact: true }), { label: "In progress" });
  await expect.poll(async () => (await taskRow(taskId)).status).toBe("in_progress");
  await header.getByRole("button", { name: "Pick up Stack the crates", exact: true }).click();
  await expect(header.getByRole("button", { name: "Drop Stack the crates", exact: true })).toBeVisible();
  await expect(page.locator('[data-glance="assignees"] .field-value')).toContainText("Test Admin");
  // Neither started Edit.
  await expect(header.getByRole("button", { name: "Save changes", exact: true })).toHaveCount(0);
  await expect(block(page, "notes").getByRole("textbox", { name: "Task notes" })).toHaveCount(0);
});

databaseTest("FLOW-832 AC3: someone who can see a task but not edit it sees no Edit; an assignee edits only Notes", async ({ page }) => {
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  const [taskId] = await seedTasks([{ title: "Wipe the bar", managerIds: [admin.id] }]);
  await page.goto(`/#/tasks/${taskId}`);
  const header = recordHeader(page, pageKey);
  await expect(header.getByRole("heading", { name: "Wipe the bar", level: 1 })).toBeVisible();
  // An open task they don't manage or hold: no Edit, and no card edits.
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expectNoCardEdit(page, taskCards);
  // Picking it up makes it theirs: Edit then turns Notes into its input,
  // while Details (the managers') stays as it reads.
  await header.getByRole("button", { name: "Pick up Wipe the bar", exact: true }).click();
  await editRecord(page, pageKey);
  await expect(header.getByRole("textbox", { name: "Task title" })).toHaveCount(0);
  await expect(block(page, "details").getByRole("combobox")).toHaveCount(0);
  await block(page, "notes").getByRole("textbox", { name: "Task notes" }).fill("Done before close.");
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await taskRow(taskId)).notes).toBe("Done before close.");
});

test("FLOW-832: the task page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), date: addLocalDays(today(), 5) }] });
  const [taskId] = await seedTasks([{ title: "Polish the glasses", description: "Every glass on the bar.", assigneeIds: [fullTimeStaff.id], eventId: fallGala().id, dueAt: inDays(1) }]);
  await page.goto(`/#/tasks/${taskId}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["details", "notes"]) await expectNoCrowding(block(page, id));
  // Due date and time share a line inside Details.
  await expect(timeGroup(block(page, "details"), "Due time")).toBeVisible();
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["details", "notes"]) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});

databaseTest("someone who doesn't manage a task sees no Delete task, and Drop removes only them (FLOW-346)", async ({ page }) => {
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  const [taskId] = await seedTasks([{ title: "Wipe tables", assigneeIds: [partTimeStaff.id, kitchenLead.id], managerIds: [admin.id] }]);
  await page.goto(`/#/tasks/${taskId}`);
  await expect(page.getByRole("heading", { name: "Wipe tables" })).toBeVisible();
  // FLOW-738: Delete task is only in More, which they don't get (no SOP, not a manager).
  await expect(page.getByRole("combobox", { name: "More", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Drop Wipe tables" }).click();
  // Only they leave. The task is no longer theirs to see, so the page returns
  // to the Tasks subtab, where it is gone from My Tasks.
  await expect(page).toHaveURL(/#\/tasks$/);
  await expect(page.getByRole("region", { name: "My Tasks" })).not.toContainText("Wipe tables");
  const assignees = await browserDb((db) => db.select({ userId: taskAssignees.userId }).from(taskAssignees)
    .where(and(eq(taskAssignees.taskId, taskId), isNull(taskAssignees.archivedAt))));
  expect(assignees.map((row) => row.userId)).toEqual([kitchenLead.id]);
});

test("FLOW-364: an event name on My Dashboard opens its Event Details page", async ({ page }) => {
  const event = { ...fallGala(), date: addLocalDays(today(), 5) };
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTasks([{ title: "Fold napkins", assigneeIds: [admin.id], eventId: event.id }]);
  await page.goto("/#/");
  const mine = page.locator(".dashboard-card--my-tasks");
  await mine.getByRole("link", { name: event.title }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}`));
  await expect(page.getByRole("heading", { name: event.title, level: 1 })).toBeVisible();
});

// FLOW-365: no Templates or All tasks buttons; a Manager filter for All tasks;
// a "needs approval" task waits for its manager after the assignee finishes it.
test("FLOW-365: Manager filter, and a needs-approval task waits for its manager", async ({ page, browser }) => {
  const salesperson = seedUsers.find((u) => u.role === "salesperson")!;
  await seedTasks([
    { title: "Admin-managed task", assigneeIds: [fullTimeStaff.id], managerIds: [admin.id] },
    { title: "Sales-managed task", assigneeIds: [fullTimeStaff.id], managerIds: [salesperson.id] },
    { title: "Polish the urns", assigneeIds: [fullTimeStaff.id], managerIds: [admin.id], needsApproval: true },
  ]);
  await page.goto("/#/tasks");
  await expect(page.getByRole("link", { name: "Templates" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^(All|Team) tasks$/ })).toHaveCount(0);
  const manager = page.getByRole("combobox", { name: "Manager" });
  await manager.click();
  const offered = await page.getByRole("listbox").last().getByRole("option").allTextContents();
  expect(offered.some((text) => text.includes(kitchenLead.name))).toBe(false);
  expect(offered.some((text) => text.includes(salesperson.name))).toBe(true);
  await page.keyboard.press("Escape");
  await choose(manager, salesperson.id);
  const all = page.getByRole("region", { name: "All Tasks" });
  await expect(all.getByRole("link", { name: "Sales-managed task" })).toBeVisible();
  await expect(all.getByRole("link", { name: "Admin-managed task" })).toHaveCount(0);

  // The assignee finishes it: it waits for approval instead of being done.
  const context = await browser.newContext();
  const staffPage = await context.newPage();
  await mockBrowserAuth(staffPage, { userId: fullTimeStaff.id });
  await staffPage.goto("/#/tasks");
  await staffPage.getByRole("region", { name: "My Tasks" }).getByRole("checkbox", { name: "Done: Polish the urns" }).check();
  await expect.poll(async () => (await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Polish the urns"))))[0].status)
    .toBe("awaiting_approval");
  await context.close();

  // Its manager approves it from Needs approval.
  await page.reload();
  const approvals = page.getByRole("region", { name: "Needs Approval" });
  await approvals.getByRole("button", { name: "Approve Polish the urns" }).click();
  await expect(approvals).toContainText("Nothing is waiting for your approval.");
  const [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Polish the urns")));
  expect(row.status).toBe("done");
});

test("FLOW-365: New task's \"Mark needs approval\" is saved", async ({ page }) => {
  await page.goto("/#/tasks");
  await page.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Check the linens");
  await drawer.getByRole("checkbox", { name: "Mark needs approval" }).check();
  await drawer.getByRole("button", { name: "Add task" }).click();
  await expect(drawer).toBeHidden();
  const [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Check the linens")));
  expect(row.needsApproval).toBe(true);
});
