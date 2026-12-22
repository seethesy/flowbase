import type { Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The staff page's Completed Tasks card: how many tasks the person finished and
// the newest of them, for the person, Admins and roles with the permission.
// Seed people and invented tasks only.
const personOf = (role: (typeof seedUsers)[number]["role"]) => seedUsers.find((user) => user.role === role)!;
const admin = personOf("admin");
const staff = personOf("staff");
const DAY = 24 * 60 * 60_000;
// The section: the page draws its blocks without ids until it has a saved layout.
const card = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Completed Tasks", exact: true }) });
const listed = (page: Page) => card(page).getByRole("list", { name: "Completed tasks" }).getByRole("listitem");

async function finish(userId: string, tasks: { title: string; ago: number; eventId?: string }[]) {
  await browserDb(async (db) => {
    for (const { title, ago, eventId } of tasks) {
      const [task] = await db.insert(s.tasks).values({ title, eventId, status: "done", completedAt: new Date(Date.now() - ago), completedBy: userId, createdBy: admin.id }).returning();
      await db.insert(s.taskAssignees).values({ taskId: task.id, userId });
    }
  });
}

test("an Admin sees a person's completed tasks, this week's newest first, and opens them all in Tasks", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await finish(staff.id, [
    { title: "Order linens", ago: 1000, eventId: fallGala().id },
    { title: "Count chafers", ago: 0 },
    { title: "Book the van", ago: 40 * DAY },
  ]);
  await finish(admin.id, [{ title: "Someone else's task", ago: 0 }]);
  await page.goto(`/#/staff/${staff.id}`);
  await expect(card(page).getByRole("radio", { name: "This Month" })).toBeChecked();
  await expect(card(page).getByRole("definition")).toHaveText(["2", "2", "3"]);
  await card(page).getByRole("radio", { name: "This Week" }).click();
  await expect(listed(page)).toHaveCount(2);
  await expect(listed(page).nth(0)).toContainText("Count chafers");
  await expect(listed(page).nth(1)).toContainText("Order linens");
  await expect(listed(page).nth(1).getByRole("link")).toHaveAttribute("href", `#/events/${fallGala().id}`);
  await card(page).getByRole("radio", { name: "All Time" }).click();
  await expect(listed(page)).toHaveCount(3);

  await card(page).getByRole("link", { name: "View All 3 in Tasks" }).click();
  await expect(page).toHaveURL(new RegExp(`#/tasks/all\\?.*assigneeId=${staff.id}`));
  for (const title of ["Count chafers", "Order linens", "Book the van"])
    await expect(page.getByRole("link", { name: title }).first()).toBeVisible();
  await expect(page.getByText("Someone else's task")).toHaveCount(0);
});

test("a person sees their own on My profile, and not a colleague's", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  const seller = personOf("salesperson");
  await finish(seller.id, [{ title: "Call the florist", ago: 0 }]);
  await mockBrowserAuth(page, { userId: seller.id });
  await page.goto("/#/profile");
  await expect(listed(page)).toHaveCount(1);
  await expect(card(page)).toContainText("Call the florist");
  const asked: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/completed-tasks")) asked.push(request.url()); });
  await page.goto(`/#/staff/${staff.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(staff.name);
  await expect(page.getByRole("heading", { name: "Employee profile" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("the card at 1280×800 with the page editor open is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await finish(staff.id, [{ title: "Order linens", ago: 1000, eventId: fallGala().id }, { title: "Count chafers", ago: 0 }]);
  await page.goto(`/#/staff/${staff.id}`);
  await expect(listed(page)).toHaveCount(2);
  await expectNoCrowding(card(page));
  await startEditing(page);
  await expect(listed(page)).toHaveCount(2);
  await expectNoCrowding(card(page));
  await cancelEditing(page);
});
