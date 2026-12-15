import { test, expect } from "../auth-fixture";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Every record name that opens its page is a record bubble (pale
// green, its type's icon); Status pills never become links.

const admin = seedUsers[0];
const today = utcToBusinessTime(new Date()).date;

test("Sales › Leads shows the lead and its proposal as bubbles", async ({ page }) => {
  await seedLeads([lead({ name: "Synthetic Ada Park" })]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  const bubble = page.locator('.record-bubble[data-record-kind="lead"]', { hasText: "Synthetic Ada Park" }).first();
  await expect(bubble).toBeVisible();
  await expect(page.getByRole("link", { name: "Synthetic Ada Park" }).first()).toHaveClass(/record-bubble/);
  // The Status bubble stays plain text, not a link.
  await expect(page.locator("a .status-pill, a.status-pill")).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(bubble.locator(".."));
});

test("Kitchen › Overview shows each event as a bubble", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), date: today, startTime: "18:00" }] });
  await browserDb(async (db) => {
    const [rib] = await db.insert(s.recipes).values({ name: "Synthetic short rib", category: "Mains" }).returning();
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id, leavesKitchenAt: businessTimeToUtc(today, "16:30") }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains", plannedQuantity: 75 });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/kitchen/overview");
  const bubble = page.locator('.record-bubble[data-record-kind="event"]', { hasText: fallGala().title }).first();
  await expect(bubble).toBeVisible();
  await bubble.click();
  await expect(page).toHaveURL(new RegExp(`/kitchen/events/${fallGala().id}`));
});

test("Tasks show the task and its event as bubbles", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => createTask(db, null, taskInputSchema.parse({
    title: "Synthetic load truck", assigneeIds: [admin.id], managerIds: [], eventId: fallGala().id,
  })));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/tasks");
  // The task is assigned to the viewer, so it shows in My Tasks and All Tasks: check the first.
  const task = page.locator('a.task-title.record-bubble[data-record-kind="task"]', { hasText: "Synthetic load truck" }).first();
  await expect(task).toBeVisible();
  await expect(page.locator('.record-bubble[data-record-kind="event"]', { hasText: fallGala().title }).first()).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(task.locator(".."));
});

test("the dashboard's task and event names are bubbles", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => createTask(db, null, taskInputSchema.parse({
    title: "Synthetic polish chafers", assigneeIds: [admin.id], managerIds: [], eventId: fallGala().id,
  })));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/");
  const card = page.locator(".dashboard-card--my-tasks");
  await expect(card.locator('.record-bubble[data-record-kind="task"]', { hasText: "Synthetic polish chafers" })).toBeVisible();
  await expect(card.locator('.record-bubble[data-record-kind="event"]', { hasText: fallGala().title })).toBeVisible();
});
