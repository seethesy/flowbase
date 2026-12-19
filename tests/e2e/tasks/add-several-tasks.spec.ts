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

// Add several tasks from New task: the review list in entry mode, on the
// real Worker and database.

const admin = seedUsers[0];
const staff = seedUsers.find((user) => user.role === "staff")!;
const kitchenLead = seedUsers.find((user) => user.role === "kitchen_lead")!;
const pending = () => ({ ...fallGala(), status: "pending" as const, date: "2027-03-20", startsAt: "2027-03-20T22:00:00.000Z" });
const eventTasks = (eventId: string) => browserDb((db) => db.select().from(taskRows).where(eq(taskRows.eventId, eventId)));
// The event's Tasks card on Operations (block frames exist only while editing).
const tasksCard = (page: Page) => page.locator('[data-hub-section="tasks"]').first();
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });

test("Add several tasks makes three tasks with the shared due and assignee on the event it was opened from", async ({ page }) => {
  const event = pending();
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto(`/#/events/${event.id}/operations`);
  await tasksCard(page).getByRole("button", { name: "Add task" }).click();
  await page.getByRole("button", { name: "Add several" }).click();
  const sheet = dialog(page, "Add several tasks");
  // Opened from the event, the event is the record.
  await expect(sheet.getByRole("region", { name: "For all rows" })).toContainText("Fall gala");
  await choose(sheet.getByRole("combobox", { name: "Due", exact: true }), { label: "One date for every row" });
  await sheet.getByLabel("Due: One date for every row").fill("2027-03-12");
  await choose(sheet.getByRole("combobox", { name: "Assignee", exact: true }), [admin.id]);
  const titles = sheet.getByRole("textbox", { name: "Task", exact: true });
  for (const [index, title] of ["Buy ice", "Call the florist", "Pack linens"].entries()) await titles.nth(index).fill(title);
  // A row given its own assignee keeps it when the shared one changes afterwards.
  await choose(sheet.getByRole("combobox", { name: "Assignee: Pack linens" }), [kitchenLead.id]);
  await choose(sheet.getByRole("combobox", { name: "Assignee", exact: true }), [staff.id]);
  await expect(sheet).toContainText("3 ticked");
  await sheet.getByRole("button", { name: "Create 3 tasks" }).dblclick();
  await expect(sheet).toBeHidden();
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

test("Add several tasks flags a title already open on the event and starts it unticked; the Tasks page doesn't crowd", async ({ page }) => {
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
  await page.getByRole("button", { name: "Add several" }).click();
  const sheet = dialog(page, "Add several tasks");
  await expectNoCrowding(sheet.getByRole("region", { name: "For all rows" }));
  await choose(sheet.getByRole("combobox", { name: "Record" }), `event:${event.id}`);
  await sheet.getByRole("textbox", { name: "Task", exact: true }).first().fill("Buy ice");
  await expect(sheet).toContainText("Already on this event");
  await expect(sheet.getByRole("checkbox", { name: "Create Buy ice" })).not.toBeChecked();
  // Pasting four lines makes four ticked rows.
  const blank = sheet.getByRole("textbox", { name: "Task", exact: true }).last();
  await blank.focus();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "Book florist\nConfirm cake\nPrint menus\nSeat plan");
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  for (const title of ["Book florist", "Confirm cake", "Print menus", "Seat plan"])
    await expect(sheet.getByRole("checkbox", { name: `Create ${title}` })).toBeChecked();
  await expect(sheet).toContainText("4 ticked");
});
