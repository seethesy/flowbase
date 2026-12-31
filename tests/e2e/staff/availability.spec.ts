import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { setTime } from "../time-input";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";

// Staff availability on the real Worker and database: My availability and its
// dialogs, the Availability card on staff pages and the notice when
// someone becomes unavailable for a shift, and the Schedule's
// Availability view, grouped person picker and "unavailable" badge.
const kitchenStaff = seedUsers.find((user) => user.role === "kitchen_staff")!;
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const dana = "c4300000-0000-4000-8000-0000000000d1";
const gala = "c4300000-0000-4000-8000-0000000000f1";
const today = utcToBusinessTime(new Date()).date;
const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today, days), time);
// The Monday of this week, as the Grid shows it.
const monday = addLocalDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));

const sectionOf = (page: Page, title: string) =>
  page.locator("section", { has: page.getByRole("heading", { name: title, exact: true }) }).last();

// A staff member with no sign-in and a booked event whose 3PM–12AM
// Server role is open.
async function seed() {
  await browserDb(async (db) => {
    await db.insert(s.users).values({ id: dana, email: "", name: "Dana Brooks", role: "part_time_staff", mobile: "2025559901",
      status: "active", hasAccount: false });
    await db.insert(s.events).values({ id: gala, title: "Fall gala", startsAt: on(3, "17:00"), status: "preparation" });
    const [shift] = await db.insert(s.eventShifts).values({ eventId: gala, kind: "event_day", startsAt: on(3, "15:00"), endsAt: on(4, "00:00") })
      .returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", timeText: "3PM–12AM" });
  });
}

test("My availability: Add unavailable opens on today and All day; the usual week saves; no Request time off", async ({ page, browser }) => {
  await seed();
  const context = await browser.newContext();
  const staff = await context.newPage();
  await mockBrowserAuth(staff, { userId: kitchenStaff.id });
  await staff.goto("/#/staffing/my-schedule");
  const card = sectionOf(staff, "My Availability");
  await expect(card.getByRole("table", { name: "Usual week" })).toBeVisible();
  await expect(staff.getByRole("button", { name: "Request time off" })).toHaveCount(0);
  // No Availability view (or any view switch) for Staff.
  await expect(staff.getByRole("radio", { name: "Availability" })).toHaveCount(0);

  // The dialog opens on today and All day; Save adds a whole day for today.
  await card.getByRole("button", { name: "Add Unavailable", exact: true }).click();
  const dialog = staff.getByRole("dialog", { name: "Add Unavailable" });
  await expect(dialog.getByLabel("Unavailable From", { exact: true })).toHaveValue(today);
  await expect(dialog.getByLabel("Unavailable to", { exact: true })).toHaveValue(today);
  await expect(dialog.getByRole("radio", { name: "All day" })).toBeChecked();
  // Staff add their own: no Who picker.
  await expect(dialog.getByRole("combobox", { name: "Who" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  const entries = card.getByRole("table", { name: "Unavailable" });
  await expect(entries.getByRole("row", { name: new RegExp(formatBusinessWeekdayDate(today)) })).toContainText("All day");

  // Monday Not available and Tuesday 5PM–11PM survive a reload.
  await card.getByRole("button", { name: "Edit Usual Week" }).click();
  const week = staff.getByRole("dialog", { name: "Usual week" });
  await week.getByRole("radiogroup", { name: "Monday" }).getByRole("radio", { name: "Not Available" }).click();
  await week.getByRole("radiogroup", { name: "Tuesday" }).getByRole("radio", { name: "Hours" }).click();
  await setTime(week, "Tuesday From", "17:00");
  await setTime(week, "Tuesday Until", "23:00");
  await week.getByRole("button", { name: "Save" }).click();
  await expect(week).toHaveCount(0);
  await staff.reload();
  const usual = sectionOf(staff, "My Availability").getByRole("table", { name: "Usual week" });
  await expect(usual.locator('tr[data-day="Monday"]')).toContainText("Not Available");
  await expect(usual.locator('tr[data-day="Tuesday"]')).toContainText("5PM–11PM");
  await expect(usual.locator('tr[data-day="Wednesday"]')).toContainText("All day");
  await context.close();

  // The Grid greys their Monday.
  await page.goto("/#/staffing/schedule");
  await page.getByRole("radio", { name: "Grid" }).click();
  await expect(page.locator(`tr[data-person="${kitchenStaff.id}"] td[data-day="${monday}"]`)).toHaveClass(/is-off/);
});

test("Admin adds part of a day for staff with no sign-in and edits a staff member's own entry; Entered by and Changed by show", async ({ page }) => {
  await seed();
  const day = addLocalDays(today, 9);
  await browserDb(async (db) => {
    await db.insert(s.staffTimeOff).values({ userId: kitchenStaff.id, kind: "unavailable", status: "approved", fromDate: day, toDate: day,
      note: "Exam", createdBy: kitchenStaff.id });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/my-schedule");
  const card = sectionOf(page, "My Availability");
  await card.getByRole("button", { name: "Add Unavailable", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add Unavailable" });
  await dialog.getByRole("combobox", { name: "Who" }).click();
  await page.getByRole("option", { name: /Dana Brooks/ }).click();
  await dialog.getByLabel("Unavailable From", { exact: true }).fill(day);
  await dialog.getByLabel("Unavailable to", { exact: true }).fill(day);
  await dialog.getByRole("radio", { name: "Part of the Day" }).click();
  await setTime(dialog, "Unavailable Until Time", "16:00");
  await dialog.getByLabel("Note").fill("Class until 3:30");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);

  // On Dana's page: Until 4PM, entered by the Admin.
  await page.goto(`/#/staff/${dana}`);
  const danaCard = sectionOf(page, "Availability");
  const row = danaCard.getByRole("table", { name: "Unavailable" }).getByRole("row", { name: /Class until 3:30/ });
  await expect(row).toContainText("Until 4PM");
  await expect(row).toContainText(/Entered by /);

  // The Admin changes the hours of the staff member's own entry.
  await page.goto(`/#/staff/${kitchenStaff.id}`);
  const theirs = sectionOf(page, "Availability").getByRole("table", { name: "Unavailable" }).getByRole("row", { name: /Exam/ });
  await expect(theirs).toContainText(`Entered by ${kitchenStaff.name}`);
  await theirs.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Unavailable" });
  await edit.getByRole("radio", { name: "Part of the Day" }).click();
  await setTime(edit, "Unavailable From Time", "08:00");
  await setTime(edit, "Unavailable Until Time", "12:00");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(theirs).toContainText("8AM–12PM");
  await expect(theirs).toContainText(/Changed by /);

  // The card at 1280×800 with the editor open (agents workflow §4.3).
  await startEditing(page);
  await expectNoCrowding(page.locator(".availability-card .availability-actions"));
  await expectNoCrowding(page.locator(".availability-card .availability-columns"));
});

test("staff pages: Admin sets a no-sign-in person's usual week and an entry, both on the Grid; Staff see no card on others' pages", async ({ page, browser }) => {
  await seed();
  await page.goto(`/#/staff/${dana}`);
  const card = sectionOf(page, "Availability");
  await card.getByRole("button", { name: "Edit Usual Week" }).click();
  const week = page.getByRole("dialog", { name: "Usual week" });
  await week.getByRole("radiogroup", { name: "Monday" }).getByRole("radio", { name: "Not Available" }).click();
  await week.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("table", { name: "Usual week" }).locator('tr[data-day="Monday"]')).toContainText("Not Available");
  await expect(card).toContainText(/Entered by /);
  // Add unavailable opens on today and All day; it is Dana's.
  await card.getByRole("button", { name: "Add Unavailable", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add Unavailable" });
  await expect(dialog.getByRole("radio", { name: "All day" })).toBeChecked();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("table", { name: "Unavailable" }).getByRole("row", { name: new RegExp(formatBusinessWeekdayDate(today)) })).toBeVisible();

  await page.goto("/#/staffing/schedule");
  await page.getByRole("radio", { name: "Grid" }).click();
  await expect(page.locator(`tr[data-person="${dana}"] td[data-day="${monday}"]`)).toHaveClass(/is-off/);
  await expect(page.locator(`tr[data-person="${dana}"] td[data-day="${today}"]`)).toHaveClass(/is-off/);

  // A Staff user sees no Availability card on someone else's page, only on their own.
  const context = await browser.newContext();
  const staff = await context.newPage();
  await mockBrowserAuth(staff, { userId: staffUser.id });
  await staff.goto(`/#/staff/${kitchenStaff.id}`);
  await expect(staff.getByRole("heading", { name: "Contact", exact: true })).toBeVisible();
  await expect(staff.getByRole("heading", { name: "Availability", exact: true })).toHaveCount(0);
  await staff.goto(`/#/staff/${staffUser.id}`);
  await expect(staff.getByRole("heading", { name: "Availability", exact: true })).toBeVisible();
  await context.close();
});

test("a staff member marks a day they hold a role from My schedule, and nobody is notified", async ({ browser }) => {
  await seed();
  await browserDb(async (db) => {
    await db.update(s.eventStaffSlots).set({ assigneeId: kitchenStaff.id }).where(eq(s.eventStaffSlots.position, "Server"));
  });
  const context = await browser.newContext();
  const staff = await context.newPage();
  await mockBrowserAuth(staff, { userId: kitchenStaff.id });
  await staff.goto("/#/staffing/my-schedule");
  const card = sectionOf(staff, "My Availability");
  const mark = async (day: string) => {
    await card.getByRole("button", { name: "Add Unavailable", exact: true }).click();
    const dialog = staff.getByRole("dialog", { name: "Add Unavailable" });
    await dialog.getByLabel("Unavailable From", { exact: true }).fill(day);
    await dialog.getByLabel("Unavailable to", { exact: true }).fill(day);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
  };
  const jobs = () => browserDb((db) => db.select({ id: s.jobs.id }).from(s.jobs));
  const before = (await jobs()).length;
  await mark(addLocalDays(today, 3));
  await expect(card.getByRole("table", { name: "Unavailable" }).getByRole("row", { name: new RegExp(formatBusinessWeekdayDate(addLocalDays(today, 3))) })).toBeVisible();
  expect(await jobs()).toHaveLength(before);
  await context.close();
});

test("the Availability view shows each person's day; a cell opens Add unavailable; the picker groups people and an unavailable person gets a badge", async ({ page }) => {
  await seed();
  const galaDay = addLocalDays(today, 3);
  await browserDb(async (db) => {
    // Kitchen staff can't work until 4PM on the gala's day; Dana is off all day.
    await db.insert(s.staffTimeOff).values([
      { userId: kitchenStaff.id, kind: "unavailable", status: "approved", fromDate: galaDay, toDate: galaDay, endTime: "16:00", note: "Class" },
      { userId: dana, kind: "unavailable", status: "approved", fromDate: galaDay, toDate: galaDay, note: "Wedding" },
    ]);
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  await page.getByRole("radio", { name: "Availability" }).click();
  const view = page.getByRole("table", { name: "Availability" });
  await expect(page.getByTestId("availability-week")).toBeVisible();
  const cell = (person: string, day: string) => view.locator(`tr[data-person="${person}"] td[data-day="${day}"]`);
  if (!(await cell(dana, galaDay).count())) await page.getByRole("button", { name: "Next Week" }).click();
  // Part of the day, unavailable and available.
  await expect(cell(kitchenStaff.id, galaDay)).toHaveAttribute("data-state", "part");
  await expect(cell(kitchenStaff.id, galaDay)).toContainText("Free from 4PM");
  await expect(cell(dana, galaDay)).toHaveAttribute("data-state", "off");
  await expect(cell(dana, galaDay)).toContainText("Wedding");
  await expect(cell(staffUser.id, galaDay)).toHaveAttribute("data-state", "available");

  // An Available cell opens Add unavailable for that person and day; saving greys it.
  await cell(staffUser.id, galaDay).getByRole("button").click();
  const dialog = page.getByRole("dialog", { name: "Add Unavailable" });
  await expect(dialog.getByLabel("Unavailable From", { exact: true })).toHaveValue(galaDay);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(cell(staffUser.id, galaDay)).toHaveAttribute("data-state", "off");

  // The List's person picker for the 3PM–12AM role shows kitchen staff
  // under Part of the day (amber, with their free hours), Dana red
  // with the reason on hover, and everyone else green.
  await page.getByRole("radio", { name: "List" }).click();
  await page.locator(`tr[data-event-id="${gala}"] .sheet-date`).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const role = page.locator(`tr[data-event-id="${gala}"] .sheet-role`).first();
  await role.getByRole("combobox", { name: "Person", exact: true }).click();
  const picker = page.locator(".person-picker-popover");
  const bubble = (name: string) => picker.getByRole("option", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}`) });
  await expect(picker.getByRole("group", { name: "Part of the Day" }).getByRole("option")).toHaveText([`${kitchenStaff.name}from 4PM`]);
  await expect(bubble(kitchenStaff.name)).toHaveClass(/is-part/);
  await expect(bubble("Dana Brooks")).toHaveClass(/is-off/);
  await expect(bubble("Dana Brooks")).toHaveAttribute("title", "Wedding");
  // The seeded Admin is renamed "Test Admin" (tests/e2e/database.ts).
  await expect(bubble("Test Admin")).toHaveClass(/is-available/);

  // Assigning someone unavailable is allowed with no dialog; the role shows the badge.
  await bubble("Dana Brooks").click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(role.locator(".unavailable-badge")).toHaveText("unavailable");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.locator(`tr[data-event-id="${gala}"] .sheet-view-role .unavailable-badge`)).toBeVisible();

  // The view at 1280×800 with the editor open (agents workflow §4.3).
  await page.getByRole("radio", { name: "Availability" }).click();
  await expect(view).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".schedule-availability .sheet-toolbar"));
});
