import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staffing › Directory is for finding someone: people are added in Company Settings
// › Staff, which the command search opens. Positions shows what someone is scheduled
// as when their profile has no positions.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const gala = "c4100000-0000-4000-8000-0000000000e1";
const today = utcToBusinessTime(new Date()).date;
const on = (time: string) => businessTimeToUtc(addLocalDays(today, 3), time);

// Whole words: the table has an Address column, and the time tracking notice a More button.
const adding = /^(Invite|Add|More Ways|Create|New)\b/;

test("nobody adds people from the directory, and its header keeps no room for it", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staff");
  const header = page.locator('[data-page-header="staff.list"]');
  await expect(page.getByRole("row", { name: staffUser.name })).toBeVisible();
  await expect(header.getByRole("button")).toHaveCount(0);
  await expect(header.getByRole("combobox")).toHaveCount(0);
  await expect(header.locator(".page-header-action")).toHaveCount(0);
  expect(await header.locator(".page-header-right").evaluate((side) => getComputedStyle(side).display)).toBe("none");
  // One line of title, and the list right under it.
  expect((await header.boundingBox())!.height).toBeLessThan(90);
  await startEditing(page);
  await expectNoCrowding(header);
  await expectNoCrowding(page.locator('.filter-row[data-filter-row="staff.staff-directory"]'));
  await cancelEditing(page);

  for (const role of ["software_engineer", "technical", "sales_manager", "staff"] as const) {
    const other = await openAs(browser, role);
    await other.goto("/#/staff");
    await expect(other.getByPlaceholder("Search name or email…")).toBeVisible();
    await expect(other.locator("#main-content").getByRole("button", { name: adding })).toHaveCount(0);
    await expect(other.getByRole("combobox", { name: adding })).toHaveCount(0);
    await other.context().close();
  }
});

test("searching for Invite opens Company Settings › Staff, where an Admin adds people", async ({ page }) => {
  await page.goto("/#/staff");
  await expect(page.getByPlaceholder("Search name or email…")).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search Your Workspace" }).getByPlaceholder("Search pages, clients, leads, events, venues, items, vendors, recipes…").fill("Invite");
  const found = page.getByRole("region", { name: "Pages" }).getByRole("button").first();
  await expect(found).toHaveText(/^Invite User · Company Settings › Staff$/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/company-settings\/staff$/);
  for (const name of ["Invite User", "Create Staff"]) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
});

test("someone scheduled as a Server with no profile positions shows Server in Positions", async ({ page }) => {
  await browserDb(async (db) => {
    await db.update(s.users).set({ positions: [] }).where(eq(s.users.id, staffUser.id));
    await db.insert(s.events).values({ id: gala, title: "Fall gala", startsAt: on("17:00"), status: "preparation" });
    const [shift] = await db.insert(s.eventShifts).values({ eventId: gala, kind: "event_day", startsAt: on("16:00"), endsAt: on("23:00") })
      .returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: staffUser.id,
      notifiedAssigneeId: staffUser.id, notifiedDetail: { date: addLocalDays(today, 3), position: "Server", time: "4PM–11PM", eventTitle: "Fall gala" } });
  });
  await page.goto("/#/staff");
  await page.getByPlaceholder("Search name or email…").fill(staffUser.name);
  const row = page.getByRole("row", { name: staffUser.name });
  await expect(row.locator(".staff-position-chips")).toHaveText("Server");
});
