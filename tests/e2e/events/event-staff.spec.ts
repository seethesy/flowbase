import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { expectNoCrowding } from "../no-crowding";
import { cancelEvent, editEvent, eventHeader } from "../event-page";
import { select, startEditing } from "../live-edit";
import { choose } from "../dropdown";
import { pickPerson } from "../person-picker";
import { builtin, putLayout, row, rowsDoc } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";

// The event page's Staffing card in the Schedule's look, on the real
// Worker and database: Staff (role, person bubble or "No one yet", time) and
// Notes, one Staff block per shift day, the page's Edit with the
// Schedule's role rows, the add row without Edit, the round trip with Staffing › Schedule, Open in
// Schedule, and no Edit without events.write.

const staffUser = seedUsers.find((user) => user.role === "staff")!;
const dinner = "c6680000-0000-4000-8000-0000000000d1";
const today = utcToBusinessTime(new Date()).date;
const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today, days), time);
const NOTES = "Linens come from the barn. Cake arrives at 4 PM from the bakery and we plate it; keep the back door clear for the florist.";

const card = (page: Page) => page.locator('[data-block-id="staff"]').first();
const roleRow = (page: Page, position: string) =>
  card(page).locator("li[data-role-id]").filter({ has: page.locator(`[data-value="${position}"]`) });

// A booked dinner 20 days out: a setup day with an open Sous Chef, and the
// event day with a Server (the staff member, already told) and an open
// Bartender. `fillers` books earlier events so the Schedule list must scroll.
async function seedDinner({ fillers = 0 } = {}) {
  await browserDb(async (db) => {
    await db.insert(s.events).values([
      { id: dinner, title: "Harvest dinner", startsAt: on(20, "17:00"), status: "preparation", staffingNotes: NOTES },
      ...Array.from({ length: fillers }, (_, i) => ({ title: `Filler party ${i + 1}`, startsAt: on(1 + (i % 15), "12:00"), status: "preparation" as const })),
    ]);
    const [setup, eventDay] = await db.insert(s.eventShifts).values([
      { eventId: dinner, kind: "setup", startsAt: on(19, "10:00"), endsAt: on(19, "14:00") },
      { eventId: dinner, kind: "event_day", startsAt: on(20, "16:00"), endsAt: on(20, "23:00") },
    ]).returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values([
      { shiftId: setup.id, position: "Sous Chef", department: "kitchen", timeText: "10AM–2PM" },
      { shiftId: eventDay.id, position: "Server", department: "service", assigneeId: staffUser.id, timeText: "4PM–11PM",
        notifiedAssigneeId: staffUser.id,
        notifiedDetail: { date: addLocalDays(today, 20), position: "Server", time: "4PM–11PM", eventTitle: "Harvest dinner" } },
      { shiftId: eventDay.id, position: "Bartender", department: "bar", timeText: "5PM–11PM", sortOrder: 1 },
    ]);
  });
}

test("the card shows Staff and Notes, one block per day, and nothing else", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await expect(staffing.getByRole("heading", { name: "Staffing", exact: true })).toBeVisible();
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("1 of 3 filled");
  // The setup day and the event day, each under its date.
  const days = staffing.locator(".event-staffing-day");
  await expect(days).toHaveCount(2);
  await expect(days.nth(0).locator("h4")).toHaveText(formatBusinessWeekdayDate(addLocalDays(today, 19)));
  await expect(days.nth(1).locator("h4")).toHaveText(formatBusinessWeekdayDate(addLocalDays(today, 20)));
  await expect(days.nth(0)).toContainText("Sous Chef");
  await expect(days.nth(0)).toContainText("10AM–2PM");
  // The person is a bubble to their page; an open role says No one yet.
  await expect(days.nth(1).locator(`a[href$="/staff/${staffUser.id}"]`)).toHaveText(staffUser.name);
  await expect(staffing.locator(".sheet-no-one")).toHaveCount(2);
  await expect(staffing.locator(".sheet-no-one").first()).toHaveText("No one yet");
  await expect(staffing.getByRole("region", { name: "Notes" })).toContainText(NOTES);
  // No phases, leads, breakdown or double-booking warning.
  for (const gone of ["Phases", "Production Lead", "Assistants", "Double-booked", "open)", "filled)"])
    await expect(staffing).not.toContainText(gone);
  await expect(staffing.getByLabel("Staffing breakdown")).toHaveCount(0);
});

test("a person changed in the card shows on the Schedule, and the reverse", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  // The page's one Edit shows the card's role rows.
  await editEvent(page);
  await expect(staffing.getByText("Every change saves on its own.")).toBeVisible();
  const saved = page.waitForResponse((response) => /\/staffing\/roles\/[^/]+$/.test(response.url()) && response.request().method() === "PATCH");
  await pickPerson(roleRow(page, "Bartender").getByRole("combobox", { name: "Person", exact: true }), staffUser.name);
  expect((await saved).status()).toBe(200);
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("2 of 3 filled");
  // Notes grow and save on their own too.
  const notesSaved = page.waitForResponse((response) => response.url().endsWith("/staffing/notes"));
  await staffing.getByRole("textbox", { name: "Notes", exact: true }).fill(`${NOTES}\nCall the florist.`);
  await page.keyboard.press("Tab");
  expect((await notesSaved).status()).toBe(200);
  // Nothing else changed, so Cancel leaves Edit without asking.
  await cancelEvent(page);
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  await page.goto("/#/staffing/schedule?event=" + dinner);
  const sheetRow = page.locator(`tr[data-event-id="${dinner}"]`);
  await expect(sheetRow.locator(".sheet-view-role").filter({ hasText: "Bartender" })).toContainText(staffUser.name);
  await expect(sheetRow.locator(".sheet-notes")).toContainText("Call the florist.");

  // The reverse: the Schedule's Edit names someone for the setup day.
  await page.getByRole("button", { name: "Edit the schedule" }).click();
  const sous = page.locator(`tr[data-event-id="${dinner}"] li.sheet-role`).filter({ has: page.locator('[data-value="Sous Chef"]') });
  const sheetSaved = page.waitForResponse((response) => response.url().includes("/api/schedule/sheet/roles/") && response.request().method() === "PATCH");
  await pickPerson(sous.getByRole("combobox", { name: "Person", exact: true }), "Ian from the farm");
  expect((await sheetSaved).status()).toBe(200);
  await page.goto(`/#/events/${dinner}`);
  await expect(card(page).locator(".event-staffing-day").nth(0)).toContainText("Ian from the farm");
  await expect(card(page).getByTestId("staffing-filled")).toHaveText("3 of 3 filled");
});

test("Open in Schedule opens the Schedule list with the event's row in view", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedDinner({ fillers: 30 });
  await page.goto(`/#/events/${dinner}`);
  await card(page).getByRole("link", { name: "Open in Schedule ↗" }).click();
  await expect(page).toHaveURL(new RegExp(`#/staffing/schedule\\?event=${dinner}$`));
  const sheetRow = page.locator(`tr[data-event-id="${dinner}"]`);
  await expect(sheetRow).toHaveClass(/is-focused/);
  await expect(sheetRow).toBeInViewport();
});

databaseTest("someone without events.write sees the card with no Edit and no add row", async ({ page }) => {
  await seedDinner();
  await mockBrowserAuth(page, { userId: staffUser.id });
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("1 of 3 filled");
  await expect(staffing.getByRole("region", { name: "Notes" })).toContainText(NOTES);
  await expect(staffing.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(staffing.getByRole("form", { name: "Add a role" })).toHaveCount(0);
  // The Schedule list is Admin and Sales Manager only.
  await expect(staffing.getByRole("link", { name: "Open in Schedule ↗" })).toHaveCount(0);
});

// The 1280×800 check with the page editor open: the card in the 320px
// rail (its default place) and in the wide column, in View and in its Edit.
test("the card doesn't crowd or truncate in the rail or the wide column", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await expect(staffing.getByTestId("staffing-filled")).toBeVisible();
  // The rail: Staff above Notes, each person above "role · time".
  const [staffBox, notesBox] = await Promise.all([
    staffing.getByRole("region", { name: "Staff" }).boundingBox(),
    staffing.getByRole("region", { name: "Notes" }).boundingBox(),
  ]);
  expect(notesBox!.y).toBeGreaterThan(staffBox!.y + staffBox!.height - 2);
  const truncated = await staffing.locator(".event-staffing-role > *, .event-staffing-notes-text").evaluateAll((elements) =>
    elements.filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.textContent));
  expect(truncated).toEqual([]);
  await expectNoCrowding(staffing);
  await editEvent(page);
  await expect(staffing.getByRole("textbox", { name: "Notes", exact: true })).toBeVisible();
  await expectNoCrowding(staffing);
  await cancelEvent(page);
  await startEditing(page);
  await select(page, staffing, "Staffing");
  await expectNoCrowding(staffing);

  // The wide column: Staff and Notes side by side.
  await page.goto(`/#/events/${dinner}`);
  const saved = await putLayout(page, "events.detail", rowsDoc([row([10000], 4000)], [builtin("staff", 0, 0)]));
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.reload();
  const wide = card(page);
  await expect(wide.getByTestId("staffing-filled")).toBeVisible();
  const [wideStaff, wideNotes] = await Promise.all([
    wide.getByRole("region", { name: "Staff" }).boundingBox(),
    wide.getByRole("region", { name: "Notes" }).boundingBox(),
  ]);
  expect(wideNotes!.x).toBeGreaterThan(wideStaff!.x + wideStaff!.width - 2);
  await expectNoCrowding(wide);
  await editEvent(page);
  await expect(wide.getByRole("textbox", { name: "Notes", exact: true })).toBeVisible();
  await expectNoCrowding(wide);
  await cancelEvent(page);
  await startEditing(page);
  await select(page, wide, "Staffing");
  await expectNoCrowding(wide);
  expect((await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, dinner))))[0].staffingNotes).toBe(NOTES);
});

// Without pressing Edit, the add row adds a role with a person
// and notes at once, and the status dropdown changes the status; both persist.
test("the Staffing add row and the status dropdown work without Edit", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  const add = staffing.getByRole("form", { name: "Add a role" });
  await choose(add.getByRole("combobox", { name: "Role", exact: true }), { label: "Bartender" });
  await pickPerson(add.getByRole("combobox", { name: "Person (optional)" }), staffUser.name);
  await expect(add.getByRole("combobox", { name: "Person (optional)" })).toHaveText(staffUser.name);
  await add.getByRole("textbox", { name: "Role notes" }).fill("Bring the ice");
  const added = page.waitForResponse((response) => response.url().endsWith(`/api/events/${dinner}/staffing/roles`) && response.request().method() === "POST");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  expect((await added).status()).toBe(201);
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("2 of 4 filled");
  await expect(add.getByRole("textbox", { name: "Role notes" })).toHaveValue("");
  await expect(add.getByRole("combobox", { name: "Person (optional)" })).toHaveText("Person (optional)");
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Event status" });
  await choose(status, "finished");
  await expect(status).toHaveAttribute("data-value", "finished");
  // Neither needed the page's Edit.
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await page.reload();
  await expect(card(page).locator(".event-staffing-day").nth(1)).toContainText("Bring the ice");
  await expect(card(page).getByTestId("staffing-filled")).toHaveText("2 of 4 filled");
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Event status" })).toHaveAttribute("data-value", "finished");
  const slots = await browserDb((db) => db.select().from(s.eventStaffSlots));
  // The add row's Notes box is the role's note.
  expect(slots.filter((slot) => slot.position === "Bartender").map((slot) => [slot.assigneeId, slot.note]))
    .toContainEqual([staffUser.id, "Bring the ice"]);
});
