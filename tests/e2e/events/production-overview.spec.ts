import { choose } from "../dropdown";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { test, expect, signedInUser } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { productionPath } from "../../../shared/production";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import * as s from "../../../worker/db/schema";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

test("the daily notice's link shows the event's production list, which follows a task finished elsewhere", async ({ page }) => {
  const today = utcToBusinessTime(new Date()).date;
  const date = addLocalDays(today, 9);
  const event = { ...fallGala(), date, productionLeadId: signedInUser.id };
  const other = { ...fallGala(), id: randomUUID(), date, title: "Winter lunch" };
  await seedRecords({ clients: [juniper()], events: [event, other] });
  const taskId = randomUUID();
  await browserDb(async (db) => {
    await db.insert(s.tasks).values([
      { id: taskId, eventId: event.id, title: "Build arch", type: "production", dueAt: businessTimeToUtc(date, "09:00") },
      { eventId: other.id, title: "Pack linens", type: "production", dueAt: businessTimeToUtc(date, "09:00") },
    ]);
    await db.insert(s.taskAssignees).values({ taskId, userId: signedInUser.id });
  });
  await page.goto(`/#${productionPath(event.id, date, today)}`);
  const line = page.locator(".production-work").getByRole("listitem").filter({ hasText: "Build arch" });
  await expect(line.getByRole("checkbox", { name: "Complete Build arch" })).not.toBeChecked();
  await expect(page.getByText("Pack linens")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Show done/ })).toHaveCount(0);
  await browserDb((db) => db.update(s.tasks).set({ status: "done" }).where(eq(s.tasks.id, taskId)));
  await page.reload();
  await page.getByRole("button", { name: "Show done (1)" }).click();
  await expect(line.getByRole("checkbox", { name: "Complete Build arch" })).toBeChecked();
  await expect(page.getByText("Pack linens")).toHaveCount(0);
});

test("two same-day events show their open work and flag full truck capacity", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 2);
  const first = { ...fallGala(), date, title: "Autumn gala" };
  const second = { ...fallGala(), id: randomUUID(), date, title: "Winter lunch" };
  await seedRecords({ clients: [juniper()], events: [first, second] });
  await browserDb(async (db) => {
    const trucks = await db.select().from(s.trucks);
    for (const [index, event] of [first, second].entries()) {
      await db.insert(s.pullLists).values({ eventId: event.id, scheduledAt: businessTimeToUtc(date, "10:00") });
      await db.insert(s.truckAssignments).values({ truckId: trucks[index].id, eventId: event.id,
        departsAt: businessTimeToUtc(date, "11:00"), returnsAt: businessTimeToUtc(date, "21:00") });
    }
    await db.insert(s.truckAssignments).values({ truckId: trucks[2].id, eventId: first.id,
      departsAt: businessTimeToUtc(date, "11:00"), returnsAt: businessTimeToUtc(date, "21:00") });
    for (const event of [first, second]) {
      const [shift] = await db.insert(s.eventShifts).values({ eventId: event.id, kind: "event_day",
        startsAt: businessTimeToUtc(date, "12:00"), endsAt: businessTimeToUtc(date, "20:00") }).returning();
      await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service",
        assigneeId: signedInUser.id });
      // Done work is behind Show done, so each event has a line still to do.
      await db.insert(s.tasks).values({ eventId: event.id, title: `Build arch for ${event.title}`, type: "production", dueAt: businessTimeToUtc(date, "09:00") });
    }
  });
  await page.goto("/#/production");
  await expect(page.getByRole("heading", { name: "Production", level: 1 })).toBeVisible();
  const work = (name: string) => page.locator(".production-work").getByRole("listitem").filter({ hasText: name });
  await expect(work("Build arch for Autumn gala").getByRole("link", { name: "Autumn gala" })).toBeVisible();
  await expect(work("Build arch for Winter lunch").getByRole("link", { name: "Winter lunch" })).toBeVisible();
  await expect(page.getByText("All 3 trucks are assigned")).toBeVisible();
  await expect(page.getByText("Staff shifts overlap.")).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Event", exact: true }), [second.id]);
  await expect(work("Build arch for Winter lunch")).toBeVisible();
  await expect(work("Build arch for Autumn gala")).toHaveCount(0);
  // Finished work, the scheduled pull among it, is behind Show done.
  await expect(work("Schedule inventory pull")).toHaveCount(0);
  await page.getByRole("button", { name: /^Show done/ }).click();
  await expect(work("Schedule inventory pull").getByRole("checkbox")).toBeChecked();
});

// The Events screen's Production tab.
test("checks off a task in place, and the check stays after a reload", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 2);
  const event = { ...fallGala(), date };
  await seedRecords({ clients: [juniper()], events: [event] });
  const taskId = randomUUID();
  await browserDb((db) => db.insert(s.tasks).values({ id: taskId, eventId: event.id, title: "Build arch", type: "production",
    dueAt: businessTimeToUtc(date, "09:00") }));
  await page.goto("/#/production");
  const line = page.getByRole("listitem").filter({ hasText: "Build arch" });
  await expect(line).toContainText("Task");
  await expect(line).toContainText("9:00 AM");
  await expect(line.getByRole("link", { name: event.title })).toBeVisible();
  // A done row moves behind "Show done", so click rather than check().
  await line.getByRole("checkbox", { name: "Complete Build arch" }).click();
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.tasks).where(eq(s.tasks.id, taskId)))[0].status)).toBe("done");
  await page.reload();
  // Done rows wait behind "Show done (n)".
  await expect(page.getByRole("listitem").filter({ hasText: "Build arch" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show done (1)" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Build arch" }).getByRole("checkbox")).toBeChecked();
  await page.getByRole("button", { name: "Hide done (1)" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Build arch" })).toHaveCount(0);
});

// Open staff slots are one line per event with Assign; the questions
// filter is chips only; a dish row names its dish; teams read in sentence case.
test("groups open slots per event, names dishes and keeps chips only", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 2);
  const event = { ...fallGala(), date, title: "Holiday party" };
  await seedRecords({ clients: [juniper()], events: [event] });
  await browserDb(async (db) => {
    const [shift] = await db.insert(s.eventShifts).values({ eventId: event.id, kind: "event_day",
      startsAt: businessTimeToUtc(date, "12:00"), endsAt: businessTimeToUtc(date, "20:00") }).returning();
    await db.insert(s.eventStaffSlots).values([
      { shiftId: shift.id, position: "Server", department: "service" },
      { shiftId: shift.id, position: "Bartender", department: "bar", sortOrder: 1 },
    ]);
    const [tart] = await db.insert(s.recipes).values({ name: "Synthetic lemon tart", category: "Desserts" }).returning();
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: event.id, leavesKitchenAt: businessTimeToUtc(date, "16:00") }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: tart.id, course: "Desserts" });
  });
  await page.goto("/#/production");
  // One line for the event's open slots, with Assign to its Staffing.
  const slots = page.locator(".readiness-slots").filter({ hasText: "Holiday party: 2 open slots" });
  await expect(slots).toHaveCount(1);
  await expect(page.getByText(/Who fills the .* slot\?/)).toHaveCount(0);
  await expect(slots.getByRole("link", { name: /^Assign/ })).toHaveAttribute("href", new RegExp(`#/events/${event.id}\\?tab=staff$`));
  // Chips only: Open, Answered, Dismissed, All; no Show/Hide links.
  const chips = page.getByRole("group", { name: "Question status" });
  await expect(chips.getByRole("button")).toHaveText([/^Open/, /^Answered/, /^Dismissed/, "All"]);
  await expect(page.getByRole("button", { name: /^(Show|Hide) (Answered|Dismissed)/ })).toHaveCount(0);
  // The dish row names the dish.
  await expect(page.getByRole("listitem").filter({ hasText: "Set quantity: Synthetic lemon tart" })).toHaveCount(1);
  // Departments read in sentence case.
  await expect(page.getByText("service", { exact: true })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.locator(".filter-row").first());
  await expectNoCrowding(slots);
});

test("the Days filter reaches 30 days ahead", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 20);
  const event = { ...fallGala(), date };
  await seedRecords({ clients: [juniper()], events: [event] });
  await browserDb((db) => db.insert(s.tasks).values({ eventId: event.id, title: "Order linens", type: "production",
    dueAt: businessTimeToUtc(date, "10:00") }));
  await page.goto("/#/production");
  await expect(page.getByText("Order linens")).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "Days" }), "30");
  await expect(page.getByText("Order linens")).toBeVisible();
});
