import { and, eq, inArray } from "drizzle-orm";
import type { Locator } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb, insertNote } from "../database";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { phoneToggle, saveAndExit, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { pickPerson } from "../person-picker";
import { builtin, putLayout, row, rowsDoc } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { emptyLayout } from "../../../shared/layout";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staffing › My schedule and Schedule on the real Worker and database:
// My shifts and My availability side by side, who sees the Schedule tab,
// the staffing sheet and editing its selected rows, collapsed rows, the week Grid,
// availability (more in availability.spec.ts), wrapped cells, record bubbles,
// the person filter's shift table and live assignments
// with no Publish.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const kitchenStaff = seedUsers.find((user) => user.role === "kitchen_staff")!;
const salesManager = seedUsers.find((user) => user.role === "sales_manager")!;
const gala = "c4100000-0000-4000-8000-0000000000f1";
const brunch = "c4100000-0000-4000-8000-0000000000f2";
const lunch = "c4100000-0000-4000-8000-0000000000f3";
const today = utcToBusinessTime(new Date()).date;
const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today, days), time);

const sectionOf = (page: Page, title: string) =>
  page.locator("section", { has: page.getByRole("heading", { name: title, exact: true }) }).last();
const rowOf = (page: Page, id: string) => page.locator(`tr[data-event-id="${id}"]`);
// What the sheet's heading offers for the selected or edited rows.
const heading = (page: Page) => sectionOf(page, "Staffing Sheet").locator(".section-heading").first();
const button = (page: Page, name: string) => heading(page).getByRole("button", { name, exact: true });
// A click on a row's date cell, away from its links and buttons.
const select = (page: Page, id: string, shift = false) =>
  rowOf(page, id).locator(".sheet-date").click(shift ? { modifiers: ["Shift"] } : {});
async function edit(page: Page, ...ids: string[]) {
  for (const id of ids) await select(page, id);
  await button(page, "Edit").click();
  for (const id of ids) await expect(rowOf(page, id).getByLabel("Event Name")).toBeVisible();
}
async function save(page: Page) {
  await button(page, "Save Changes").click();
  await expect(page.locator(".staffing-sheet tr[data-editing]")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
}

// A Grid role dragged onto a cell: one DataTransfer carries it from dragstart
// to the drop.
async function dragRole(page: Page, role: Locator, cell: Locator) {
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await role.dispatchEvent("dragstart", { dataTransfer: transfer });
  await cell.dispatchEvent("dragover", { dataTransfer: transfer });
  await cell.dispatchEvent("drop", { dataTransfer: transfer });
}

async function seedShifts() {
  await browserDb(async (db) => {
    await db.insert(s.events).values([
      { id: gala, title: "Fall gala", startsAt: on(3, "17:00"), arrivesAt: on(3, "15:30"), status: "preparation" },
      { id: brunch, title: "Spring brunch", startsAt: on(10, "09:00"), status: "preparation" },
      { id: lunch, title: "Winter lunch", startsAt: on(4, "12:00"), status: "preparation" },
    ]);
    const [galaShift, brunchShift] = await db.insert(s.eventShifts).values([
      { eventId: gala, kind: "event_day", startsAt: on(3, "16:00"), endsAt: on(3, "23:00") },
      { eventId: brunch, kind: "event_day", startsAt: on(10, "08:30"), endsAt: on(10, "13:00") },
    ]).returning({ id: s.eventShifts.id });
    // Already told, so the notice sweep has nothing to send.
    const told = (days: number, eventTitle: string, time: string) => ({ notifiedAssigneeId: staffUser.id,
      notifiedDetail: { date: addLocalDays(today, days), position: "Server", time, eventTitle } });
    await db.insert(s.eventStaffSlots).values([
      { shiftId: galaShift.id, position: "Server", department: "service", assigneeId: staffUser.id, ...told(3, "Fall gala", "4PM–11PM") },
      { shiftId: galaShift.id, position: "Bartender", department: "bar", assigneeId: null, sortOrder: 1 },
      { shiftId: brunchShift.id, position: "Server", department: "service", assigneeId: staffUser.id, ...told(10, "Spring brunch", "8:30AM–1PM") },
    ]);
  });
}

test("a staff member opening Schedule lands on My schedule: its tab first, no Schedule tab, My shifts and My availability side by side; the API refuses the sheet", async ({ browser }) => {
  await seedShifts();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId: staffUser.id });
  const mineRequest = page.waitForRequest((request) => request.url().includes("/api/schedule/my-shifts"));
  await page.goto("/#/staffing/schedule");
  await expect(page).toHaveURL(/#\/staffing\/my-schedule$/);
  const authorization = (await mineRequest).headers().authorization ?? "";
  const tabs = page.getByRole("navigation", { name: "Staffing Pages" });
  await expect(tabs.getByRole("link").first()).toHaveText("My Schedule");
  await expect(tabs.getByRole("link", { name: "Schedule", exact: true })).toHaveCount(0);
  // Side by side at 1280 wide: one row, two equal columns.
  const mine = sectionOf(page, "My Shifts");
  const availability = sectionOf(page, "My Availability");
  await expect(availability.getByRole("table", { name: "Usual week" })).toBeVisible();
  await expect(async () => {
    const [left, right] = [(await mine.boundingBox())!, (await availability.boundingBox())!];
    expect(Math.abs(left.y - right.y)).toBeLessThan(2);
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
    expect(Math.abs(left.width - right.width)).toBeLessThan(4);
  }).toPass({ timeout: 5_000 });
  const galaRow = mine.getByRole("row", { name: /Fall gala/ });
  await expect(galaRow).toContainText("4:00 PM");
  await expect(galaRow).toContainText("11:00 PM");
  await expect(galaRow).toContainText("3:30 PM");
  await expect(mine.getByRole("row", { name: /Spring brunch/ })).toContainText("8:30 AM");
  await expect(page.getByRole("heading", { name: "Staffing Sheet" })).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "View" })).toHaveCount(0);
  const refused = await page.request.get("/api/schedule/sheet", { headers: { authorization } });
  expect(refused.status()).toBe(403);
  const write = await page.request.patch(`/api/schedule/sheet/events/${gala}`, { headers: { authorization }, data: { notes: "x" } });
  expect(write.status()).toBe(403);
  // Under 760px the two cards stack, My shifts first.
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(async () => {
    const [top, bottom] = [(await mine.boundingBox())!, (await availability.boundingBox())!];
    expect(bottom.y).toBeGreaterThan(top.y + 20);
    expect(Math.abs(bottom.x - top.x)).toBeLessThan(2);
  }).toPass({ timeout: 5_000 });
  await context.close();
});

test("the Admin sees My schedule then Schedule; Schedule holds the sheet only, and a layout saved with the personal cards and Notes loads and saves; notes stay under Staffing › Notes", async ({ page }) => {
  await seedShifts();
  await browserDb((db) => insertNote(db, { title: "Crew rules", text: "Black shoes", by: seedUsers[0].id, pinned: true }));
  // Saved before My schedule: the sheet, then My shifts and My availability side by side, then Notes.
  const line = (cols: number[]) => ({ height: 300, cols, merges: [], stacks: [] });
  await browserDb((db) => db.insert(s.uiLayout).values({ pageKey: "staffing.schedule", updatedBy: seedUsers[0].id, layout: {
    ...emptyLayout(),
    grid: { rows: [line([10000]), line([5000, 5000]), line([10000])] },
    blocks: [
      { kind: "builtin", id: "staffing", x: 0, y: 0, w: 1, h: 1 },
      { kind: "builtin", id: "my-shifts", x: 0, y: 1, w: 1, h: 1 },
      { kind: "builtin", id: "time-off", x: 1, y: 1, w: 1, h: 1 },
      { kind: "builtin", id: "pinned-note", x: 0, y: 2, w: 1, h: 1 },
    ],
  } }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  const tabs = page.getByRole("navigation", { name: "Staffing Pages" }).getByRole("link");
  await expect(tabs.nth(0)).toHaveText("My Schedule");
  await expect(tabs.nth(1)).toHaveText("Schedule");
  await expect(page.getByRole("heading", { name: "Staffing Sheet" })).toBeVisible();
  await expect(page.locator('[data-block-id="pinned-note"]')).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "My Shifts", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "My Availability", exact: true })).toHaveCount(0);
  // 1280×800 with the page editor open: the sheet card's heading isn't crowded;
  // the saved layout saves without the moved cards.
  await startEditing(page);
  await expectNoCrowding(sectionOf(page, "Staffing Sheet").locator(".section-heading").first());
  await (await phoneToggle(page, "Staffing")).click();
  await saveAndExit(page);
  const saved = async () => (await browserDb((db) => db.select().from(s.uiLayout).where(eq(s.uiLayout.pageKey, "staffing.schedule"))))[0];
  await expect.poll(async () => (await saved()).layout.blocks.map((block) => block.id).sort())
    .toEqual(["staffing"]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Staffing Sheet" })).toBeVisible();
  await page.goto("/#/staffing/notes");
  await expect(page.getByRole("link", { name: "Crew rules" })).toBeVisible();
  // My schedule: the Admin's own shifts and availability, with the editor open.
  await tabs.nth(0).click();
  await expect(page).toHaveURL(/#\/staffing\/my-schedule$/);
  await expect(page.getByRole("heading", { name: "My Shifts", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "My Availability", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Staffing Sheet" })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(sectionOf(page, "My Shifts").locator(".section-heading").first());
  await expectNoCrowding(page.locator(".availability-card .availability-actions"));
});

test("the Admin plans the crew on the staffing sheet: phases, a role with its default time, a person and notes persist", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  await expect(page.getByRole("heading", { name: "Staffing Sheet" })).toBeVisible();
  await edit(page, lunch, gala);
  const row = rowOf(page, lunch);
  await expect(row).toBeVisible();
  // Phases.
  await row.getByRole("button", { name: "Add Phase", exact: true }).click();
  await row.getByLabel("Phase", { exact: true }).last().fill("7AM–10AM Early load-in");
  await row.getByRole("button", { name: "Add Phase", exact: true }).click();
  await row.getByLabel("Phase", { exact: true }).last().fill("2PM–3PM Breakdown");
  await expect(row.getByLabel("Phase", { exact: true })).toHaveCount(2);
  // A role takes the phases' first and last times.
  await choose(row.getByLabel("Add Role", { exact: true }), "Server");
  await expect(row.getByLabel("Time", { exact: true })).toHaveValue("7AM–3PM");
  // The person picker keeps free text and links a picked person.
  await pickPerson(row.getByRole("combobox", { name: "Person", exact: true }), "Ian or John");
  await expect(row.getByRole("combobox", { name: "Person", exact: true })).toHaveText("Ian or John");
  await pickPerson(row.getByRole("combobox", { name: "Person", exact: true }), staffUser.name);
  await expect(row.getByRole("combobox", { name: "Person", exact: true })).toHaveText(staffUser.name);
  await expect(row).toContainText("1 of 1 roles filled");
  await row.getByLabel("Notes", { exact: true }).fill("Bring the long tables");
  // The same person on another day: no warning.
  const galaRow = rowOf(page, gala);
  await pickPerson(galaRow.getByRole("combobox", { name: "Person", exact: true }).nth(1), staffUser.name);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await save(page);
  await page.reload();
  await expect(rowOf(page, lunch)).toContainText("Bring the long tables");
  await expect(rowOf(page, lunch).locator("input, textarea")).toHaveCount(0);
  await edit(page, lunch);
  const again = rowOf(page, lunch);
  await expect(again.getByLabel("Phase", { exact: true })).toHaveCount(2);
  await expect(again.getByLabel("Time", { exact: true })).toHaveValue("7AM–3PM");
  await expect(again.getByRole("combobox", { name: "Person", exact: true })).toHaveText(staffUser.name);
  await expect(again.getByLabel("Notes", { exact: true })).toHaveValue("Bring the long tables");
  // 1280×800 with the editor open: the heading, the toolbar and a row aren't crowded.
  await startEditing(page);
  await expectNoCrowding(heading(page));
  await expectNoCrowding(page.locator(".sheet-toolbar").first());
  await expectNoCrowding(rowOf(page, lunch).locator(".sheet-role").first());
});

test("the Person filter shows one person's shifts as Date, Event, Role and time, Notes; an edited row shows in full; All staff shows every event", async ({ page }) => {
  await seedShifts();
  await browserDb((db) => db.update(s.events).set({ staffingNotes: "Load in by the side door" }).where(eq(s.events.id, gala)));
  await page.goto("/#/staffing/schedule");
  await expect(rowOf(page, lunch)).toBeVisible();
  await expect(page.getByTestId("sheet-count")).toHaveText("3 roles");
  await choose(page.getByLabel("Person Filter"), staffUser.id);
  // View: one row per event the person works, and nothing about anyone else.
  const shifts = page.getByRole("table", { name: "Person's Shifts" });
  await expect(shifts.getByRole("columnheader")).toHaveText(["Date", "Event", "Role and Time", "Notes"]);
  await expect(page.getByTestId("sheet-count")).toHaveText("2 shifts");
  await expect(shifts.locator("tbody tr")).toHaveCount(2);
  await expect(rowOf(page, lunch)).toHaveCount(0);
  await expect(rowOf(page, gala)).toContainText("Server");
  await expect(rowOf(page, gala)).not.toContainText("Bartender");
  await expect(rowOf(page, gala)).toContainText("Load in by the side door");
  await expect(rowOf(page, gala).locator('.record-bubble[data-record-kind="event"]')).toHaveAttribute("href", new RegExp(`/events/${gala}$`));
  await expect(page.locator('.sheet-toolbar .record-bubble[data-record-kind="person"]')).toHaveText(staffUser.name);
  // A row opened for editing shows in full, the person's roles highlighted.
  await edit(page, gala);
  await expect(rowOf(page, gala).locator(".sheet-role.is-highlighted")).toHaveCount(1);
  await expect(rowOf(page, gala).locator(".sheet-role")).toHaveCount(2);
  await button(page, "Cancel").click();
  await expect(shifts).toBeVisible();
  await choose(page.getByLabel("Person Filter"), "all");
  await expect(rowOf(page, lunch)).toBeVisible();
  await expect(page.getByRole("table", { name: "Staffing Sheet" })).toBeVisible();
});

test("a click selects a row and Shift a range; Delete asks once, then moves the events to Deleted records", async ({ page }) => {
  await seedShifts();
  await page.goto("/#/staffing/schedule");
  // Add Event starts a row that is saved like any other: a booked event.
  await button(page, "Add Event").click();
  const name = page.getByLabel("Event Name").and(page.locator(":focus"));
  await name.fill("Prep day");
  await save(page);
  await expect.poll(async () => browserDb(async (db) =>
    db.select({ status: s.events.status }).from(s.events).where(eq(s.events.title, "Prep day")))).toEqual([{ status: "preparation" }]);
  await expect(button(page, "Delete")).toHaveCount(0);
  await select(page, gala);
  await expect(heading(page)).toContainText("1 selected");
  await select(page, brunch, true);
  await expect(heading(page)).toContainText("3 selected");
  await expect(rowOf(page, lunch)).toHaveAttribute("aria-selected", "true");
  await button(page, "Delete").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Delete 3 rows?");
  await expect(dialog).toContainText("Fall gala");
  await expect(dialog).toContainText("Winter lunch");
  await expect(dialog).toContainText("Spring brunch");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(rowOf(page, gala)).toBeVisible();
  // Two of the three: the third is cleared with another click.
  await select(page, lunch);
  await expect(heading(page)).toContainText("2 selected");
  await button(page, "Delete").click();
  await expect(dialog).toContainText("Delete 2 rows?");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(rowOf(page, gala)).toHaveCount(0);
  await expect(rowOf(page, brunch)).toHaveCount(0);
  await expect(rowOf(page, lunch)).toBeVisible();
  // The rows leave the screen at once, before the server has moved them.
  await expect.poll(async () => (await browserDb(async (db) =>
    db.select().from(s.deletions).where(and(eq(s.deletions.entityType, "event"), inArray(s.deletions.entityId, [gala, lunch, brunch]))))).length).toBe(2);
});

test("two selected rows open for editing alone; Cancel puts everything back, and Save Changes saves both at once", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  await select(page, gala);
  await select(page, lunch);
  await expect(heading(page)).toContainText("2 selected");
  await expect(heading(page).getByRole("button")).toHaveText(["Edit", "Cancel", "Delete", "Collapse All"]);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  // Selected isn't told by color alone.
  await expect(rowOf(page, gala)).toContainText("Selected");
  await button(page, "Edit").click();
  await expect(heading(page)).toContainText("Editing 2 rows");
  await expect(page.locator(".staffing-sheet tr[data-editing]")).toHaveCount(2);
  await expect(rowOf(page, brunch).locator("input, textarea")).toHaveCount(0);
  const server = rowOf(page, gala).locator("li.sheet-role").filter({ has: page.locator('[data-value="Server"]') });
  await pickPerson(server.getByRole("combobox", { name: "Person", exact: true }), kitchenStaff.name);
  await rowOf(page, gala).getByRole("button", { name: "Add Phase", exact: true }).click();
  await rowOf(page, gala).getByLabel("Phase", { exact: true }).fill("4PM Setup");
  // Cancel asks once something was typed, and Keep Editing keeps it.
  await button(page, "Cancel").click();
  await answerDialog(page, "Keep Editing");
  await expect(server.getByRole("combobox", { name: "Person", exact: true })).toHaveText(kitchenStaff.name);
  await button(page, "Cancel").click();
  await answerDialog(page, "Discard");
  const saved = rowOf(page, gala).locator(".sheet-view-role", { hasText: "Server" });
  await expect(saved).toContainText(staffUser.name);
  await expect(rowOf(page, gala)).not.toContainText("4PM Setup");
  await page.reload();
  await expect(saved).toContainText(staffUser.name);
  await expect(rowOf(page, gala)).not.toContainText("4PM Setup");
  // Both rows with one press.
  await edit(page, gala, lunch);
  await pickPerson(server.getByRole("combobox", { name: "Person", exact: true }), kitchenStaff.name);
  await rowOf(page, lunch).getByLabel("Notes", { exact: true }).fill("Bring the long tables");
  await save(page);
  await page.reload();
  await expect(saved).toContainText(kitchenStaff.name);
  await expect(rowOf(page, lunch)).toContainText("Bring the long tables");
  // 1280×800 with the page editor open: the heading isn't crowded, with rows
  // selected and with rows open.
  await select(page, gala);
  await select(page, lunch);
  await startEditing(page);
  await expectNoCrowding(heading(page));
});

test("Space selects the row in focus and Escape clears it; a row's links and chevron don't select", async ({ page }) => {
  await seedShifts();
  await page.goto("/#/staffing/schedule");
  await rowOf(page, gala).focus();
  await page.keyboard.press("Space");
  await expect(rowOf(page, gala)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(rowOf(page, gala)).toHaveAttribute("aria-selected", "false");
  await expect(button(page, "Add Event")).toBeVisible();
  await rowOf(page, gala).getByRole("button", { name: "Collapse Fall gala", exact: true }).click();
  await expect(rowOf(page, gala)).toHaveAttribute("data-collapsed", "");
  await expect(rowOf(page, gala)).toHaveAttribute("aria-selected", "false");
  await expect(heading(page)).not.toContainText("selected");
  await rowOf(page, gala).getByRole("link", { name: "Fall gala" }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${gala}`));
});

test("a row that can't be saved stays open with its message while the other is saved", async ({ page }) => {
  await seedShifts();
  await page.goto("/#/staffing/schedule");
  await edit(page, gala, lunch);
  await rowOf(page, gala).getByLabel("Event Name").fill("");
  await rowOf(page, gala).getByLabel("Notes", { exact: true }).fill("Coats go in the back room");
  await rowOf(page, lunch).getByLabel("Notes", { exact: true }).fill("Bring the long tables");
  await button(page, "Save Changes").click();
  await expect(rowOf(page, gala).getByRole("alert")).toHaveText("Name the event.");
  await expect(rowOf(page, gala).getByLabel("Event Name")).toBeFocused();
  await expect(rowOf(page, gala).getByLabel("Notes", { exact: true })).toHaveValue("Coats go in the back room");
  await expect(rowOf(page, lunch).locator("input, textarea")).toHaveCount(0);
  await expect(rowOf(page, lunch)).toContainText("Bring the long tables");
  await expect(page.locator(".sheet-toolbar").getByRole("status")).toHaveText("Saved: Winter lunch. Not saved: Fall gala.");
  // Someone else changes the open row: the save says so and overwrites nothing.
  await rowOf(page, gala).getByLabel("Event Name").fill("Fall gala");
  await browserDb((db) => db.update(s.events).set({ staffingNotes: "Use the north door" }).where(eq(s.events.id, gala)));
  await button(page, "Save Changes").click();
  await expect(rowOf(page, gala).getByRole("alert")).toContainText("Someone else changed this event");
  await expect(rowOf(page, gala).locator(".sheet-row-error")).toContainText("Use the north door");
  await expect(rowOf(page, gala).getByLabel("Notes", { exact: true })).toHaveValue("Coats go in the back room");
  await save(page);
  await expect(rowOf(page, gala)).toContainText("Coats go in the back room");
});


// The Internal check on a sheet row sets the event's type: checked, Internal
// (an internal event); cleared, no type, after asking to make it a client event.
test("Add event, then Internal checked, makes an event of type Internal; clearing it asks and clears the type", async ({ page }) => {
  await seedShifts();
  await page.goto("/#/staffing/schedule");
  await button(page, "Add Event").click();
  const name = page.getByLabel("Event Name").and(page.locator(":focus"));
  await name.fill("Pickup run");
  await page.locator(".staffing-sheet tr[data-editing]").getByRole("checkbox", { name: "Internal" }).check();
  await save(page);
  const added = async () => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.title, "Pickup run"))))[0];
  await expect.poll(async () => (await added())?.status).toBe("preparation");
  expect(await added()).toMatchObject({ internal: true, eventType: "Internal", status: "preparation" });
  const { id } = await added();
  await edit(page, id);
  const internal = rowOf(page, id).getByRole("checkbox", { name: "Internal" });
  await internal.click();
  await answerDialog(page, "Make It a Client Event");
  await expect(internal).not.toBeChecked();
  await save(page);
  await expect.poll(async () => (await added()).internal).toBe(false);
  expect((await added()).eventType).toBe("");
});

test("the Grid shows the week; a role is assigned by drag or by picking, and unassigned again", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  await page.getByRole("radio", { name: "Grid" }).click();
  await expect(page.getByRole("heading", { name: "Week", exact: true })).toBeVisible();
  // Fall gala is three days out: this week or next.
  const open = page.locator('.grid-role.is-open', { hasText: "Fall gala" });
  await expect(page.getByTestId("grid-week")).toBeVisible();
  if (!(await open.count())) await page.getByRole("button", { name: "Next Week" }).click();
  await expect(open).toBeVisible();
  const day = addLocalDays(today, 3);
  const cell = page.locator(`tr[data-person="${kitchenStaff.id}"] td[data-day="${day}"]`);
  await dragRole(page, open, cell);
  await expect(cell.locator(".grid-role", { hasText: "Bartender" })).toBeVisible();
  // The sheet shows the same person, as a bubble in View.
  await page.getByRole("radio", { name: "List" }).click();
  await expect(rowOf(page, gala).locator(".sheet-view-role", { hasText: "Bartender" }).locator('.record-bubble[data-record-kind="person"]'))
    .toHaveText(kitchenStaff.name);
  await page.getByRole("radio", { name: "Grid" }).click();
  if (!(await cell.count()) || !(await cell.isVisible())) await page.getByRole("button", { name: "Next Week" }).click();
  // Unassign by dragging back to Open shifts.
  await dragRole(page, cell.locator(".grid-role", { hasText: "Bartender" }), page.locator(`tr[data-person="open"] td[data-day="${day}"]`));
  await expect(open).toBeVisible();
  // The event name is a link to the event; the role line opens the picker
  await expect(open.locator('.record-bubble[data-record-kind="event"]')).toHaveAttribute("href", new RegExp(`/events/${gala}$`));
  await expect(page.locator(`tr[data-person="${kitchenStaff.id}"] th .record-bubble[data-record-kind="person"]`)).toHaveText(kitchenStaff.name);
  // Click and pick, from the keyboard.
  await open.locator(".grid-role-line").focus();
  await page.keyboard.press("Enter");
  await choose(page.getByRole("group", { name: "Assign Role" }).getByLabel("Person", { exact: true }), staffUser.id);
  await expect(page.locator(`tr[data-person="${staffUser.id}"] td[data-day="${day}"] .grid-role`, { hasText: "Bartender" })).toBeVisible();
  // The position filter narrows the grid; the count follows it.
  await choose(page.getByLabel("Role Filter"), "Bartender");
  await expect(page.locator(`tr[data-person="${staffUser.id}"] .grid-person-count`)).toHaveText("1 role");
  await expect(page.locator(".grid-role", { hasText: "Server" })).toHaveCount(0);
  await page.getByRole("button", { name: "This Week" }).click();
  await startEditing(page);
  await expectNoCrowding(page.locator(".schedule-grid .sheet-toolbar"));
});

test("a staff member marks a day unavailable and the Grid greys it; an assignment is live at once, with no Publish", async ({ page, browser }) => {
  await seedShifts();
  const day = addLocalDays(today, 3);
  const context = await browser.newContext();
  const staff = await context.newPage();
  await mockBrowserAuth(staff, { userId: kitchenStaff.id });
  await staff.goto("/#/staffing/schedule");
  const availability = sectionOf(staff, "My Availability");
  await availability.getByRole("button", { name: "Add Unavailable", exact: true }).click();
  const dialog = staff.getByRole("dialog", { name: "Add Unavailable" });
  await dialog.getByLabel("Unavailable From", { exact: true }).fill(day);
  await dialog.getByLabel("Unavailable to", { exact: true }).fill(day);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(availability.getByRole("table", { name: "Unavailable" })).toContainText("All day");

  await page.goto("/#/staffing/schedule");
  await page.getByRole("radio", { name: "Grid" }).click();
  const cell = page.locator(`tr[data-person="${kitchenStaff.id}"] td[data-day="${day}"]`);
  await expect(page.getByTestId("grid-week")).toBeVisible();
  if (!(await cell.count())) await page.getByRole("button", { name: "Next Week" }).click();
  await expect(cell).toHaveClass(/is-off/);
  // Assigning someone who is off is allowed, with no warning.
  await dragRole(page, page.locator(".grid-role.is-open", { hasText: "Fall gala" }), cell);
  await expect(cell.locator(".grid-role", { hasText: "Bartender" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Publish/ })).toHaveCount(0);
  await expect(page.locator(".schedule-pending")).toHaveCount(0);

  // My shifts shows the role straight away.
  await staff.reload();
  await expect(sectionOf(staff, "My Shifts").getByRole("row", { name: /Fall gala/ })).toContainText("Bartender");
  // Nothing is told yet: the notice waits for 10 quiet minutes.
  const slot = await browserDb(async (db) => db.select({ told: s.eventStaffSlots.notifiedAssigneeId }).from(s.eventStaffSlots)
    .where(and(eq(s.eventStaffSlots.position, "Bartender"), eq(s.eventStaffSlots.assigneeId, kitchenStaff.id))));
  expect(slot).toEqual([{ told: null }]);
  await context.close();
});

test("the sheet opens with no inputs; an edited row's changes show once saved, leaving the List asks about unsaved ones, and bubbles open their record", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  const sheet = page.getByRole("table", { name: "Staffing Sheet" });
  await expect(sheet).toBeVisible();
  // Plain text, no inputs.
  await expect(sheet.locator("input, textarea, select, [role='combobox']")).toHaveCount(0);
  await expect(rowOf(page, gala).locator(".sheet-view-role", { hasText: "Bartender" })).toContainText("No one yet");
  await expect(rowOf(page, gala).locator(".sheet-view-role", { hasText: "Server" }).locator('.record-bubble[data-record-kind="person"]'))
    .toHaveText(staffUser.name);
  await expectNoCrowding(page.locator(".sheet-toolbar").first());
  await edit(page, gala);
  await expect(rowOf(page, gala).getByLabel("Event Name")).toHaveValue("Fall gala");
  // A saved change shows without a reload.
  await rowOf(page, gala).getByLabel("Notes", { exact: true }).fill("Coats go in the back room");
  await save(page);
  await expect(sheet.locator("input, textarea")).toHaveCount(0);
  await expect(rowOf(page, gala)).toContainText("Coats go in the back room");
  // Going to the Grid or another page with something typed asks first.
  await edit(page, gala);
  await rowOf(page, gala).getByLabel("Notes", { exact: true }).fill("Not this");
  await page.getByRole("radio", { name: "Grid" }).click();
  await answerDialog(page, "Keep Editing");
  await expect(rowOf(page, gala).getByLabel("Notes", { exact: true })).toHaveValue("Not this");
  await page.getByRole("navigation", { name: "Staffing Pages" }).getByRole("link", { name: "My Schedule" }).click();
  await answerDialog(page, "Keep Editing");
  await expect(rowOf(page, gala).getByLabel("Notes", { exact: true })).toHaveValue("Not this");
  await page.getByRole("radio", { name: "Grid" }).click();
  await answerDialog(page, "Discard");
  await expect(page.getByTestId("grid-week")).toBeVisible();
  await page.getByRole("radio", { name: "List" }).click();
  await expect(rowOf(page, gala)).toContainText("Coats go in the back room");
  // A typed person is plain text; a linked person opens their staff page.
  await browserDb((db) => db.update(s.eventStaffSlots).set({ personName: "Dana or Leo" }).where(eq(s.eventStaffSlots.position, "Bartender")));
  await page.reload();
  const typed = rowOf(page, gala).locator(".sheet-view-role", { hasText: "Bartender" });
  await expect(typed).toContainText("Dana or Leo");
  await expect(typed.getByRole("link")).toHaveCount(0);
  await rowOf(page, gala).locator(".sheet-view-role", { hasText: "Server" }).getByRole("link", { name: staffUser.name }).click();
  await expect(page).toHaveURL(new RegExp(`#/staff/${staffUser.id}`));
  await page.goBack();
  // 1280×800 with the page editor open (a row being edited: the planning test).
  await startEditing(page);
  await expectNoCrowding(page.locator(".sheet-toolbar").first());
  await expectNoCrowding(rowOf(page, gala).locator(".sheet-view-role").first());
});

test("the sheet and the Grid show a Pending event and hide a Canceled one", async ({ page }) => {
  await seedShifts();
  const pending = "c4100000-0000-4000-8000-0000000000f4";
  const canceled = "c4100000-0000-4000-8000-0000000000f5";
  await browserDb((db) => db.insert(s.events).values([
    { id: pending, title: "Pending supper", startsAt: on(5, "18:00"), status: "pending" },
    { id: canceled, title: "Canceled picnic", startsAt: on(6, "12:00"), status: "canceled" },
  ]));
  await page.goto("/#/staffing/schedule");
  await expect(rowOf(page, gala)).toBeVisible();
  await expect(rowOf(page, pending)).toContainText("Pending supper");
  await expect(rowOf(page, canceled)).toHaveCount(0);
  await expect(page.getByText("Canceled picnic")).toHaveCount(0);
});

test("an event bubble on the sheet opens the event's page", async ({ page }) => {
  await seedShifts();
  await page.goto("/#/staffing/schedule");
  const bubble = rowOf(page, gala).locator('.record-bubble[data-record-kind="event"]');
  await expect(bubble).toHaveText("Fall gala");
  await bubble.focus();
  await expect(bubble).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/events/${gala}`));
});

test("long names and notes wrap: two-line event names, roles without ellipsis, Notes as tall as the row and growing", async ({ page }) => {
  await seedShifts();
  const longTitle = "Harborview autumn fundraiser dinner and silent auction night";
  await browserDb((db) => db.update(s.events).set({ title: longTitle }).where(eq(s.events.id, gala)));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  // View: the long name wraps inside its cell.
  const viewName = rowOf(page, gala).locator('.record-bubble[data-record-kind="event"]');
  await expect(viewName).toHaveText(longTitle);
  const fits = (locator: Locator) => locator.evaluate((element) => {
    const cell = element.closest("td, th")!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.left >= cell.left - 1 && box.right <= cell.right + 1;
  });
  expect(await fits(viewName)).toBe(true);
  await edit(page, gala);
  const row = rowOf(page, gala);
  // Editing: the name box shows every word on two or more lines, nothing hidden.
  const name = row.getByLabel("Event Name");
  const nameBox = await name.evaluate((element) => ({
    lines: Math.round(element.clientHeight / parseFloat(getComputedStyle(element).lineHeight)),
    hidden: element.scrollHeight - element.clientHeight,
  }));
  expect(nameBox.lines).toBeGreaterThanOrEqual(2);
  expect(nameBox.hidden).toBeLessThanOrEqual(1);
  // Role names show in full.
  for (const pick of await row.locator(".sheet-role-pick").all()) {
    const clipped = await pick.evaluate((element) =>
      [element, ...element.querySelectorAll("*")].some((node) => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflow !== "visible"));
    expect(clipped).toBe(false);
  }
  // Notes fill the row's height, grow with the text and shrink again.
  const notes = row.getByLabel("Notes", { exact: true });
  const heights = async () => notes.evaluate((element) => {
    const cell = element.closest("td")!;
    const style = getComputedStyle(cell);
    return { notes: element.getBoundingClientRect().height,
      room: cell.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) };
  });
  const empty = await heights();
  expect(empty.notes).toBeGreaterThanOrEqual(empty.room - 2);
  await notes.fill(Array.from({ length: 20 }, (_, i) => `Line ${i + 1} of the load-in plan`).join("\n"));
  const full = await heights();
  expect(full.notes).toBeGreaterThan(empty.notes);
  expect(await notes.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
  await notes.fill("Short");
  expect((await heights()).notes).toBeLessThan(full.notes);

  // Grid: a long event name wraps inside its card without spilling over.
  await save(page);
  await page.getByRole("radio", { name: "Grid" }).click();
  await expect(page.getByTestId("grid-week")).toBeVisible();
  const card = page.locator(".grid-role", { hasText: "Harborview" }).first();
  if (!(await card.count())) await page.getByRole("button", { name: "Next Week" }).click();
  await expect(card).toBeVisible();
  expect(await card.evaluate((element) => {
    const cell = element.closest("td")!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.left >= cell.left - 1 && box.right <= cell.right + 1 && element.scrollWidth <= element.clientWidth + 1;
  })).toBe(true);
});

test("on a phone the sheet stays readable, and a row can be selected, edited, saved and canceled", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/staffing/schedule");
  await expect(page.getByRole("table", { name: "Staffing Sheet" })).toBeVisible();
  await expect(button(page, "Add Event")).toBeInViewport();
  await expectNoCrowding(page.locator(".sheet-toolbar").first());
  // The page itself doesn't scroll sideways; a wide sheet scrolls in its block.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await edit(page, gala);
  await expectNoCrowding(heading(page));
  await rowOf(page, gala).getByLabel("Notes", { exact: true }).fill("Coats go in the back room");
  await save(page);
  await expect(rowOf(page, gala)).toContainText("Coats go in the back room");
  await edit(page, gala);
  await rowOf(page, gala).getByLabel("Notes", { exact: true }).fill("Not this");
  await button(page, "Cancel").click();
  await answerDialog(page, "Discard");
  await expect(rowOf(page, gala)).toContainText("Coats go in the back room");
});

test("a day's date shows once, on its first listed event, and stays there for a screen reader on the others; the headings are Date, Event, Role, Person, Time, Notes", async ({ page }) => {
  await seedShifts();
  const [late, last] = ["c4100000-0000-4000-8000-0000000000f4", "c4100000-0000-4000-8000-0000000000f5"];
  await browserDb(async (db) => {
    await db.insert(s.events).values([
      { id: late, title: "Late supper", startsAt: on(3, "20:00"), status: "preparation" },
      { id: last, title: "Midnight snack", startsAt: on(3, "22:00"), status: "preparation" },
    ]);
    // The staff member works the second and the third of the day's events.
    for (const eventId of [late, last]) {
      const [shift] = await db.insert(s.eventShifts).values({ eventId, kind: "event_day", startsAt: on(3, "20:00"), endsAt: on(3, "23:00") })
        .returning({ id: s.eventShifts.id });
      await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: salesManager.id });
    }
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  const sheet = page.getByRole("table", { name: "Staffing Sheet" });
  const date = (id: string) => rowOf(page, id).locator(".sheet-view-date");
  // Out of sight means a single pixel; the text is still there to be read out.
  const width = (id: string) => date(id).evaluate((element) => element.getBoundingClientRect().width);
  await expect(date(gala)).toBeVisible();
  const day = await date(gala).innerText();
  expect(await width(gala)).toBeGreaterThan(20);
  for (const id of [late, last]) {
    await expect(date(id)).toHaveText(day);
    expect(await width(id)).toBeLessThanOrEqual(1);
  }
  expect(await width(lunch)).toBeGreaterThan(20);
  // Collapsed rows follow the same rule.
  await button(page, "Collapse All").click();
  expect(await width(gala)).toBeGreaterThan(20);
  expect(await width(late)).toBeLessThanOrEqual(1);
  await button(page, "Expand All").click();
  // The Staff column names its parts.
  const headings = ["Date", "Event", "Role", "Person", "Time", "Notes"];
  await expect(sheet.locator("thead")).toHaveText(new RegExp(headings.join(".*")));
  // With the day's first event filtered out, the next one has the date.
  await choose(page.getByLabel("Person Filter"), salesManager.id);
  await expect(rowOf(page, gala)).toHaveCount(0);
  expect(await width(late)).toBeGreaterThan(20);
  expect(await width(last)).toBeLessThanOrEqual(1);
  await choose(page.getByLabel("Person Filter"), "all");
  // 1280×800 with the page editor open: the headings don't crowd.
  await startEditing(page);
  await expectNoCrowding(sheet.locator("thead"));
});

test("View keeps a role's Role, Person and Time on one line, cut off with \"…\" and whole on hover", async ({ page }) => {
  await seedShifts();
  const longTime = "3:30PM–10:30PM, may leave early for the next venue";
  const longName = "Maximiliana Montgomery-Fitzgerald or her cousin";
  await browserDb(async (db) => {
    await db.update(s.eventStaffSlots).set({ timeText: longTime }).where(eq(s.eventStaffSlots.position, "Bartender"));
    const [galaShift] = await db.select({ id: s.eventShifts.id }).from(s.eventShifts).where(eq(s.eventShifts.eventId, gala));
    await db.insert(s.eventStaffSlots).values({ shiftId: galaShift.id, position: "Event Production Coordinator", department: "service",
      personName: longName, timeText: "4PM–11PM", sortOrder: 2 });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  const row = rowOf(page, gala);
  // "No one yet" stays on one line; the long time ends in "…" and shows whole on hover.
  const open = row.locator(".sheet-view-role", { hasText: "Bartender" });
  expect((await open.locator(".sheet-no-one").boundingBox())!.height).toBeLessThan(24);
  const time = open.locator(".sheet-view-time");
  await expect(time).toHaveAttribute("title", longTime);
  expect(await time.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  // A long role and a long typed person truncate the same way.
  const coordinator = row.locator(".sheet-view-role", { hasText: "Event Production" });
  await expect(coordinator.locator(".sheet-view-position")).toHaveAttribute("title", "Event Production Coordinator");
  await expect(coordinator.locator(".sheet-view-typed")).toHaveAttribute("title", longName);
  // No role line is taller than one line.
  for (const line of await row.locator(".sheet-view-role").all()) expect((await line.boundingBox())!.height).toBeLessThan(32);
  // The Role, Person and Time headings sit over their parts on every line.
  const lefts = await row.locator(".sheet-view-role .sheet-view-time").evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);
  // 1280×800 with the page editor open.
  await startEditing(page);
  await expectNoCrowding(row.locator(".sheet-staff"));
});

test("a note on a position: + Note while editing, a line under the role once saved, the Note box on the event page, and clearing it", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  await edit(page, gala);
  const bartender = rowOf(page, gala).locator("li.sheet-role").filter({ has: page.locator('[data-value="Bartender"]') });
  // + Note opens a box under the role; it is saved with the row.
  await bartender.getByRole("button", { name: "Note", exact: true }).click();
  const note = bartender.getByRole("textbox", { name: "Position Note" });
  await expect(note).toBeFocused();
  await note.fill("float");
  // The box sits under the Person box, and the role keeps its line.
  const [person, box] = await Promise.all([bartender.getByRole("combobox", { name: "Person", exact: true }).boundingBox(), note.boundingBox()]);
  expect(box!.y).toBeGreaterThan(person!.y + person!.height - 1);
  expect(Math.abs(box!.x - person!.x)).toBeLessThan(16);
  await save(page);
  // "↳ float" under the role, starting under the Person column.
  const line = rowOf(page, gala).locator(".sheet-view-role", { hasText: "Bartender" });
  await expect(line.locator(".sheet-view-note")).toHaveText("↳ float");
  const [personColumn, noteLine] = await Promise.all([line.locator(".sheet-view-person").boundingBox(), line.locator(".sheet-view-note").boundingBox()]);
  expect(Math.abs(noteLine!.x - personColumn!.x)).toBeLessThan(2);
  const lefts = await rowOf(page, gala).locator(".sheet-view-role .sheet-view-time").evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);
  await expect(rowOf(page, gala).locator(".sheet-view-note")).toHaveCount(1);
  // The event page's Staffing card has it under the row.
  await page.goto(`/#/events/${gala}`);
  const staffing = page.locator('[data-block-id="staff"]').first().locator("li.event-staffing-row").filter({ hasText: "Bartender" });
  await expect(staffing.locator(".event-staffing-note-text")).toHaveText("float");
  // Emptying the box removes the note and its line.
  await page.goto("/#/staffing/schedule");
  await edit(page, gala);
  const again = rowOf(page, gala).locator("li.sheet-role").filter({ has: page.locator('[data-value="Bartender"]') });
  await again.getByRole("textbox", { name: "Position Note" }).fill("");
  await save(page);
  await expect(rowOf(page, gala).locator(".sheet-view-note")).toHaveCount(0);
  // 1280×800 with the page editor open and the row being edited.
  await edit(page, gala);
  await startEditing(page);
  await expectNoCrowding(rowOf(page, gala).locator("li.sheet-role").first());
});

test("the person picker: search, Enter picks, use as typed, Clear, and it stays on screen near the bottom", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  await edit(page, gala);
  const bartender = rowOf(page, gala).locator("li.sheet-role").filter({ has: page.locator('[data-value="Bartender"]') });
  const box = bartender.getByRole("combobox", { name: "Person", exact: true });
  await expect(box).toHaveText("No one yet");
  // The search has focus; typing narrows; Enter picks the first match.
  await box.click();
  const picker = page.locator(".person-picker-popover");
  const search = picker.getByRole("combobox", { name: "Search people" });
  await expect(search).toBeFocused();
  const everyone = await picker.locator(".person-picker-bubble").count();
  const part = staffUser.name.slice(0, 4);
  await search.fill(part);
  const matches = picker.locator(".person-picker-bubble");
  expect(await matches.count()).toBeLessThan(everyone);
  for (const name of await matches.allTextContents()) expect(name.toLowerCase()).toContain(part.toLowerCase());
  await expect(matches.first()).toHaveAttribute("aria-selected", "true");
  const first = (await matches.first().textContent())!;
  await search.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(box).toHaveText(first);
  // A name nobody has is kept as typed.
  await box.click();
  await search.fill("Ian from the farm");
  await picker.getByRole("option", { name: "Use “Ian from the farm” As Typed" }).click();
  await expect(box).toHaveText("Ian from the farm");
  // Clear removes the person; Esc closes with no change.
  await box.click();
  await picker.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(box).toHaveText("No one yet");
  await box.click();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(box).toHaveText("No one yet");
  // Near the bottom of the screen it opens upward and stays on screen.
  await box.evaluate((element) => element.scrollIntoView({ block: "end" }));
  await box.click();
  const [trigger, popover] = await Promise.all([box.boundingBox(), picker.boundingBox()]);
  expect(popover!.y).toBeGreaterThanOrEqual(0);
  expect(popover!.y + popover!.height).toBeLessThanOrEqual(800);
  const fitsBelow = trigger!.y + trigger!.height + popover!.height <= 800;
  expect(fitsBelow || popover!.y + popover!.height <= trigger!.y + 1, JSON.stringify({ trigger, popover })).toBe(true);
  await expectNoCrowding(picker);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  // 1280×800 with the page editor open: the role line isn't crowded.
  await startEditing(page);
  await expectNoCrowding(bartender);
});

test("a row's chevron collapses it to one line and opens it again; one button collapses or expands them all; collapsed rows stay so for that person only", async ({ page, browser }) => {
  await seedShifts();
  await browserDb((db) => db.update(s.events).set({ staffingPhases: ["4PM Setup", "6PM Service"] }).where(eq(s.events.id, gala)));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  const galaRow = rowOf(page, gala);
  await expect(galaRow).toContainText("1 of 2 roles filled");
  // One line: date, the event, the fill count (amber: the Bartender has no
  // one) and the phases; no roles and no notes.
  await galaRow.getByRole("button", { name: "Collapse Fall gala", exact: true }).click();
  await expect(galaRow).toHaveAttribute("data-collapsed", "");
  await expect(galaRow.locator(".sheet-collapsed-filled")).toHaveText("1 of 2 filled");
  await expect(galaRow.locator(".sheet-collapsed-filled")).toHaveClass(/is-short/);
  await expect(galaRow).toContainText("4PM Setup · 6PM Service");
  await expect(galaRow.getByRole("link", { name: "Fall gala" })).toBeVisible();
  await expect(galaRow.locator(".sheet-view-role")).toHaveCount(0);
  await expect(galaRow.locator(".sheet-notes")).toHaveCount(0);
  // Pressing it again shows the roles.
  await galaRow.getByRole("button", { name: "Expand Fall gala", exact: true }).click();
  await expect(galaRow.locator(".sheet-view-role")).toHaveCount(2);
  // One button acts on every listed row: Collapse All while any is open,
  // Expand All once every one is collapsed.
  const card = sectionOf(page, "Staffing Sheet");
  await expect(card.getByRole("button", { name: "Expand All", exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: "Collapse All", exact: true }).click();
  await expect(page.locator(".staffing-sheet tbody tr[data-event-id]:not([data-collapsed])")).toHaveCount(0);
  await expect(rowOf(page, lunch)).toHaveAttribute("data-collapsed", "");
  await expect(card.getByRole("button", { name: "Collapse All", exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: "Expand All", exact: true }).click();
  await expect(page.locator(".staffing-sheet tbody tr[data-collapsed]")).toHaveCount(0);
  // Kept for this person after a reload.
  await rowOf(page, lunch).getByRole("button", { name: "Collapse Winter lunch", exact: true }).click();
  await page.reload();
  await expect(rowOf(page, lunch)).toHaveAttribute("data-collapsed", "");
  await expect(rowOf(page, gala)).not.toHaveAttribute("data-collapsed");
  // Another person on this device (the same stored choices) sees it open.
  const stored = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith("flowbase.card-fold."))));
  expect(Object.keys(stored).some((key) => key.endsWith(`sheet-row.${lunch}`))).toBe(true);
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.addInitScript((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value); }, stored);
  await mockBrowserAuth(other, { userId: salesManager.id });
  await other.goto("/#/staffing/schedule");
  await expect(rowOf(other, lunch).getByRole("button", { name: "Collapse Winter lunch", exact: true })).toBeVisible();
  await expect(rowOf(other, lunch)).not.toHaveAttribute("data-collapsed");
  await context.close();
  // The page's cards don't fold and it offers no Collapse / Expand of its
  // own, also once its layout is saved; the rows keep their control.
  for (const saved of [false, true]) {
    const put = saved ? await putLayout(page, "staffing.schedule", rowsDoc([row([10000], 5000)], [builtin("staffing", 0, 0)])) : null;
    expect(put?.status ?? 200).toBe(200);
    if (saved) await page.reload();
    await expect(rowOf(page, lunch)).toHaveAttribute("data-collapsed", "");
    await expect(page.locator(".section-fold")).toHaveCount(0);
    await expect(page.locator(".fold-all")).toHaveCount(0);
    await expect(sectionOf(page, "Staffing Sheet").getByRole("button", { name: "Collapse All", exact: true })).toBeVisible();
    await expect(rowOf(page, gala).getByRole("button", { name: "Collapse Fall gala", exact: true })).toBeVisible();
  }
});

test("a collapsed row is selected and deleted like an open one, and opens for editing; a new event's row is open with its name focused", async ({ page }) => {
  await seedShifts();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  const lunchRow = rowOf(page, lunch);
  await lunchRow.getByRole("button", { name: "Collapse Winter lunch", exact: true }).click();
  await expect(lunchRow).toHaveAttribute("data-collapsed", "");
  await edit(page, lunch);
  await expect(lunchRow).not.toHaveAttribute("data-collapsed");
  await button(page, "Cancel").click();
  await lunchRow.getByRole("button", { name: "Collapse Winter lunch", exact: true }).click();
  await select(page, lunch);
  await expect(lunchRow).toHaveAttribute("aria-selected", "true");
  await button(page, "Delete").click();
  await expect(page.getByRole("alertdialog")).toContainText("Winter lunch");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(lunchRow).toHaveCount(0);
  await expect.poll(async () => (await browserDb(async (db) =>
    db.select().from(s.deletions).where(and(eq(s.deletions.entityType, "event"), eq(s.deletions.entityId, lunch))))).length).toBe(1);
  // After Collapse All, a new event's row is open with its name focused.
  await button(page, "Collapse All").click();
  await button(page, "Add Event").click();
  const name = page.getByLabel("Event Name").and(page.locator(":focus"));
  await expect(name).toBeVisible();
  await name.fill("Prep day");
  await save(page);
  await expect.poll(async () => (await browserDb((db) => db.select({ id: s.events.id }).from(s.events).where(eq(s.events.title, "Prep day")))).length).toBe(1);
  await expect(rowOf(page, gala)).toHaveAttribute("data-collapsed", "");
  // 1280×800 with the page editor open and rows collapsed.
  await startEditing(page);
  await expectNoCrowding(rowOf(page, gala));
  await expectNoCrowding(heading(page));
});

// Signs in once, as the Sales Manager, after the permissions change.
databaseTest("someone who may read the schedule but not change events can't select a row or add an event", async ({ page }) => {
  await seedShifts();
  await browserDb((db) => db.insert(s.rolePermissions).values({ role: "sales_manager", area: "events", level: "read" }));
  await mockBrowserAuth(page, { userId: salesManager.id });
  await page.goto("/#/staffing/schedule");
  await expect(rowOf(page, gala)).toBeVisible();
  await expect(button(page, "Collapse All")).toBeVisible();
  await select(page, gala);
  await expect(rowOf(page, gala)).not.toHaveAttribute("aria-selected");
  await expect(heading(page).getByRole("button")).toHaveText(["Collapse All"]);
});
