import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { tasks as taskRows } from "../../../worker/db/schema";
import { createTaskTemplate } from "../../../worker/records/tasks/task-templates";
import { taskTemplateInputSchema } from "../../../shared/tasks";

// Generate tasks on the event's Tasks card: the review list of what the
// matching task templates suggest, on the real Worker and database.

const admin = seedUsers[0];
const pending = () => ({ ...fallGala(), status: "pending" as const, date: "2027-03-20", startsAt: "2027-03-20T22:00:00.000Z" });
const seedTemplate = (items: string[]) => browserDb((db) => createTaskTemplate(db, { userId: admin.id, role: "admin" },
  taskTemplateInputSchema.parse({ name: "Gala prep", autoAdd: "all", items: items.map((title) => ({ title, offsetDays: -2, time: "10:00" })) })));
const eventTasks = (eventId: string) => browserDb((db) => db.select().from(taskRows).where(eq(taskRows.eventId, eventId)));
// The event's Tasks card on Operations (block frames exist only while editing).
const tasksCard = (page: Page) => page.locator('[data-hub-section="tasks"]').first();
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });

test("Generate tasks lists the template's tasks unticked and creates only the ticked ones, once", async ({ page }) => {
  const event = pending();
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTemplate(["Order linens", "Print menus", "Seat plan", "Book florist"]);
  await page.goto(`/#/events/${event.id}/operations`);
  // The empty card counts what the template suggests.
  await expect(tasksCard(page)).toContainText("No tasks yet");
  await expect(tasksCard(page)).toContainText("4 suggested tasks from 1 template match this event.");
  await expect(tasksCard(page).getByRole("button", { name: "Generate Tasks" })).toBeVisible();
  await tasksCard(page).getByRole("button", { name: "Generate", exact: true }).click();
  const review = dialog(page, "Generate Tasks");
  await expect(review.getByRole("region", { name: "Gala prep" })).toContainText("4 suggested");
  const boxes = review.getByRole("checkbox", { name: /^Create / });
  await expect(boxes).toHaveCount(4);
  for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  const create = review.getByRole("button", { name: /^Create \d+ Tasks?$/ });
  await expect(create).toBeDisabled();
  await expect(review).toContainText("0 of 4 ticked");

  for (const title of ["Order linens", "Print menus", "Seat plan"]) await review.getByRole("checkbox", { name: `Create ${title}` }).check();
  await expect(review).toContainText("3 of 4 ticked");
  const button = review.getByRole("button", { name: "Create 3 Tasks" });
  // A double press creates each task once.
  await button.dblclick();
  await expect(review).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "3 tasks created" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Event Tasks" }).getByRole("list", { name: "Open Tasks" }).getByRole("listitem")).toHaveCount(3);
  expect((await eventTasks(event.id)).map((task) => task.title).sort()).toEqual(["Order linens", "Print menus", "Seat plan"]);

  // Opened again, the three are already on the event and only one is offered.
  await tasksCard(page).getByRole("button", { name: "Generate", exact: true }).click();
  const again = dialog(page, "Generate Tasks");
  await expect(again.getByRole("checkbox", { name: /^Create / })).toHaveCount(1);
  const already = again.getByRole("region", { name: "Already on this event" });
  for (const title of ["Order linens", "Print menus", "Seat plan"]) await expect(already).toContainText(title);
  await expect(already.getByRole("checkbox")).toHaveCount(3);
  for (const box of await already.getByRole("checkbox").all()) await expect(box).toBeDisabled();
});

test("Generate tasks keeps a row's own due date when the shared due changes, and asks before discarding", async ({ page }) => {
  const event = pending();
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTemplate(["Order linens", "Print menus"]);
  await page.goto(`/#/events/${event.id}/operations`);
  await tasksCard(page).getByRole("button", { name: "Generate", exact: true }).click();
  const review = dialog(page, "Generate Tasks");
  const strip = review.getByRole("region", { name: "For All Rows" });
  await choose(review.getByRole("combobox", { name: "Due: Order linens" }), { label: "Pick a date…" });
  await review.getByLabel("Due: Order linens date").fill("2027-03-01");
  await choose(strip.getByRole("combobox", { name: "Due", exact: true }), { label: "Pick a date…" });
  await strip.getByLabel("Due Date").fill("2027-03-10");
  await expect(review.getByRole("combobox", { name: "Due: Order linens" })).toContainText("Mar 1, 2027");
  await expect(review.getByRole("combobox", { name: "Due: Print menus" })).toContainText("Mar 10, 2027");
  await expectNoCrowding(review.locator(".task-review__list"));
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("alertdialog", { name: "Discard these tasks?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep Editing" }).click();
  await expect(review).toBeVisible();
});

test("Generate tasks is a full-screen sheet on a phone, with reachable buttons", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const event = pending();
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTemplate(["Order linens", "Print menus"]);
  await page.goto(`/#/events/${event.id}/operations`);
  await tasksCard(page).getByRole("button", { name: "Generate", exact: true }).click();
  const review = dialog(page, "Generate Tasks");
  await expect(review.getByRole("checkbox", { name: "Create Print menus" })).toBeVisible();
  const box = (await review.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(389);
  expect(box.height).toBeGreaterThanOrEqual(843);
  await expect(review.getByRole("textbox", { name: "Task", exact: true }).nth(1)).toHaveValue("Print menus");
  await expectNoCrowding(review.locator(".task-review__list"));
  for (const name of ["Cancel", /^Create \d+ Tasks?$/]) {
    const button = review.getByRole("button", { name });
    await expect(button).toBeInViewport();
  }
});

test("the event's Tasks card doesn't crowd at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const event = pending();
  await seedRecords({ clients: [juniper()], events: [event] });
  await seedTemplate(["Order linens"]);
  await page.goto(`/#/events/${event.id}/operations`);
  await startEditing(page);
  await expect(tasksCard(page).getByRole("button", { name: "Generate", exact: true })).toBeVisible();
  await expectNoCrowding(tasksCard(page));
  await cancelEditing(page);
});
