import type { Page } from "@playwright/test";
import { setTime, timeGroup } from "../time-input";
import { choose, optionTexts } from "../dropdown";
import { test, expect, databaseTest, mockBrowserAuth, signedInUser } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { expectOnTop } from "../on-top";
import { cancelEditing, startEditing } from "../live-edit";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { and, eq, isNull } from "drizzle-orm";
import { notesDocs, taskAssignees, tasks as taskRows, users } from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { addLocalDays, businessTimeToUtc, formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import { businessDay } from "../business-day";
import { newNote, notesCard, noteText, openAs, space, typeNote } from "../notes-card";

// Task lists, delegation, the dashboard and templates on the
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
// The task page (one page-wide Edit).
const pageKey = "tasks.detail";
const taskCards = ["at-a-glance", "details", "notes", "assignments", "comments", "attachments"];
const inDays = (days: number, time = "12:00") =>
  businessTimeToUtc(addLocalDays(today(), days), time).toISOString();

test("All Tasks filters by several roles and remembers them on reload", async ({ page }) => {
  await seedTasks([
    { title: "Admin task", assigneeIds: [admin.id] },
    { title: "Kitchen task", assigneeIds: [kitchenLead.id] },
    { title: "Staff task", assigneeIds: [fullTimeStaff.id] },
  ]);
  await page.goto("/#/");
  const card = page.locator(".dashboard-card--all-tasks");
  const filter = card.getByRole("combobox", { name: "Filter All Tasks By Role" });
  await filter.click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("kitchen");
  await page.getByRole("option", { name: "Kitchen Lead" }).click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("staff");
  await page.getByRole("option", { name: "Staff", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(card.getByRole("link", { name: "Kitchen task" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Staff task" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Admin task" })).toHaveCount(0);
  await expect(page).toHaveURL(/role=kitchen_lead%2Cstaff/);
  await page.reload();
  await expect(filter).toHaveAttribute("data-value", "kitchen_lead,staff");
});

test("adds, claims, completes and filters tasks, and saves a view", async ({
  page,
}) => {
  await seedTasks([
    { title: "Polish chafing dishes", type: "kitchen", overseerId: kitchenLead.id },
    { title: "Load truck 2", type: "prep", assigneeIds: [fullTimeStaff.id] },
  ]);
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("heading", { name: "Team Tasks" })).toBeVisible();
  // The task table: one title link per row.
  const tasks = page.getByRole("region", { name: "Tasks" });
  await expect(tasks.locator("a.task-title")).toHaveText(["Load truck 2", "Polish chafing dishes"]);

  await page.getByRole("button", { name: "New Task" }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill("Call the florist");
  await choose(form.getByLabel("Type"), { label: "Core Team" });
  await form.getByRole("button", { name: "Create Task" }).click();
  await expect(form).toBeHidden();
  await expect(tasks.getByRole("link", { name: "Call the florist" })).toBeVisible();

  // Pick Up: the Admin is now on it, so Pick Up goes away.
  await page.getByRole("button", { name: "Pick Up Polish chafing dishes" }).click();
  await expect(page.getByRole("button", { name: "Pick Up Polish chafing dishes" })).toHaveCount(0);

  // Filters combine, and a saved view brings them back. Type and
  // Assignee pick any number; Clear empties them.
  await choose(page.getByRole("combobox", { name: "Type", exact: true }), ["kitchen"]);
  await expect(page.getByRole("combobox", { name: "Type", exact: true })).toHaveText("Type · 1");
  await choose(page.getByRole("combobox", { name: "Assignee", exact: true }), [admin.id]);
  await expect(tasks.locator("a.task-title")).toHaveText(["Polish chafing dishes"]);
  // The Saved views menu from Leads: "Save view" names the filters.
  const savedViews = page.getByRole("combobox", { name: "Saved Views" });
  await savedViews.click();
  await page.getByRole("textbox", { name: "Name this view" }).fill("My kitchen work");
  await page.getByRole("textbox", { name: "Name this view" }).press("Enter");
  await expect(savedViews).toHaveText("My kitchen work");
  await page.getByRole("button", { name: "Clear All Filters" }).click();
  await expect(page.getByRole("button", { name: "Clear All Filters" })).toBeDisabled();
  await expect(tasks.locator("a.task-title")).toHaveCount(3);
  await choose(savedViews, { label: "My kitchen work" });
  await expect(tasks.locator("a.task-title")).toHaveText(["Polish chafing dishes"]);

  // The check circle marks it done: done tasks leave the open list.
  await page.getByRole("checkbox", { name: "Done: Polish chafing dishes" }).check();
  await expect(page.getByText("No tasks match these filters.")).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["done"]);
  await expect(tasks.locator("a.task-title")).toHaveText(["Polish chafing dishes"]);
});

// New task is Quick add: a large Title and a row of chips with starting
// values. Manager starts as you; Assignee starts empty for someone who can
// assign others; Due starts as Today; Event and Type start empty. Roles that
// can't manage tasks get the configured default managers.
test("New task starts with you as manager, no assignee, due today, and the saved default managers for others", async ({ page, browser }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Task" });
  await expect(drawer.getByRole("textbox", { name: "Title" })).toBeFocused();
  await expect(drawer.locator(".task-quick__title .add-form__tag")).toHaveText("Required");
  const manager = drawer.getByRole("combobox", { name: "Manager", exact: true });
  await expect.poll(async () => manager.getAttribute("data-value")).toBe(admin.id);
  // The signed-in Admin's account is named Test Admin.
  await expect(manager).toContainText("Test Admin");
  await expect(drawer.getByRole("combobox", { name: "Assignee", exact: true })).toHaveAttribute("data-value", "");
  const due = drawer.getByRole("combobox", { name: "Due", exact: true });
  await expect(due).toHaveAttribute("data-value", "today");
  await expect(due).toContainText("Today");
  await expect(drawer.getByRole("combobox", { name: "Event", exact: true })).toHaveAttribute("data-value", "");
  await expect(drawer.getByRole("combobox", { name: "Type", exact: true })).toHaveAttribute("data-value", "none");
  await expect(drawer.getByRole("combobox", { name: "Type", exact: true })).toContainText("-");
  // Notes and the due date and time stay closed until asked for.
  await expect(drawer.getByLabel("Notes")).toHaveCount(0);
  await expect(drawer.getByLabel("Due Date")).toHaveCount(0);
  await expect(drawer.getByLabel("SOP")).toHaveCount(0);
  await expect(drawer.getByText("Manager is set to you")).toBeVisible();
  await drawer.getByRole("button", { name: "Cancel" }).click();

  const admins = seedUsers.filter((user) => user.role === "admin");
  await page.goto("/#/company-settings/company?tab=defaults");
  await choose(page.getByRole("combobox", { name: "Default Task Managers" }), { label: "Specific People" });
  const named = admins.slice(0, 2);
  await choose(page.getByLabel("Specific Task Managers"), named.map((user) => user.id));
  await page.getByRole("button", { name: "Save Tasks" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Task defaults saved." })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: kitchenLead.id });
  await other.goto("/#/tasks/all");
  await other.getByRole("button", { name: "New Task" }).first().click();
  await expect.poll(async () => (await other.getByRole("dialog").getByRole("combobox", { name: "Manager", exact: true }).getAttribute("data-value"))?.split(",").sort())
    .toEqual(named.map((user) => user.id).sort());
  await context.close();
});

// Someone who can't assign others: Assignee starts as them, and the task is
// saved as theirs.
databaseTest("New task starts with you as assignee for someone who can't assign others", async ({ page }) => {
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  await page.goto("/#/tasks");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Task" });
  await expect.poll(async () => drawer.getByRole("combobox", { name: "Assignee", exact: true }).getAttribute("data-value")).toBe(partTimeStaff.id);
  await drawer.getByRole("textbox", { name: "Title" }).fill("Restock the napkins");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toBeHidden();
  const [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Restock the napkins")));
  const assigned = await browserDb((db) => db.select({ userId: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, row.id)));
  expect(assigned.map((each) => each.userId)).toEqual([partTimeStaff.id]);
});

// Due's menu: Today, Tomorrow with its date, Pick a date…, None and Add a
// time; no Next Monday. With no time the task is due at the end of that day.
test("New task's Due menu offers Today, Tomorrow, a date, None and a time", async ({ page }) => {
  const day = businessDay();
  await page.clock.setFixedTime(day.at("09:00"));
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Task" });
  const due = drawer.getByRole("combobox", { name: "Due", exact: true });
  const tomorrow = day.date(1);
  const offered = await optionTexts(due);
  expect(offered).toEqual(["Today", `Tomorrow${formatBusinessDate(tomorrow)}`, "Pick a date…", "NoneNo due date", "Add a Time"]);
  expect(offered.join(" ")).not.toContain("Monday");

  // Today with no time: saved for the end of today in New York.
  await drawer.getByRole("textbox", { name: "Title" }).fill("Fold the linens");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toBeHidden();
  let [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Fold the linens")));
  expect(row.dueHasTime).toBe(false);
  expect(row.dueAt?.toISOString()).toBe(new Date(businessTimeToUtc(tomorrow, "00:00").getTime() - 1).toISOString());

  // Tomorrow at a time.
  await page.getByRole("button", { name: "New Task" }).first().click();
  await drawer.getByRole("textbox", { name: "Title" }).fill("Call the rental company");
  await choose(due, "tomorrow");
  await expect(due).toContainText("Tomorrow");
  await choose(due, "time");
  await setTime(drawer, "Due Time", "15:30");
  await expect(due).toContainText("3:30 PM");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toBeHidden();
  [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Call the rental company")));
  expect(row.dueHasTime).toBe(true);
  expect(row.dueAt?.toISOString()).toBe(businessTimeToUtc(tomorrow, "15:30").toISOString());

  // Pick a date… shows a date box; None clears the due date.
  await page.getByRole("button", { name: "New Task" }).first().click();
  await drawer.getByRole("textbox", { name: "Title" }).fill("Order the ice");
  await choose(due, "date");
  const picked = day.date(6);
  await drawer.getByLabel("Due Date", { exact: true }).fill(picked);
  await expect(due).toContainText(formatBusinessDate(picked));
  await choose(due, "none");
  await expect(due).toContainText("None");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toBeHidden();
  [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Order the ice")));
  expect(row.dueAt).toBeNull();
});

// Event is searchable and starts as the event when New task opens from an
// event's Tasks section.
test("New task's Event chip searches events and starts as the event it was opened from", async ({ page }) => {
  const event = { ...fallGala(), date: addLocalDays(today(), 5) };
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Task" });
  const chip = drawer.getByRole("combobox", { name: "Event", exact: true });
  await chip.click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill(event.title.slice(0, 4));
  await page.getByRole("listbox").last().getByRole("option", { name: new RegExp(event.title) }).click();
  await expect(chip).toHaveAttribute("data-value", event.id);
  await expect(chip).toContainText(event.title);
  await drawer.getByRole("button", { name: `Remove ${event.title}` }).click();
  await expect(chip).toHaveAttribute("data-value", "");
  await drawer.getByRole("button", { name: "Cancel" }).click();

  await page.goto(`/#/events/${event.id}/operations`);
  await page.getByRole("button", { name: "Add Task", exact: true }).click();
  const fromEvent = page.getByRole("dialog", { name: "New Task" });
  await expect(fromEvent.getByRole("combobox", { name: "Event", exact: true })).toHaveAttribute("data-value", event.id);
  await expect(fromEvent.getByRole("combobox", { name: "Event", exact: true })).toContainText(event.title);
  await fromEvent.getByRole("textbox", { name: "Title" }).fill("Steam the tablecloths");
  await fromEvent.getByRole("button", { name: "Create Task" }).click();
  await expect(fromEvent).toBeHidden();
  await expect(page.getByRole("region", { name: "Event Tasks" }).getByRole("button", { name: "Steam the tablecloths", exact: true })).toBeVisible();
});

// Manager allows several people; Title and Manager show errors only after
// the first press.
test("New task shows Title and Manager errors after the first press, and saves several managers", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Task" });
  const manager = drawer.getByRole("combobox", { name: "Manager", exact: true });
  await expect.poll(async () => manager.getAttribute("data-value")).toBe(admin.id);
  await choose(manager, []);
  await expect(drawer.getByText("Give the task a title.")).toHaveCount(0);
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer.getByText("Give the task a title.")).toBeVisible();
  await expect(drawer.getByText("Pick at least one manager.")).toBeVisible();
  await expect(drawer.getByText("Fill in Title and Manager to create the task.")).toBeVisible();
  await expect(drawer.getByRole("textbox", { name: "Title" })).toBeFocused();
  await expect(manager).toHaveAttribute("aria-invalid", "true");

  const secondAdmin = seedUsers.filter((user) => user.role === "admin")[1];
  await choose(manager, [admin.id, secondAdmin.id]);
  await expect(manager).toContainText("+1");
  await expect(drawer.getByText("Pick at least one manager.")).toHaveCount(0);
  await drawer.getByRole("textbox", { name: "Title" }).fill("Book the tent");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toBeHidden();
  await page.getByRole("link", { name: "Book the tent" }).click();
  // At a glance shows one manager, with "+ name" under it for the other.
  const managers = page.locator('[data-glance="overseer"]');
  await expect(managers).toContainText("Test Admin");
  await expect(managers).toContainText(secondAdmin.name);
  await expect(managers).toContainText("+ ");
});

// The Needs approval hint sits behind ⓘ.
test("New task's Needs approval hint is behind ⓘ and Add notes opens the notes", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Task" });
  const hint = drawer.getByRole("button", { name: "About Needs Approval" });
  await expect(drawer.getByText("a manager approves it before it counts as done")).toBeHidden();
  await hint.focus();
  await expect(drawer.getByRole("tooltip")).toContainText("a manager approves it before it counts as done");
  await expect(hint).toHaveAccessibleDescription(/a manager approves it/);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Add Notes" }).click();
  await expect(drawer.getByLabel("Notes")).toBeFocused();
});

// At 1280×800 the chips, the Due menu and the footer don't crowd; at 390 wide
// the chips wrap onto more lines instead of running past the form. (It is a
// modal drawer, so the page editor can't be open behind it.)
test("New task doesn't crowd at 1280×800 and its chips wrap at 390 wide", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Task" });
  const chips = drawer.getByRole("group", { name: "Task Details" });
  await expect(chips.getByRole("combobox")).toHaveCount(5);
  await expectNoCrowding(chips);
  await expectNoCrowding(drawer.locator(".task-quick__more"));
  await expectNoCrowding(drawer.locator(".form-actions"));
  await drawer.getByRole("combobox", { name: "Due", exact: true }).click();
  await expectNoCrowding(page.getByRole("listbox").last());
  await page.keyboard.press("Escape");
  await expect(drawer.getByRole("button", { name: "Create Task" })).toBeInViewport();

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoCrowding(chips);
  const tops = await chips.getByRole("combobox").evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBeGreaterThan(1);
  const width = await drawer.evaluate((node) => node.scrollWidth - node.clientWidth);
  expect(width).toBeLessThanOrEqual(1);
});

test("a new task saves its notes and type none", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Count the chairs");
  await drawer.getByRole("button", { name: "Add Notes" }).click();
  await drawer.getByLabel("Notes").fill("Folding chairs only.");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toBeHidden();
  await page.getByRole("link", { name: "Count the chairs" }).click();
  // They are the task's first Company note, open in its Notes card.
  const card = notesCard(page);
  await expect(space(card, "Company", 1)).toBeChecked();
  await expect(noteText(card, "Task notes")).toHaveText("Folding chairs only.");
  const [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Count the chairs")));
  expect(row.type).toBe("none");
});

databaseTest("part-time staff see their own and unassigned tasks, and pick one up", async ({ page }) => {
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  await seedTasks([
    { title: "Fold napkins", assigneeIds: [partTimeStaff.id], dueAt: inDays(1) },
    { title: "Someone else's task", assigneeIds: [fullTimeStaff.id] },
    { title: "Sweep the loading dock" },
  ]);
  await page.goto("/#/tasks");
  await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Team Tasks" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "My Tasks" })).toContainText("Fold napkins");
  await page.getByRole("region", { name: "All Tasks" }).getByRole("link", { name: "View All" }).click();
  await expect(page.getByRole("heading", { name: "All Tasks" })).toBeVisible();
  const tasks = page.getByRole("region", { name: "Tasks" });
  // Soonest due first; a task with no due date last.
  await expect(tasks.locator("a.task-title")).toHaveText(["Fold napkins", "Sweep the loading dock"]);
  // Nothing on someone else's task offers a way to take it; their own offers
  // Drop, and no Delete: they don't manage it.
  await expect(page.getByRole("button", { name: /^Pick Up Someone else's task/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pick Up Fold napkins" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Drop Fold napkins" })).toBeVisible();
  await expect(tasks.getByRole("button", { name: /^Delete / })).toHaveCount(0);
  await page.getByRole("button", { name: "Pick Up Sweep the loading dock" }).click();
  await expect(page.getByRole("button", { name: "Pick Up Sweep the loading dock" })).toHaveCount(0);
  await page.goto("/#/tasks");
  await expect(page.getByRole("region", { name: "My Tasks" })).toContainText("Sweep the loading dock");
});

databaseTest("a Sales Manager can join a task someone else holds, from its page", async ({ page }) => {
  const manager = seedUsers.find((u) => u.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  const [taskId] = await seedTasks([{ title: "Hold the door", assigneeIds: [fullTimeStaff.id] }]);
  // The table offers a task only while nobody holds it.
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("link", { name: "Hold the door" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Pick Up|Drop) Hold the door/ })).toHaveCount(0);
  await page.goto(`/#/tasks/${taskId}`);
  await page.getByRole("button", { name: "Pick Up Hold the door" }).click();
  await expect(page.getByRole("button", { name: "Drop Hold the door" })).toBeVisible();
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: manager.name })).toBeVisible();
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: fullTimeStaff.name })).toBeVisible();
});

test("delegates from Needs delegation, then reassigns on the task", async ({
  page,
}) => {
  const event = { ...fallGala(), date: addLocalDays(today(), 5) };
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTasks([
    { title: "Build the bar", type: "production", eventId: event.id },
    { title: "Late task", assigneeIds: [admin.id], dueAt: inDays(-1) },
  ]);
  await page.goto("/#/tasks");
  // My Tasks is one table: the overdue task's row is pastel red.
  const mine = page.getByRole("region", { name: "My Tasks" });
  await expect(mine.getByRole("row", { name: /Late task/ })).toHaveClass(/task-row--overdue/);
  const needs = page.getByRole("region", { name: "Needs Delegation" });
  await expect(needs).toContainText("Build the bar");
  await choose(needs.getByLabel("Assign Build the bar to"), fullTimeStaff.id);
  await needs.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(needs).toContainText("Every task coming up has someone on it.");
  // The Admin assigned it, so the Admin oversees it.
  const overseeing = page.getByRole("region", { name: "Managing" });
  await expect(overseeing).toContainText("Build the bar");
  await expect(overseeing).toContainText(fullTimeStaff.name);

  // View all opens the list of the same tasks.
  await mine.getByRole("link", { name: "View All" }).click();
  await expect(page.getByRole("region", { name: "Tasks" }).locator("a.task-title")).toHaveText(["Late task"]);

  await page.goto("/#/tasks");
  await overseeing.getByRole("link", { name: "Build the bar" }).click();
  // Reassigning is in the page's Edit.
  await editRecord(page, pageKey);
  await choose(block(page, "details").getByRole("combobox", { name: "Assignee", exact: true }), [kitchenLead.id]);
  await saveRecord(page, pageKey);
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: kitchenLead.name })).toBeVisible();
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: fullTimeStaff.name })).toHaveCount(0);
});

test("builds a task template", async ({ page }) => {
  await page.goto("/#/tasks/templates");
  await page.getByRole("button", { name: "New Template" }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Template name").fill("Balloon arch (Large)");
  const first = editor.getByRole("listitem", { name: "Task 1" });
  await first.getByLabel("Task", { exact: true }).fill("Order balloons");
  await first.getByLabel("Days", { exact: true }).fill("14");
  await editor.getByRole("button", { name: "Add Another Task" }).click();
  const second = editor.getByRole("listitem", { name: "Task 2" });
  await second.getByLabel("Task", { exact: true }).fill("Inflate and build the frame");
  await setTime(second, "Time for Step 2", "16:00");
  await expect(second).toContainText("Day before 4:00 PM");
  await editor.getByRole("button", { name: "Save Template" }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByRole("heading", { name: "Balloon arch (Large)" })).toBeVisible();
  await expect(page.getByText("T-14 days · Production")).toBeVisible();
});

// On the Tasks subtab's tables: the check circle, row colors, the Pick Up,
// Drop and Delete icons, Undo, and the searchable assignee multi-select.
test("task tables: done turns the row green, Pick Up becomes Drop, Delete has Undo", async ({ page }) => {
  // One business day for the seed and the clock: reading "today"
  // twice could seed one day and pin the page to the next around midnight.
  const day = businessDay();
  await seedTasks([
    { title: "Today task", assigneeIds: [admin.id], dueAt: day.at("23:30").toISOString() },
    { title: "Open task", dueAt: day.at("12:00", 3).toISOString() },
    { title: "Held task", assigneeIds: [fullTimeStaff.id], dueAt: day.at("12:00", 4).toISOString() },
  ]);
  // The page's clock is noon that day (business time), so "due today at 23:30"
  // is still to come whenever the test runs (it read as overdue after 23:30).
  await page.clock.setFixedTime(day.at("12:00"));
  await page.goto("/#/tasks");
  const all = page.getByRole("region", { name: "All Tasks" });
  await expect(all.getByRole("row", { name: /Today task/ })).toHaveClass(/task-row--today/);

  // Done → green, struck through, still listed.
  await all.getByRole("checkbox", { name: "Done: Today task" }).check();
  const done = all.getByRole("row", { name: /Today task/ });
  await expect(done).toHaveClass(/task-row--done/);
  await expect(done.locator("a.task-title")).toHaveCSS("text-decoration-line", "line-through");
  // Un-done brings it back to To do.
  await all.getByRole("checkbox", { name: "Done: Today task" }).uncheck();
  await expect(all.getByRole("row", { name: /Today task/ })).not.toHaveClass(/task-row--done/);

  // Pick Up takes a task nobody holds, Drop gives it back, and a task someone
  // else holds offers neither.
  const pickUp = all.getByRole("button", { name: "Pick Up Open task", exact: true });
  const drop = all.getByRole("button", { name: "Drop Open task", exact: true });
  await expect(all.getByRole("button", { name: /^(Pick Up|Drop) Held task/ })).toHaveCount(0);
  await pickUp.click();
  await expect(drop).toBeVisible();
  await expect(pickUp).toHaveCount(0);
  await expect(all.getByRole("row", { name: /Open task/ })).toContainText(signedInUser.name);
  await drop.click();
  await expect(pickUp).toBeVisible();
  await expect(all.getByRole("row", { name: /Open task/ })).not.toContainText(signedInUser.name);

  // Delete removes the row; Undo restores it.
  await all.getByRole("button", { name: "Delete Open task", exact: true }).click();
  await expect(all.getByRole("row", { name: /Open task/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(all.getByRole("row", { name: /Open task/ })).toBeVisible();
});

test("a task row's actions are bare icons with their names on hover and focus, under no heading", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedTasks([{ title: "Open task", dueAt: inDays(1) }, { title: "My task", assigneeIds: [admin.id], dueAt: inDays(2) }]);
  await page.goto("/#/tasks");
  const all = page.getByRole("region", { name: "All Tasks" });
  const pickUp = all.getByRole("button", { name: "Pick Up Open task", exact: true });
  const drop = all.getByRole("button", { name: "Drop My task", exact: true });
  const remove = all.getByRole("button", { name: "Delete Open task", exact: true });
  await expect(all.getByRole("columnheader").last()).toHaveText("");
  for (const icon of [pickUp, drop, remove]) {
    await expect(icon).toHaveText("");
    await expect(icon).toHaveCSS("border-top-width", "0px");
    await expect(icon).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    expect((await icon.locator("svg").boundingBox())!.width).toBeCloseTo(15, 0);
  }
  const red = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "var(--error)";
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect(remove).toHaveCSS("color", red);
  const tip = page.getByRole("tooltip");
  for (const [icon, name] of [[pickUp, "Pick Up"], [drop, "Drop"], [remove, "Delete"]] as const) {
    await icon.hover();
    await expect(tip.filter({ hasText: new RegExp(`^${name}$`) })).toBeVisible();
  }
  await page.mouse.move(0, 0);
  await pickUp.focus();
  await page.keyboard.press("Tab");
  await expect(remove).toBeFocused();
  await expect(tip.filter({ hasText: /^Delete$/ })).toBeVisible();

  await startEditing(page);
  await expect(remove).toBeVisible();
  await expectNoCrowding(all.getByRole("row", { name: /Open task/ }));
  await expectNoCrowding(all.getByRole("row", { name: /My task/ }));
  await cancelEditing(page);
});

test("assignees edit inline with the searchable multi-select, staff without accounts included", async ({ page }) => {
  // Staff without an account can be assigned too.
  await browserDb((db) =>
    db.insert(users).values({ email: "", name: "Robin Driver", mobile: "202-555-7715", role: "part_time_staff", status: "active", hasAccount: false }));
  const [taskId] = await seedTasks([{ title: "Stack chairs", assigneeIds: [fullTimeStaff.id] }]);
  await page.goto("/#/tasks/all");
  const row = page.getByRole("region", { name: "Tasks" }).getByRole("row", { name: /Stack chairs/ });
  await row.getByRole("button", { name: fullTimeStaff.name }).click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("Robin");
  // The picker shows only the name, with no "No account" beside it.
  await expect(page.getByRole("option", { name: "Robin Driver" })).toHaveText("Robin Driver");
  await page.getByRole("option", { name: "Robin Driver" }).click();
  await page.keyboard.press("Escape");
  const saved = page.waitForResponse((response) =>
    response.url().includes(`/api/tasks/${taskId}`) && response.request().method() === "PATCH");
  await row.getByRole("button", { name: "Save" }).click();
  expect((await saved).ok()).toBeTruthy();
  await page.goto(`/#/tasks/${taskId}`);
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: "Robin Driver" })).toContainText(fullTimeStaff.name);
});

// The task page saves people, lists history newest first, and More › Delete
// task asks first and offers Undo.
test("the task page saves assignees and managers, and deletes with a confirm and Undo", async ({ page }) => {
  const [taskId] = await seedTasks([{ title: "Print menus", assigneeIds: [fullTimeStaff.id] }]);
  await page.goto(`/#/tasks/${taskId}`);
  // The Task page has no page-wide forms and fields: Reassign, Save notes,
  // the checklist, priority, the title editor and the Linked SOP picker.
  await expect(page.getByRole("form", { name: "Reassign" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Save Notes|Save assignment|Edit title|New checklist item)$/ })).toHaveCount(0);
  await expect(page.getByLabel("Linked SOP")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^(Checklist|Priority)$/ })).toHaveCount(0);

  await editRecord(page, pageKey);
  const details = block(page, "details");
  await choose(details.getByRole("combobox", { name: "Assignee", exact: true }), [fullTimeStaff.id, kitchenLead.id]);
  await choose(details.getByRole("combobox", { name: "Manager", exact: true }), [admin.id]);
  await saveRecord(page, pageKey);
  await expect(page.locator('[data-glance="assignees"] .field-value').filter({ hasText: kitchenLead.name })).toContainText(fullTimeStaff.name);
  await page.reload();
  await expect(page.getByRole("list", { name: "Assignment History" }).getByRole("listitem").first()).toContainText(kitchenLead.name);

  // Delete task sits in More (no footer button); it asks first, then offers Undo.
  await expect(page.locator(".task-delete-footer")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete Task" })).toHaveCount(0);
  const more = page.getByRole("combobox", { name: "More", exact: true });
  await choose(more, { label: "Delete Task" });
  const confirm = page.getByRole("alertdialog", { name: "Delete this task?" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Print menus" })).toBeVisible();
  await choose(more, { label: "Delete Task" });
  await page.getByRole("alertdialog", { name: "Delete this task?" }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Task deleted." })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("combobox", { name: "More", exact: true })).toBeVisible();
});

// The task page's one Edit (page-wide, as on the client page). The
// header's Edit makes Details editable and one Save changes saves it; the
// status, Pick up and the Notes card work without it; no card has its own
// Edit, Save or Cancel. Invented data only.
const taskRow = async (taskId: string) => (await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.id, taskId))))[0];
// Counts the task's PATCHes from here on.
const taskWrites = (page: Page, taskId: string) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(`/api/tasks/${taskId}`) && request.method() === "PATCH") writes.push(request.url());
  });
  return writes;
};

test("Edit makes Details editable; one Save changes saves a new due date and time together", async ({ page }) => {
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
  await expect(header.getByRole("textbox", { name: "Task Title" })).toHaveValue("Set the head table");
  const details = block(page, "details");
  for (const name of ["Type", "Assignee", "Manager", "Event"])
    await expect(details.getByRole("combobox", { name, exact: true })).toBeVisible();
  await expect(details.getByLabel("Due Date", { exact: true })).toBeVisible();
  await expect(details.getByRole("textbox", { name: "Description", exact: true })).toBeVisible();
  // The status stays the header's, outside Edit.
  await expect(details.getByRole("combobox", { name: "Status" })).toHaveCount(0);
  await expectNoCardEdit(page, taskCards);

  const due = addLocalDays(today(), 4);
  await details.getByLabel("Due Date", { exact: true }).fill(due);
  await setTime(details, "Due Time", "15:30");
  await saveRecord(page, pageKey);
  await expect(details.getByLabel("Due Date", { exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(1);
  const row = await taskRow(taskId);
  expect(row.dueAt?.toISOString()).toBe(businessTimeToUtc(due, "15:30").toISOString());
  expect(row.title).toBe("Set the head table");
});

test("the status and Pick up work without Edit", async ({ page }) => {
  const [taskId] = await seedTasks([{ title: "Stack the crates" }]);
  await page.goto(`/#/tasks/${taskId}`);
  const header = recordHeader(page, pageKey);
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await choose(header.getByRole("combobox", { name: "Status", exact: true }), { label: "In Progress" });
  await expect.poll(async () => (await taskRow(taskId)).status).toBe("in_progress");
  await header.getByRole("button", { name: "Pick Up Stack the crates", exact: true }).click();
  await expect(header.getByRole("button", { name: "Drop Stack the crates", exact: true })).toBeVisible();
  await expect(page.locator('[data-glance="assignees"] .field-value')).toContainText("Test Admin");
  // Neither started Edit.
  await expect(header.getByRole("button", { name: "Save Changes", exact: true })).toHaveCount(0);
});

databaseTest("someone who can see a task but not edit it sees no Edit and adds no company note; an assignee writes company notes", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  const [taskId] = await seedTasks([{ title: "Wipe the bar", managerIds: [admin.id], notes: "Use the blue cloths." }]);
  await page.goto(`/#/tasks/${taskId}`);
  const header = recordHeader(page, pageKey);
  await expect(header.getByRole("heading", { name: "Wipe the bar", level: 1 })).toBeVisible();
  // An open task they don't manage or hold: no Edit, no card edits, and the
  // Company notes only read. Their own notes are theirs to add.
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expectNoCardEdit(page, taskCards);
  const card = notesCard(page);
  await expect(space(card, "Company", 1)).toBeChecked();
  await expect(card.locator(".note-doc-view")).toHaveText("Use the blue cloths.");
  await expect(card.getByRole("textbox")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "New Note" })).toHaveCount(0);
  // Picking it up makes it theirs: the Company notes are theirs to write,
  // while Details (the managers') still has no Edit.
  await header.getByRole("button", { name: "Pick Up Wipe the bar", exact: true }).click();
  await expect(header.getByRole("button", { name: "Drop Wipe the bar", exact: true })).toBeVisible();
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await page.reload();
  await newNote(page, notesCard(page), "After close");
  await typeNote(page, notesCard(page), "After close", "Done before close.");
  const notes = await browserDb((db) => db.select().from(notesDocs).where(and(eq(notesDocs.taskId, taskId), eq(notesDocs.space, "company"))));
  expect(notes.map((note) => note.title).sort()).toEqual(["After close", "Task notes"]);
});

// Company notes show to whoever opens the task; a person's own notes show to
// nobody else.
test("a task's company note shows to another person, and a personal note to nobody else", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  const [taskId] = await seedTasks([{ title: "Confirm the venue", assigneeIds: [admin.id] }]);
  await page.goto(`/#/tasks/${taskId}`);
  const card = notesCard(page);
  await expect(card.getByText("No company notes yet")).toBeVisible();
  await newNote(page, card, "Venue");
  await typeNote(page, card, "Venue", "Call the venue Friday");
  await space(card, "My Notes", 0).click();
  await newNote(page, card, "Price ceiling");
  await typeNote(page, card, "Price ceiling", "Do not go over the quote");

  const manager = await openAs(browser, "sales_manager");
  await manager.goto(`/#/tasks/${taskId}`);
  const theirs = notesCard(manager);
  await expect(space(theirs, "Company", 1)).toBeChecked();
  await expect(theirs.getByRole("tabpanel", { name: "Venue" })).toContainText("Call the venue Friday");
  await space(theirs, "My Notes", 0).click();
  await expect(theirs.getByText("No personal notes yet")).toBeVisible();
  await expect(manager.getByText("Price ceiling")).toHaveCount(0);
  await manager.context().close();
});

test("the task page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), date: addLocalDays(today(), 5) }] });
  const [taskId] = await seedTasks([{ title: "Polish the glasses", description: "Every glass on the bar.", assigneeIds: [fullTimeStaff.id], eventId: fallGala().id, dueAt: inDays(1) }]);
  await page.goto(`/#/tasks/${taskId}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["details", "notes"]) await expectNoCrowding(block(page, id));
  // Due date and time share a line inside Details.
  await expect(timeGroup(block(page, "details"), "Due Time")).toBeVisible();
  // Event opens its list with a search box on top.
  await block(page, "details").getByRole("combobox", { name: "Event", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search Options" })).toBeVisible();
  await expect(page.getByRole("listbox").last().getByRole("option", { name: new RegExp(fallGala().title) })).toBeVisible();
  await expectNoCrowding(page.locator(".fb-select-list"));
  await page.keyboard.press("Escape");
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["details", "notes"]) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});

databaseTest("someone who doesn't manage a task sees no Delete task, and Drop removes only them", async ({ page }) => {
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  const [taskId] = await seedTasks([{ title: "Wipe tables", assigneeIds: [partTimeStaff.id, kitchenLead.id], managerIds: [admin.id] }]);
  await page.goto(`/#/tasks/${taskId}`);
  await expect(page.getByRole("heading", { name: "Wipe tables" })).toBeVisible();
  // Delete task is only in More, which they don't get (no SOP, not a manager).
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

test("an event name on My Dashboard opens its Event Details page", async ({ page }) => {
  const event = { ...fallGala(), date: addLocalDays(today(), 5) };
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTasks([{ title: "Fold napkins", assigneeIds: [admin.id], eventId: event.id }]);
  await page.goto("/#/");
  const mine = page.locator(".dashboard-card--my-tasks");
  await mine.getByRole("link", { name: event.title }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}`));
  await expect(page.getByRole("heading", { name: event.title, level: 1 })).toBeVisible();
});

// No Templates or All tasks buttons; a Manager filter for All tasks;
// a "needs approval" task waits for its manager after the assignee finishes it.
test("Manager filter, and a needs-approval task waits for its manager", async ({ page, browser }) => {
  const salesperson = seedUsers.find((u) => u.role === "salesperson")!;
  await seedTasks([
    { title: "Admin-managed task", assigneeIds: [fullTimeStaff.id], managerIds: [admin.id] },
    { title: "Sales-managed task", assigneeIds: [fullTimeStaff.id], managerIds: [salesperson.id] },
    { title: "Polish the urns", assigneeIds: [fullTimeStaff.id], managerIds: [admin.id], needsApproval: true },
  ]);
  await page.goto("/#/tasks");
  await expect(page.getByRole("link", { name: "Templates" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^(All|Team) Tasks$/ })).toHaveCount(0);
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

test("New task's Needs approval is saved", async ({ page }) => {
  await page.goto("/#/tasks");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Check the linens");
  await drawer.getByRole("checkbox", { name: "Needs Approval" }).check();
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toBeHidden();
  const [row] = await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.title, "Check the linens")));
  expect(row.needsApproval).toBe(true);
});

// The Tasks header's Manager filter has no label beside it: its empty choice
// reads "Any manager", and its hint shows on hover or focus. With the page
// editor open at 1280×800 the header doesn't crowd.
test("the Tasks header's Manager filter reads Any manager and explains itself on hover and focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/tasks");
  const filter = page.getByRole("combobox", { name: "Manager", exact: true });
  await expect(filter).toHaveText("Any Manager");
  await expect(page.locator(".page-header-right").first().getByText("Manager", { exact: true })).toHaveCount(0);
  const hint = page.getByText("Shows the tasks this person manages.");
  await expect(hint).toBeHidden();
  await expect(filter).toHaveAccessibleDescription("Shows the tasks this person manages.");
  await filter.hover();
  await expect(hint).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(hint).toBeHidden();
  await filter.focus();
  await expect(hint).toBeVisible();
  await filter.blur();

  await startEditing(page);
  await expect(filter).toBeVisible();
  await expectNoCrowding(page.locator(".page-header-right").first());
  await cancelEditing(page);
});

// A due date with no time is due at the end of that day in New York: the
// date shows alone, the task is yellow all day and sorts after the same
// day's timed tasks, and Overdue starts the next day.
test("a due date with no time shows alone, stays due today all day, and is overdue the next day", async ({ page }) => {
  const day = businessDay();
  await seedTasks([
    { title: "Date-only task", assigneeIds: [admin.id], dueAt: day.at("12:00").toISOString(), dueHasTime: false },
    { title: "Evening task", assigneeIds: [admin.id], dueAt: day.at("18:00").toISOString() },
  ]);
  await page.clock.setFixedTime(day.at("20:00"));
  await page.goto("/#/tasks/all");
  const tasks = page.getByRole("region", { name: "Tasks" });
  await expect(tasks.locator("a.task-title")).toHaveText(["Evening task", "Date-only task"]);
  const dateOnly = tasks.getByRole("row", { name: /Date-only task/ });
  await expect(dateOnly).toHaveClass(/task-row--today/);
  await expect(dateOnly).toContainText(formatBusinessDate(day.today));
  await expect(dateOnly).not.toContainText(/\d:\d\d [AP]M/);
  await expect(tasks.getByRole("row", { name: /Evening task/ })).toHaveClass(/task-row--overdue/);

  await page.clock.setFixedTime(day.at("00:30", 1));
  await page.reload();
  await expect(tasks.getByRole("row", { name: /Date-only task/ })).toHaveClass(/task-row--overdue/);
});

// The Needs approval hint is drawn over the dialog, not cut off by its
// scrolling body, on a desktop and on a phone.
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }])
  test(`New task's Needs approval hint shows in full at ${viewport.width} wide`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/#/tasks/all");
    await page.getByRole("button", { name: "New Task" }).first().click();
    const drawer = page.getByRole("dialog", { name: "New Task" });
    const hint = drawer.getByRole("button", { name: "About Needs Approval" });
    await hint.scrollIntoViewIfNeeded();
    await hint.hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText("a manager approves it before it counts as done");
    await expectOnTop(tip);
    await hint.focus();
    await expectOnTop(page.getByRole("tooltip"));
  });
