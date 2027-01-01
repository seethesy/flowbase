import type { Locator } from "@playwright/test";
import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { cancelEvent, editEvent, eventBasics, eventHeader, saveEvent } from "../event-page";
import { select, startEditing } from "../live-edit";
import { choose } from "../dropdown";
import { pickPerson } from "../person-picker";
import { setTime } from "../time-input";
import { builtin, putLayout, row, rowsDoc } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";

// The event page's Staffing card, on the real Worker and database: one row per
// role (Position, Person, Shift, Note) changed where it is without the page's
// Edit, one list per shift day, the days moving with the event's date, Staffing
// Notes, the add row, Undo, the round trip with Staffing › Schedule, the
// already-booked warning on both, and the same rows as plain text without
// events.write.

const staffUser = seedUsers.find((user) => user.role === "staff")!;
const dinner = "c6680000-0000-4000-8000-0000000000d1";
const today = utcToBusinessTime(new Date()).date;
const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today, days), time);
const NOTES = "Linens come from the barn. Cake arrives at 4 PM from the bakery and we plate it; keep the back door clear for the florist.";

const card = (page: Page) => page.locator('[data-block-id="staff"]').first();
const roleRow = (page: Page, position: string) =>
  card(page).locator("li.event-staffing-row").filter({ has: page.locator(`[data-value="${position}"]`) });
const person = (scope: Locator) => scope.getByRole("combobox", { name: "Person", exact: true });
const day = (page: Page, days: number) =>
  card(page).locator(".event-staffing-day").filter({ has: page.getByRole("heading", { name: formatBusinessWeekdayDate(addLocalDays(today, days)), exact: true }) });
// Waits for one saved role change.
const roleSaved = (page: Page, method = "PATCH") =>
  page.waitForResponse((response) => /\/staffing\/roles(\/[^/]+)?$/.test(response.url()) && response.request().method() === method);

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

test("position, person, shift and note each save on their own, without Edit, and show on the Schedule", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await expect(staffing.getByRole("heading", { name: "Staffing", exact: true })).toBeVisible();
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("1 of 3 Filled");
  await expect(staffing.getByText("Every change saves on its own and shows on Staffing › Schedule.")).toBeVisible();
  // The setup day and the event day, each under its date with its own rows.
  await expect(staffing.locator(".event-staffing-day")).toHaveCount(2);
  await expect(day(page, 19).locator("li.event-staffing-row")).toHaveCount(1);
  await expect(day(page, 20).locator("li.event-staffing-row")).toHaveCount(2);
  await expect(person(roleRow(page, "Server"))).toHaveText(staffUser.name);
  // An open role says Assign.
  await expect(person(roleRow(page, "Bartender"))).toHaveText("Assign");

  let saved = roleSaved(page);
  await pickPerson(person(roleRow(page, "Bartender")), "Ian from the farm");
  expect((await saved).status()).toBe(200);
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("2 of 3 Filled");

  saved = roleSaved(page);
  await roleRow(page, "Bartender").getByRole("button", { name: "Shift 5PM–11PM", exact: true }).click();
  const shift = page.getByRole("dialog", { name: "Shift", exact: true });
  await setTime(shift, "Shift Start", "18:00");
  await setTime(shift, "Shift End", "22:30");
  await shift.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(roleRow(page, "Bartender").getByRole("button", { name: "Shift 6PM–10:30PM", exact: true })).toBeVisible();

  saved = roleSaved(page);
  await roleRow(page, "Bartender").getByRole("button", { name: "Note", exact: true }).click();
  const note = page.getByRole("dialog", { name: "Note", exact: true });
  await note.getByRole("textbox", { name: "Note", exact: true }).fill("Bring the ice");
  await note.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(roleRow(page, "Bartender").locator(".event-staffing-note-text")).toHaveText("Bring the ice");

  saved = roleSaved(page);
  await choose(roleRow(page, "Bartender").getByRole("combobox", { name: "Position", exact: true }), { label: "Driver" });
  expect((await saved).status()).toBe(200);
  // None of it needed the page's Edit.
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  await page.goto(`/#/staffing/schedule?event=${dinner}`);
  const sheetRole = page.locator(`tr[data-event-id="${dinner}"] .sheet-view-role`).filter({ hasText: "Driver" });
  await expect(sheetRole).toContainText("Ian from the farm");
  await expect(sheetRole).toContainText("6PM–10:30PM");
  await expect(sheetRole).toContainText("Bring the ice");

  // The reverse: the Schedule's Edit names someone for the setup day.
  await page.getByRole("button", { name: "Edit the Schedule" }).click();
  const sous = page.locator(`tr[data-event-id="${dinner}"] li.sheet-role`).filter({ has: page.locator('[data-value="Sous Chef"]') });
  const sheetSaved = page.waitForResponse((response) => response.url().includes("/api/schedule/sheet/roles/") && response.request().method() === "PATCH");
  await pickPerson(sous.getByRole("combobox", { name: "Person", exact: true }), "Avery from the barn");
  expect((await sheetSaved).status()).toBe(200);
  await page.goto(`/#/events/${dinner}`);
  await expect(person(roleRow(page, "Sous Chef"))).toHaveText("Avery from the barn");
  await expect(card(page).getByTestId("staffing-filled")).toHaveText("3 of 3 Filled");
});

test("Staffing Notes save on their own and are there after a reload", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const notes = card(page).getByRole("textbox", { name: "Staffing Notes", exact: true });
  await expect(notes).toHaveValue(NOTES);
  const saved = page.waitForResponse((response) => response.url().endsWith("/staffing/notes"));
  await notes.fill(`${NOTES}\nCall the florist.`);
  await page.keyboard.press("Tab");
  expect((await saved).status()).toBe(200);
  await page.reload();
  await expect(notes).toHaveValue(`${NOTES}\nCall the florist.`);
  expect((await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, dinner))))[0].staffingNotes).toBe(`${NOTES}\nCall the florist.`);
  // The page's Edit carries on from the version the notes left, and saves.
  await editEvent(page);
  await eventHeader(page).getByRole("textbox", { name: "Event Name", exact: true }).fill("Harvest supper");
  await eventHeader(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Harvest supper" })).toBeVisible();
  await page.goto(`/#/staffing/schedule?event=${dinner}`);
  await expect(page.locator(`tr[data-event-id="${dinner}"] .sheet-notes`)).toContainText("Call the florist.");
});

test("a new event date moves the staffing days with it, shown without a reload", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  await expect(day(page, 19).locator("li.event-staffing-row")).toHaveCount(1);
  await expect(day(page, 20).locator("li.event-staffing-row")).toHaveCount(2);

  await editEvent(page);
  await eventBasics(page).getByLabel("Date", { exact: true }).fill(addLocalDays(today, 23));
  await saveEvent(page);

  // The setup day is still the day before, and each role kept its person and shift.
  await expect(day(page, 22).locator("li.event-staffing-row")).toHaveCount(1);
  await expect(day(page, 23).locator("li.event-staffing-row")).toHaveCount(2);
  await expect(card(page).locator(".event-staffing-day")).toHaveCount(2);
  await expect(person(roleRow(page, "Server"))).toHaveText(staffUser.name);
  await expect(roleRow(page, "Server").getByRole("button", { name: "Shift 4PM–11PM", exact: true })).toBeVisible();
});

test("the trash can removes a role at once and Undo puts it back", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  await expect(roleRow(page, "Server")).toHaveCount(1);
  const removed = page.waitForResponse((response) => /\/staffing\/roles\/[^/]+\/archive$/.test(response.url()));
  await roleRow(page, "Server").getByRole("button", { name: "Remove Server", exact: true }).click();
  await expect(roleRow(page, "Server")).toHaveCount(0);
  expect((await removed).status()).toBe(200);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(person(roleRow(page, "Server"))).toHaveText(staffUser.name);
  await page.reload();
  await expect(person(roleRow(page, "Server"))).toHaveText(staffUser.name);
});

test("Add Day adds a day with rows of its own, and Remove Day asks first", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await staffing.getByRole("button", { name: "Add Day", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Add Day" });
  await choose(drawer.getByRole("combobox", { name: "Day", exact: true }), { label: "Pull/Load Day" });
  await drawer.getByLabel("Date", { exact: true }).fill(addLocalDays(today, 18));
  await setTime(drawer, "Start Time", "09:00");
  await setTime(drawer, "End Time", "12:00");
  await drawer.getByRole("button", { name: "Save Day", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(staffing.locator(".event-staffing-day")).toHaveCount(3);

  const added = day(page, 18);
  await expect(added.locator("li.event-staffing-row")).toHaveCount(0);
  const add = staffing.getByRole("form", { name: `Add a Role on ${formatBusinessWeekdayDate(addLocalDays(today, 18))}`, exact: true });
  await choose(add.getByRole("combobox", { name: "Role", exact: true }), { label: "Bartender" });
  const saved = roleSaved(page, "POST");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  expect((await saved).status()).toBe(201);
  await expect(added.locator("li.event-staffing-row")).toHaveCount(1);
  // It works the day's hours until it has a shift of its own.
  await expect(added.getByRole("button", { name: "Shift 9AM–12PM", exact: true })).toBeVisible();
  await expect(day(page, 20).locator("li.event-staffing-row")).toHaveCount(2);

  await added.getByRole("button", { name: "Remove Day", exact: true }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText(`Remove ${formatBusinessWeekdayDate(addLocalDays(today, 18))} and its roles?`);
  await answerDialog(page, "Cancel");
  await expect(added).toHaveCount(1);
  await added.getByRole("button", { name: "Remove Day", exact: true }).click();
  await answerDialog(page, "Remove Day");
  await expect(staffing.locator(".event-staffing-day")).toHaveCount(2);
  await page.reload();
  await expect(card(page).locator(".event-staffing-day")).toHaveCount(2);
});

test("someone already booked at that time gets the same warning on the card and the Schedule", async ({ page }) => {
  await seedDinner();
  // The staff member also works a wedding that evening.
  await browserDb(async (db) => {
    const wedding = "c6680000-0000-4000-8000-0000000000d2";
    await db.insert(s.events).values({ id: wedding, title: "Barn wedding", startsAt: on(19, "11:00"), status: "preparation" });
    const [shift] = await db.insert(s.eventShifts).values({ eventId: wedding, kind: "event_day", startsAt: on(19, "09:00"), endsAt: on(19, "17:00") }).returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: staffUser.id, timeText: "9AM–5PM" });
  });
  await page.goto(`/#/events/${dinner}`);
  await expect(roleRow(page, "Sous Chef")).toHaveCount(1);
  await expect(card(page).locator(".booked-badge")).toHaveCount(0);
  const saved = roleSaved(page);
  await pickPerson(person(roleRow(page, "Sous Chef")), staffUser.name);
  expect((await saved).status()).toBe(200);
  await expect(roleRow(page, "Sous Chef").locator(".booked-badge")).toHaveText("already booked: Barn wedding");
  // The evening role the same person has on another day has no warning.
  await expect(roleRow(page, "Server").locator(".booked-badge")).toHaveCount(0);
  await page.goto(`/#/staffing/schedule?event=${dinner}`);
  await expect(page.locator(`tr[data-event-id="${dinner}"] .sheet-view-role`).filter({ hasText: "Sous Chef" }).locator(".booked-badge"))
    .toHaveText("already booked: Barn wedding");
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

databaseTest("someone without events.write reads the rows as text, with nothing to change", async ({ page }) => {
  await seedDinner();
  await mockBrowserAuth(page, { userId: staffUser.id });
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("1 of 3 Filled");
  await expect(staffing.getByRole("region", { name: "Staffing Notes" })).toContainText(NOTES);
  const rows = staffing.locator("li.event-staffing-role");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: "Server" })).toContainText("4PM–11PM");
  await expect(rows.filter({ hasText: "Bartender" })).toContainText("No one yet");
  // No inputs, trash cans, Assign, Add, Add Day or Edit Day.
  await expect(staffing.locator("input, textarea, [role='combobox'], [role='textbox'], form")).toHaveCount(0);
  for (const gone of [/^Remove /, "Add", "Add Day", "Edit Day", /^Shift /])
    await expect(staffing.getByRole("button", { name: gone, exact: typeof gone === "string" })).toHaveCount(0);
  await expect(staffing.getByText("Assign", { exact: true })).toHaveCount(0);
  // The Schedule list is Admin and Sales Manager only.
  await expect(staffing.getByRole("link", { name: "Open in Schedule ↗" })).toHaveCount(0);
});

test("on a phone each row wraps inside the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await expect(roleRow(page, "Server")).toBeVisible();
  // Every box of every row, the add rows and the days' buttons end inside the card.
  await expect.poll(() => staffing.evaluate((element) => {
    const edge = element.getBoundingClientRect();
    return [...element.querySelectorAll("li.event-staffing-row > *, .event-staffing-add > *, .event-staffing-day-head > *")]
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.width > 0 && (box.left < edge.left - 1 || box.right > edge.right + 1)).length;
  })).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // The row takes more than one line: its person sits under its position.
  const row = roleRow(page, "Server");
  const [position, name] = await Promise.all([
    row.getByRole("combobox", { name: "Position", exact: true }).boundingBox(),
    person(row).boundingBox(),
  ]);
  expect(name!.y).toBeGreaterThan(position!.y + position!.height - 1);
});

// The 1280×800 check with the page editor open: the card in its column and
// across the page.
test("the card doesn't crowd in its column or across the page, with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  await expect(roleRow(page, "Server")).toBeVisible();
  await expectNoCrowding(staffing);
  await startEditing(page);
  await select(page, staffing, "Staffing");
  await expectNoCrowding(staffing);

  await page.goto(`/#/events/${dinner}`);
  const saved = await putLayout(page, "events.detail", rowsDoc([row([10000], 4000)], [builtin("staff", 0, 0)]));
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.reload();
  const wide = card(page);
  await expect(roleRow(page, "Server")).toBeVisible();
  // With room, a row is one line: position, person, shift, then note.
  const row1 = roleRow(page, "Server");
  const [position, note] = await Promise.all([
    row1.getByRole("combobox", { name: "Position", exact: true }).boundingBox(),
    row1.getByRole("button", { name: "Note", exact: true }).boundingBox(),
  ]);
  expect(note!.x).toBeGreaterThan(position!.x + position!.width);
  expect(Math.abs(note!.y + note!.height / 2 - (position!.y + position!.height / 2))).toBeLessThanOrEqual(4);
  await expectNoCrowding(wide);
  await startEditing(page);
  await select(page, wide, "Staffing");
  await expectNoCrowding(wide);
});

// The add row adds a role with a person and notes at once, and the status
// dropdown changes the status; both persist, and the page's own Edit opens and
// closes without touching either.
test("the Staffing add row and the status dropdown work without Edit", async ({ page }) => {
  await seedDinner();
  await page.goto(`/#/events/${dinner}`);
  const staffing = card(page);
  const add = staffing.getByRole("form", { name: `Add a Role on ${formatBusinessWeekdayDate(addLocalDays(today, 20))}`, exact: true });
  await choose(add.getByRole("combobox", { name: "Role", exact: true }), { label: "Bartender" });
  await pickPerson(add.getByRole("combobox", { name: "Person (optional)" }), staffUser.name);
  await expect(add.getByRole("combobox", { name: "Person (optional)" })).toHaveText(staffUser.name);
  await add.getByRole("textbox", { name: "Role Notes" }).fill("Bring the ice");
  const added = page.waitForResponse((response) => response.url().endsWith(`/api/events/${dinner}/staffing/roles`) && response.request().method() === "POST");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  expect((await added).status()).toBe(201);
  await expect(staffing.getByTestId("staffing-filled")).toHaveText("2 of 4 Filled");
  await expect(add.getByRole("textbox", { name: "Role Notes" })).toHaveValue("");
  await expect(add.getByRole("combobox", { name: "Person (optional)" })).toHaveText("Person (optional)");
  await editEvent(page);
  await cancelEvent(page);
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Event Status" });
  await choose(status, "finished");
  await expect(status).toHaveAttribute("data-value", "finished");
  // Neither needed the page's Edit.
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await page.reload();
  await expect(day(page, 20).locator("li.event-staffing-row").nth(2).locator(".event-staffing-note-text")).toHaveText("Bring the ice");
  await expect(card(page).getByTestId("staffing-filled")).toHaveText("2 of 4 Filled");
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Event Status" })).toHaveAttribute("data-value", "finished");
  const slots = await browserDb((db) => db.select().from(s.eventStaffSlots));
  // The add row's Notes box is the role's note.
  expect(slots.filter((slot) => slot.position === "Bartender").map((slot) => [slot.assigneeId, slot.note]))
    .toContainEqual([staffUser.id, "Bring the ice"]);
});
