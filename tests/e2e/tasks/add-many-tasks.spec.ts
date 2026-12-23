import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { taskAssignees, tasks as taskRows } from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { utcToBusinessTime } from "../../../shared/time";

// New task's Add Many tab: the review list beside Add One, on the real Worker
// and database.

const admin = seedUsers[0];
const staff = seedUsers.find((user) => user.role === "staff")!;
const kitchenLead = seedUsers.find((user) => user.role === "kitchen_lead")!;
const pending = () => ({ ...fallGala(), status: "pending" as const, date: "2027-03-20", startsAt: "2027-03-20T22:00:00.000Z" });
const eventTasks = (eventId: string) => browserDb((db) => db.select().from(taskRows).where(eq(taskRows.eventId, eventId)));
// The event's Tasks card on Operations (block frames exist only while editing).
const tasksCard = (page: Page) => page.locator('[data-hub-section="tasks"]').first();
const newTask = (page: Page) => page.getByRole("dialog", { name: "New task" });
const strip = (page: Page) => newTask(page).getByRole("region", { name: "For All Rows" });
const names = (page: Page) => newTask(page).getByRole("textbox", { name: "Task", exact: true });
const addMany = (page: Page) => newTask(page).getByRole("radio", { name: "Add Many" }).click();
// Pastes into the box in focus.
const paste = (page: Page, text: string) => page.evaluate((copied) => {
  const data = new DataTransfer();
  data.setData("text/plain", copied);
  document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);

test("New task opens on Add One with its two tabs, and each keeps what was typed", async ({ page }) => {
  await page.goto("/#/tasks");
  await page.locator(".page-header-right").first().getByRole("button", { name: "New task" }).click();
  await expect(newTask(page).getByRole("radio")).toHaveText(["Add One", "Add Many"]);
  await expect(newTask(page).getByRole("radio", { name: "Add One" })).toBeChecked();
  await expect(newTask(page).getByRole("button", { name: /several/i })).toHaveCount(0);
  await newTask(page).getByRole("textbox", { name: "Title" }).fill("Call the florist");
  await addMany(page);
  await names(page).last().fill("Buy ice");
  await newTask(page).getByRole("radio", { name: "Add One" }).click();
  await expect(newTask(page).getByRole("textbox", { name: "Title" })).toHaveValue("Call the florist");
  await addMany(page);
  await expect(names(page).first()).toHaveValue("Buy ice");
});

test("Add Many creates the ticked rows with the shared due and assignee on the event it was opened from", async ({ page }) => {
  const event = pending();
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto(`/#/events/${event.id}/operations`);
  await tasksCard(page).getByRole("button", { name: "Add task" }).click();
  await addMany(page);
  // Opened from the event, the event is the record.
  await expect(strip(page)).toContainText("Fall gala");
  await choose(strip(page).getByRole("combobox", { name: "Due", exact: true }), { label: "Pick a date…" });
  await strip(page).getByLabel("Due date").fill("2027-03-12");
  await choose(strip(page).getByRole("combobox", { name: "Assignee", exact: true }), [admin.id]);
  await names(page).last().click();
  for (const title of ["Buy ice", "Call the florist", "Pack linens", "Seat plan"]) {
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
  }
  await expect(names(page)).toHaveCount(5);
  // A row given its own assignee keeps it when the shared one changes afterwards.
  await choose(newTask(page).getByRole("combobox", { name: "Assignee: Pack linens" }), [kitchenLead.id]);
  await choose(strip(page).getByRole("combobox", { name: "Assignee", exact: true }), [staff.id]);
  await newTask(page).getByRole("checkbox", { name: "Create Seat plan" }).uncheck();
  await expect(newTask(page)).toContainText("3 ticked");
  await newTask(page).getByRole("button", { name: "Create 3 Tasks" }).dblclick();
  await expect(newTask(page)).toBeHidden();
  const made = await eventTasks(event.id);
  expect(made.map((task) => task.title).sort()).toEqual(["Buy ice", "Call the florist", "Pack linens"]);
  for (const task of made) {
    expect(task.dueHasTime).toBe(false);
    expect(utcToBusinessTime(task.dueAt!).date).toBe("2027-03-12");
  }
  const assignees = await browserDb((db) => db.select().from(taskAssignees));
  const of = (title: string) => assignees.filter((row) => row.taskId === made.find((task) => task.title === title)!.id).map((row) => row.userId);
  expect(of("Buy ice")).toEqual([staff.id]);
  expect(of("Call the florist")).toEqual([staff.id]);
  expect(of("Pack linens")).toEqual([kitchenLead.id]);
});

test("Add Many flags a name already open on the event, pastes a list as rows and renames one in place", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const event = pending();
  await seedRecords({ clients: [juniper()], events: [event] });
  await browserDb((db) => createTask(db, null, taskInputSchema.parse({ title: "Buy ice", eventId: event.id, managerIds: [] })));
  await page.goto("/#/tasks");
  const header = page.locator(".page-header-right").first();
  await startEditing(page);
  await expect(header.getByRole("button", { name: "New task" })).toBeVisible();
  await expectNoCrowding(header);
  await cancelEditing(page);
  await header.getByRole("button", { name: "New task" }).click();
  await addMany(page);
  await expectNoCrowding(strip(page));
  await choose(strip(page).getByRole("combobox", { name: "Record" }), `event:${event.id}`);
  await names(page).last().fill("Buy ice");
  await expect(newTask(page)).toContainText("Already on this event");
  await expect(newTask(page).getByRole("checkbox", { name: "Create Buy ice" })).not.toBeChecked();
  await names(page).last().focus();
  await paste(page, "Book florist\nConfirm cake\nPrint menus\nSeat plan");
  await expect(names(page)).toHaveCount(6);
  for (const title of ["Book florist", "Confirm cake", "Print menus", "Seat plan"])
    await expect(newTask(page).getByRole("checkbox", { name: `Create ${title}` })).toBeChecked();
  await expect(newTask(page)).toContainText("4 ticked");

  // The tick box is level with the name, not with the row's two lines.
  const row = newTask(page).getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "Create Confirm cake" }) });
  const name = row.getByRole("textbox", { name: "Task", exact: true });
  const middle = async (part: typeof row) => { const box = (await part.boundingBox())!; return box.y + box.height / 2; };
  expect(Math.abs(await middle(row.getByRole("checkbox")) - await middle(name))).toBeLessThan(2);
  // A press on the pencil puts the cursor in the name, which shows the focus ring.
  const box = (await name.boundingBox())!;
  await expect(row.locator(".task-review__name svg")).toBeVisible();
  await page.mouse.click(box.x + box.width - 16, box.y + box.height / 2);
  await expect(name).toBeFocused();
  await expect(name).not.toHaveCSS("box-shadow", "none");
  await name.fill("Confirm the cake");
  await expect(newTask(page).getByRole("checkbox", { name: "Create Confirm the cake" })).toBeChecked();
  await expectNoCrowding(newTask(page).locator(".task-review__list"));
});

test("Add Many on a phone keeps every control on screen and wraps a row's chips under its name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/tasks");
  await page.getByRole("button", { name: "New task" }).first().click();
  await addMany(page);
  await names(page).last().focus();
  await paste(page, "Confirm the linen order with the rental vendor\nPrint menus");
  await expect(names(page)).toHaveCount(3);
  await expectNoCrowding(newTask(page).locator(".task-review__list"));
  await expectNoCrowding(strip(page));
  const controls = newTask(page).locator("button, input, [role='combobox']");
  for (const control of await controls.all()) {
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  const row = newTask(page).getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "Create Print menus" }) });
  const nameBox = (await row.getByRole("textbox", { name: "Task", exact: true }).boundingBox())!;
  const dueBox = (await row.getByRole("combobox", { name: "Due: Print menus" }).boundingBox())!;
  expect(dueBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
  await row.getByRole("button", { name: "Remove Print menus" }).click();
  await expect(names(page)).toHaveCount(2);
  await expect(newTask(page).getByRole("button", { name: "Create 1 Task" })).toBeInViewport();
});
