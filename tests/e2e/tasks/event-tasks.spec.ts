import type { Locator } from "@playwright/test";
import { test, expect, databaseTest, mockBrowserAuth, type Page } from "../auth-fixture";
import { businessDay } from "../business-day";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { setTime } from "../time-input";
import { eq } from "drizzle-orm";
import { dueOf, taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { formatBusinessDate } from "../../../shared/time";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";

// The Tasks card on an event's Operations page: a checklist whose chips change
// a task in place, and the dialog a task's name opens. Invented data only.
test.use({ openCards: false });

const admin = seedUsers.find((user) => user.role === "admin")!;
const helper = seedUsers.find((user) => user.role === "staff")!;
// Part Time Staff is the one built-in role that can't give tasks to others.
const partTimer = seedUsers.find((user) => user.role === "part_time_staff")!;
const cook = seedUsers.find((user) => user.role === "kitchen_lead")!;
const first = (person: { name: string }) => person.name.split(" ")[0];
const path = `/#/events/${fallGala().id}/operations`;
const card = (page: Page) => page.locator('[data-hub-section="tasks"]').first();
const row = (page: Page, title: string) => card(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: title, exact: true }) });
const chips = (page: Page, title: string) => row(page, title).locator(".task-check-chip");
const named = (page: Page, title: string) => card(page).getByRole("button", { name: title, exact: true });
async function pick(people: Locator, person: { name: string }) {
  await people.click();
  await people.page().getByRole("option", { name: person.name, exact: true }).click();
  await people.page().keyboard.press("Escape");
}
// The day as a chip shows it: the year only when it isn't this one.
const chipDay = (date: string, today: string) => (date.slice(0, 4) === today.slice(0, 4) ? formatBusinessDate(date).replace(/, \d{4}$/, "") : formatBusinessDate(date));

const seed = (inputs: TaskInput[]) => browserDb(async (db) => {
  const ids: string[] = [];
  for (const input of inputs) ids.push(await createTask(db, null, taskInputSchema.parse({ eventId: fallGala().id, managerIds: [admin.id], ...input })));
  return ids;
});
async function open(page: Page, inputs: TaskInput[], lead = helper) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assistantLeadIds: [lead.id] }] });
  const ids = await seed(inputs);
  await page.goto(path);
  await expect(card(page).getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
  return ids;
}

test("a row shows its date, time and person as chips, red once overdue, and its status after the name", async ({ page }) => {
  const day = businessDay();
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, [
    { title: "No date yet" },
    { title: "Pack linens", ...dueOf(day.date(2), "10:00"), assigneeIds: [cook.id] },
    { title: "Order ice", ...dueOf(day.date(3)), status: "blocked", assigneeIds: [cook.id, helper.id] },
    { title: "Call the florist", ...dueOf(day.date(-1), "09:00") },
  ]);
  // The soonest due first, no date last.
  await expect(card(page).locator(".task-check__name")).toHaveText(["Call the florist", "Pack linens", "Order ice", "No date yet"]);
  await expect(chips(page, "Pack linens")).toHaveText([chipDay(day.date(2), day.today), "10:00 AM", new RegExp(`${first(cook)}$`)]);
  const tops = await chips(page, "Pack linens").evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return box.top + box.height / 2; }));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
  await expect(row(page, "Pack linens").locator(".status-pill")).toHaveCount(0);
  await expect(row(page, "Order ice").locator(".status-pill")).toHaveText("Blocked");
  await expect(row(page, "Order ice").getByRole("button", { name: /^Due At/ })).toHaveCount(0);
  // People assigned together are in the order of their ids.
  const lead = cook.id < helper.id ? cook : helper;
  await expect(chips(page, "Order ice").last()).toContainText(`${first(lead)}+1`);
  await expect(chips(page, "No date yet").last()).toHaveText("Needs Delegation");
  const red = await page.evaluate(() => { const probe = document.createElement("i"); probe.style.color = "var(--error)"; document.body.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
  for (const name of [/^Due .*, overdue, Call the florist$/, /^Due At 9:00 AM, overdue, Call the florist$/])
    await expect(card(page).getByRole("button", { name }).last()).toHaveCSS("color", red);
  await expect(row(page, "Pack linens").getByRole("button", { name: /^Due At/ })).not.toHaveCSS("color", red);
  // Picking up and dropping are on the task's page and in the Tasks table.
  await expect(card(page).getByRole("button", { name: /^(Pick Up|Drop)/ })).toHaveCount(0);
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("button", { name: "Pick Up No date yet" })).toBeVisible();
});

test("ticking a task moves it to the Done fold and unticking brings it back", async ({ page }) => {
  await open(page, [{ title: "Pack linens" }, { title: "Order ice" }]);
  await expect(card(page)).toContainText("0 of 2 Done");
  // A ticked row leaves the list, so it is clicked rather than checked.
  await card(page).getByRole("checkbox", { name: "Done: Pack linens" }).click();
  await expect(card(page)).toContainText("1 of 2 Done");
  await expect(named(page, "Pack linens")).toHaveCount(0);
  const fold = card(page).getByRole("button", { name: "Done · 1" });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  await card(page).getByRole("list", { name: "Done Tasks" }).getByRole("checkbox", { name: "Done: Pack linens" }).click();
  await expect(card(page).getByRole("list", { name: "Open Tasks" }).getByRole("button", { name: "Pack linens", exact: true })).toBeVisible();
  await expect(card(page)).toContainText("0 of 2 Done");
  await expect(fold).toHaveCount(0);
});

test("a task's name opens the task over the page, Escape gives focus back, and Open Task goes to its page", async ({ page }) => {
  const day = businessDay();
  const [id] = await open(page, [{ title: "Pack linens", ...dueOf(day.date(2), "10:00"), assigneeIds: [cook.id], notes: "Use the blue crates", description: "Twelve tables", checklist: ["Count them", "Fold them"] },
    { title: "Order ice" }]);
  await browserDb((db) => db.update(s.taskChecklistItems).set({ doneAt: new Date() }).where(eq(s.taskChecklistItems.label, "Count them")));
  const address = page.url();
  await named(page, "Pack linens").click();
  const dialog = page.getByRole("dialog", { name: "Pack linens" });
  await expect(dialog).toContainText("Use the blue crates");
  await expect(dialog).toContainText("Twelve tables");
  await expect(dialog.locator("s")).toHaveText(["Count them"]);
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(dialog).toContainText("10:00 AM");
  await expect(dialog.getByRole("link", { name: cook.name })).toBeVisible();
  await expect(dialog).toContainText("To change this task, open it.");
  expect(page.url()).toBe(address);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(named(page, "Pack linens")).toBeFocused();
  // A press outside closes it too.
  await named(page, "Pack linens").click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(dialog).toBeHidden();
  // A part with nothing in it isn't shown.
  await named(page, "Order ice").click();
  const other = page.getByRole("dialog", { name: "Order ice" });
  await expect(other).toContainText("Created on");
  await expect(other.getByRole("heading", { level: 3 })).toHaveText(["Manager", "Event"]);
  await other.getByRole("button", { name: "Close" }).click();
  await expect(other).toBeHidden();

  await named(page, "Pack linens").click();
  await dialog.getByRole("link", { name: "Open Task" }).click();
  await expect(page).toHaveURL(new RegExp(`#/tasks/${id}$`));
  await expect(page.getByRole("heading", { name: "Pack linens", level: 1 })).toBeVisible();
});

test("whoever manages a task changes its date, time and people from the chips, and the Tasks page shows it", async ({ page }) => {
  const day = businessDay();
  await open(page, [{ title: "Pack linens", ...dueOf(day.date(2), "10:00") }]);
  await row(page, "Pack linens").getByRole("button", { name: /^Due At 10:00 AM/ }).click();
  const editor = page.getByRole("dialog", { name: "Due Date and Time, Pack linens" });
  await editor.getByLabel("Due Date", { exact: true }).fill(day.date(4));
  await setTime(editor, "Due Time", "14:30");
  // A chip shows the change before it is saved.
  const saved = (field: "dueAt" | "assigneeIds") => page.waitForResponse((response) => response.url().includes("/api/tasks/")
    && response.request().method() === "PATCH" && field in (response.request().postDataJSON() as object));
  const dated = saved("dueAt");
  await editor.getByRole("button", { name: "Set", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(row(page, "Pack linens")).toContainText("2:30 PM");
  await dated;
  const people = row(page, "Pack linens").getByRole("combobox", { name: "Assignee, Pack linens" });
  const assigned = saved("assigneeIds");
  // The list saves once it closes.
  await pick(people, cook);
  await assigned;
  await expect(people).toContainText(first(cook));
  await page.goto("/#/tasks/all");
  const line = page.getByRole("region", { name: "Tasks" }).getByRole("row", { name: /Pack linens/ });
  await expect(line).toContainText(formatBusinessDate(day.date(4)));
  await expect(line).toContainText("2:30 PM");
  await expect(line).toContainText(cook.name);
  // Cleared, the row keeps a chip to set a date with, and no time.
  await page.goto(path);
  await row(page, "Pack linens").getByRole("button", { name: /^Due At 2:30 PM/ }).click();
  await editor.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(row(page, "Pack linens").getByRole("button", { name: "Due, Pack linens" })).toBeVisible();
  await expect(row(page, "Pack linens")).not.toContainText("2:30 PM");
});

databaseTest("someone who doesn't manage a task sees its chips and can't change or delete it", async ({ page }) => {
  const day = businessDay();
  await mockBrowserAuth(page, { userId: partTimer.id });
  await open(page, [{ title: "Pack linens", ...dueOf(day.date(2), "10:00"), assigneeIds: [partTimer.id] }], partTimer);
  const line = row(page, "Pack linens");
  await expect(line).toContainText("10:00 AM");
  await expect(line).toContainText(first(partTimer));
  await expect(line.getByRole("combobox")).toHaveCount(0);
  // The name is the row's only button; its tick box still works.
  await expect(line.getByRole("button")).toHaveCount(1);
  await line.getByRole("checkbox", { name: "Done: Pack linens" }).click();
  await expect(card(page)).toContainText("1 of 1 Done");
});

test("the trash can shows on hover and keyboard focus", async ({ page, isMobile }) => {
  test.skip(isMobile, "A phone has no pointer to hover with: the trash can always shows there.");
  await open(page, [{ title: "Pack linens" }, { title: "Order ice" }]);
  const trash = row(page, "Pack linens").getByRole("button", { name: "Delete Pack linens" });
  await page.mouse.move(0, 0);
  await expect(trash).toHaveCSS("opacity", "0");
  await row(page, "Pack linens").hover();
  await expect(trash).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  await expect(trash).toHaveCSS("opacity", "0");
  await row(page, "Pack linens").getByRole("combobox").focus();
  await page.keyboard.press("Tab");
  await expect(trash).toBeFocused();
  await expect(trash).toHaveCSS("opacity", "1");
});

test("the trash can deletes the task, and Undo brings it back", async ({ page }) => {
  await open(page, [{ title: "Pack linens" }, { title: "Order ice" }]);
  const trash = row(page, "Pack linens").getByRole("button", { name: "Delete Pack linens" });
  // Under the pointer on a desktop; always there on a phone.
  await row(page, "Pack linens").hover();
  await expect(trash).toHaveCSS("opacity", "1");
  await trash.click();
  await expect(named(page, "Pack linens")).toHaveCount(0);
  await expect(card(page)).toContainText("0 of 1 Done");
  await page.getByRole("status").filter({ hasText: "Task deleted" }).getByRole("button", { name: "Undo" }).click();
  await expect(named(page, "Pack linens")).toBeVisible();
});

test("the last row adds a task with its date, time and person, and is ready for the next", async ({ page }) => {
  const day = businessDay();
  await open(page, [{ title: "Pack linens" }]);
  const add = card(page).getByRole("group", { name: "Add a Task", exact: true });
  const name = add.getByPlaceholder("Add a task and press Enter");
  await add.getByRole("button", { name: "Due, new task" }).click();
  const editor = page.getByRole("dialog", { name: "Due Date and Time, new task" });
  await editor.getByLabel("Due Date", { exact: true }).fill(day.date(5));
  await setTime(editor, "Due Time", "16:00");
  await editor.getByRole("button", { name: "Set", exact: true }).click();
  const people = add.getByRole("combobox", { name: "Assignee, New Task" });
  await pick(people, cook);
  await name.fill("Steam the tablecloths");
  await name.press("Enter");
  await expect(chips(page, "Steam the tablecloths")).toHaveText([chipDay(day.date(5), day.today), "4:00 PM", new RegExp(`${first(cook)}$`)]);
  await expect(name).toHaveValue("");
  await expect(name).toBeFocused();
  await name.fill("Buy ice");
  await name.press("Enter");
  await expect(chips(page, "Buy ice").last()).toHaveText("Needs Delegation");
  const made = await browserDb((db) => db.select().from(s.tasks).where(eq(s.tasks.eventId, fallGala().id)));
  expect(made.map((task) => task.title).sort()).toEqual(["Buy ice", "Pack linens", "Steam the tablecloths"]);
  // Add Task in the heading is the New task form.
  await card(page).getByRole("button", { name: "Add Task", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New Task" })).toBeVisible();
});

test("an event with no tasks says so, and can take one", async ({ page }) => {
  await open(page, []);
  await expect(card(page)).toContainText("No tasks yet");
  const name = card(page).getByPlaceholder("Add a task and press Enter");
  await name.fill("Buy ice");
  await name.press("Enter");
  await expect(named(page, "Buy ice")).toBeVisible();
  await expect(card(page)).not.toContainText("No tasks yet");
});

test("on a phone the chips wrap under the name, nothing scrolls sideways and the task fills the screen", async ({ page }) => {
  const day = businessDay();
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, [{ title: "Pack the linens, the napkins and the runners for the long tables", ...dueOf(day.date(2), "10:00"), assigneeIds: [cook.id, helper.id] }]);
  const line = card(page).getByRole("listitem").first();
  const name = (await line.locator(".task-check__what").boundingBox())!;
  expect((await line.locator(".task-check__chips").boundingBox())!.y).toBeGreaterThanOrEqual(name.y + name.height);
  expect(await card(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await line.locator(".task-check__name").click();
  const box = (await page.getByRole("dialog").boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(389);
  expect(box.height).toBeGreaterThanOrEqual(840);
  await expectNoCrowding(page.getByRole("dialog"));
});

test("the Tasks card doesn't crowd at 1280×800 with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "Live edit is a desktop tool.");
  const day = businessDay();
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, [{ title: "Pack the linens, the napkins and the runners", ...dueOf(day.date(-2), "10:00"), status: "awaiting_approval", assigneeIds: [cook.id, helper.id] }, { title: "Order ice" }]);
  await startEditing(page);
  await expect(named(page, "Order ice")).toBeVisible();
  await expectNoCrowding(card(page));
});
