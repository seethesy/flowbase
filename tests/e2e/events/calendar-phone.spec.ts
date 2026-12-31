import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { choose } from "../dropdown";
import { openFilters, showResults } from "../filter-sheet";
import { businessTimeToUtc } from "../../../shared/time";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Events › Overview on a phone: a tap on a month day selects it and
// lists its entries in the day panel under the grid; a row opens the entry.
// Desktop chips still open the event at once.
test.use({ timezoneId: "America/Los_Angeles" });

const phone = { width: 390, height: 844 };
const at = (id: string, title: string, startTime: string) => ({
  ...fallGala(),
  id,
  title,
  date: "2026-09-17",
  startTime,
  endTime: null,
});
const gala = () => at(fallGala().id, "Fall gala", "17:00");
const breakfast = () => at("e0000000-0000-4000-8000-000000008201", "Board breakfast", "08:30");
const lunch = () => at("e0000000-0000-4000-8000-000000008202", "Sponsor lunch", "12:00");
const day = (page: import("@playwright/test").Page, date: string) => page.locator(`.calendar-day[data-date="${date}"]`);

test("tapping a day opens the day panel with its events in full; no event page opens", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala(), breakfast(), lunch()] });
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview?date=2026-09-17");
  // September doesn't hold today, so no day starts selected.
  await expect(page.getByTestId("calendar-day-panel")).toHaveCount(0);
  // The "+N" opens no popover: it selects its day.
  await day(page, "2026-09-17").locator(".calendar-more-link").click();
  await expect(page.locator(".calendar-popover")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/events\/overview\?.*day=2026-09-17/);
  // Another day, then a tap on the day's first entry selects the day instead
  // of opening the event.
  await day(page, "2026-09-19").click();
  await expect(page).toHaveURL(/day=2026-09-19/);
  await day(page, "2026-09-17").locator(".calendar-entry").first().click();
  await expect(page).toHaveURL(/#\/events\/overview\?.*day=2026-09-17/);
  await expect(day(page, "2026-09-17")).toHaveClass(/calendar-day-selected/);
  const panel = page.getByTestId("calendar-day-panel");
  await expect(panel.getByRole("heading", { name: "Thu, Sep 17, 2026" })).toBeVisible();
  const rows = panel.getByRole("link");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText(/8:30\s?AM\s*Board breakfast/);
  await expect(rows.nth(1)).toContainText(/12:00\s?PM\s*Sponsor lunch/);
  await expect(rows.nth(2)).toContainText(/5:00\s?PM\s*Fall gala/);
  await expect(rows.nth(2)).toContainText("Confirmed");
  // The panel sits under the month grid, above This week.
  const grid = (await page.locator(".calendar-panel").boundingBox())!;
  const box = (await panel.boundingBox())!;
  const thisWeek = (await page.getByTestId("calendar-this-week").boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(grid.y + grid.height);
  expect(box.y + box.height).toBeLessThanOrEqual(thisWeek.y);
});

test("a row opens the event's page and Back returns to the same day", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala(), breakfast()] });
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview?date=2026-09-17");
  await day(page, "2026-09-17").click();
  const row = page.getByTestId("calendar-day-panel").getByRole("link", { name: /Fall gala/ });
  // A real link, so a long-press or a new tab works.
  await expect(row).toHaveAttribute("href", `#/events/${fallGala().id}`);
  await row.click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/day=2026-09-17/);
  await expect(day(page, "2026-09-17")).toHaveClass(/calendar-day-selected/);
  await expect(page.getByTestId("calendar-day-panel").getByRole("link", { name: /Fall gala/ })).toBeVisible();
});

test("an empty day says Nothing on this day; the panel closes with ✕ or a second tap, and changing month clears it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview?date=2026-09-17");
  await day(page, "2026-09-19").click();
  const panel = page.getByTestId("calendar-day-panel");
  await expect(panel.getByRole("heading", { name: "Sat, Sep 19, 2026" })).toBeVisible();
  await expect(panel).toContainText("Nothing on this day");
  await expect(panel.getByRole("link")).toHaveCount(0);
  // Tapping another day moves the selection.
  await day(page, "2026-09-17").click();
  await expect(panel.getByRole("heading", { name: "Thu, Sep 17, 2026" })).toBeVisible();
  await expect(day(page, "2026-09-19")).not.toHaveClass(/calendar-day-selected/);
  // ✕ closes it, and stays closed after a reload.
  await panel.getByRole("button", { name: "Close Day" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(/day=none/);
  await page.reload();
  await expect(page.locator(".calendar-day")).not.toHaveCount(0);
  await expect(panel).toHaveCount(0);
  // A second tap on the selected day closes it too.
  await day(page, "2026-09-17").click();
  await expect(panel).toBeVisible();
  await day(page, "2026-09-17").click();
  await expect(panel).toHaveCount(0);
  // Changing month clears the selection.
  await day(page, "2026-09-17").click();
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("heading", { name: "October 2026" })).toBeVisible();
  await expect(page).not.toHaveURL(/day=/);
  await expect(panel).toHaveCount(0);
});

test("today is selected when the month shown holds it", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview");
  await expect(page.locator(".calendar-day.calendar-day-selected")).toHaveCount(1);
  await expect(page.locator(".calendar-day.calendar-day-selected")).toHaveClass(/calendar-day-today/);
  await expect(page.getByTestId("calendar-day-panel")).toBeVisible();
});

test("turning off the Tasks layer removes tasks from the day panel", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await browserDb(async (db) => {
    const [task] = await db.insert(s.tasks).values({
      title: "Polish the chafing dishes",
      dueAt: businessTimeToUtc("2026-09-17", "10:00"),
      createdBy: seedUsers[0].id,
    }).returning();
    await db.insert(s.taskAssignees).values({ taskId: task.id, userId: seedUsers[0].id });
  });
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview?date=2026-09-17");
  await day(page, "2026-09-17").click();
  const panel = page.getByTestId("calendar-day-panel");
  await expect(panel.getByRole("link", { name: /Task: Polish the chafing dishes/ })).toContainText("Tasks");
  await expect(panel.getByRole("link", { name: /Fall gala/ })).toBeVisible();
  await choose((await openFilters(page)).getByRole("combobox", { name: "Layers" }), []);
  await showResults(page);
  await expect(panel.getByRole("link", { name: /Polish the chafing dishes/ })).toHaveCount(0);
  await expect(panel.getByRole("link", { name: /Fall gala/ })).toBeVisible();
});

test("at 1280px an event chip still opens the event at once, uncrowded with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "A desktop width.");
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(page.getByTestId("calendar-day-panel")).toHaveCount(0);
  await expect(day(page, "2026-09-17")).not.toHaveClass(/calendar-day-selected/);
  await day(page, "2026-09-17").locator(".calendar-event", { hasText: "Fall gala" }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await page.goBack();
  await expect(page.getByRole("heading", { name: "September 2026" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".calendar-toolbar"));
});

// A Schedule view beside Month, Week and Day, and names instead of
// dots in a phone's month cells when they fit.
const on = (id: string, title: string, date: string, startTime: string) => ({ ...at(id, title, startTime), date });
const longName = (n: number) => `Harvest celebration dinner number ${n} for the whole family`;

test("Schedule lists the month's entries by day, stays on reload, and Next moves a month", async ({ page }) => {
  await seedRecords({
    clients: [juniper()],
    events: [
      gala(),
      breakfast(),
      on("e0000000-0000-4000-8000-000000008211", "Autumn tasting", "2026-09-20", "18:30"),
      on("e0000000-0000-4000-8000-000000008212", "October dinner", "2026-10-08", "19:00"),
    ],
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/events/overview?date=2026-09-17");
  const views = page.getByRole("group", { name: "View" });
  await views.getByRole("button", { name: "Schedule" }).click();
  await expect(page).toHaveURL(/view=schedule/);
  const schedule = page.getByTestId("calendar-schedule");
  await expect(page.getByRole("heading", { name: "September 2026" })).toBeVisible();
  // Only the days with entries, in order, each row with time, name and status.
  await expect(schedule.getByRole("heading")).toHaveText(["Thu, Sep 17, 2026", "Sun, Sep 20, 2026"]);
  const rows = schedule.getByRole("link");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText(/8:30\s?AM\s*Board breakfast\s*Confirmed/);
  await expect(rows.nth(1)).toContainText(/5:00\s?PM\s*Fall gala\s*Confirmed/);
  await expect(rows.nth(2)).toContainText(/6:30\s?PM\s*Autumn tasting/);
  await expect(schedule).not.toContainText("October dinner");
  await expect(page.locator(".calendar-view-dayGridMonth")).toHaveCount(0);
  // Reloading keeps Schedule.
  await page.reload();
  await expect(views.getByRole("button", { name: "Schedule" })).toHaveAttribute("aria-pressed", "true");
  await expect(schedule.getByRole("heading")).toHaveText(["Thu, Sep 17, 2026", "Sun, Sep 20, 2026"]);
  // Next shows the next month's entries.
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("heading", { name: "October 2026" })).toBeVisible();
  await expect(page).toHaveURL(/view=schedule/);
  await expect(schedule.getByRole("heading")).toHaveText(["Thu, Oct 8, 2026"]);
  await expect(schedule.getByRole("link", { name: /October dinner/ })).toHaveAttribute("href", "#/events/e0000000-0000-4000-8000-000000008212");
  await expect(schedule).not.toContainText("Fall gala");
  // A row opens the event.
  await schedule.getByRole("link", { name: /October dinner/ }).click();
  await expect(page).toHaveURL(/#\/events\/e0000000-0000-4000-8000-000000008212$/);
});

test("Schedule's toolbar is uncrowded with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/events/overview?date=2026-09-17&view=schedule");
  await expect(page.getByTestId("calendar-schedule").getByRole("link", { name: /Fall gala/ })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.getByRole("group", { name: "View" }));
  await expectNoCrowding(page.locator(".calendar-toolbar"));
});

test("at 390px a month cell shows two names cut with …, then +N", async ({ page }) => {
  await seedRecords({
    clients: [juniper()],
    events: [
      on("e0000000-0000-4000-8000-000000008221", longName(1), "2026-09-15", "12:00"),
      on("e0000000-0000-4000-8000-000000008222", longName(2), "2026-09-15", "18:00"),
      ...[3, 4, 5, 6].map((n) => on(`e0000000-0000-4000-8000-00000000823${n}`, longName(n), "2026-09-22", `1${n}:00`)),
    ],
  });
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(page.locator(".calendar-panel")).toHaveClass(/calendar-month-names/);
  const two = day(page, "2026-09-15");
  const names = two.locator(".calendar-entry-title:visible");
  await expect(names).toHaveCount(2);
  for (const name of await names.all()) {
    expect(await name.evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
    expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  }
  await expect(two.locator(".calendar-more-link")).toHaveCount(0);
  const four = day(page, "2026-09-22");
  await expect(four.locator(".calendar-entry-title:visible")).toHaveCount(2);
  await expect(four.locator(".calendar-more-link")).toHaveText("+2");
});

test("at 320px month cells show dots", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala(), breakfast()] });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(page.locator(".calendar-panel")).toHaveClass(/calendar-month-small/);
  const dot = day(page, "2026-09-17").locator(".calendar-entry:visible").first();
  await expect(dot).toBeVisible();
  const box = (await dot.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(10);
  await expect(day(page, "2026-09-17").locator(".calendar-entry-title:visible")).toHaveCount(0);
});

test("at 390px Month, Week, Day and Schedule sit on one row clear of the date title", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview?date=2026-09-17");
  const buttons = page.getByRole("group", { name: "View" }).getByRole("button");
  await expect(buttons).toHaveText(["Month", "Week", "Day", "Schedule"]);
  // The toolbar is laid out again while the calendar loads, so the boxes are
  // measured until they hold.
  await expect(async () => {
    const title = (await page.getByRole("heading", { name: "September 2026" }).boundingBox())!;
    const boxes = await Promise.all((await buttons.all()).map(async (button) => (await button.boundingBox())!));
    const overlaps = (a: typeof title, b: typeof title) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    for (const box of boxes) {
      expect(Math.abs(box.y - boxes[0].y)).toBeLessThanOrEqual(1);
      expect(overlaps(box, title)).toBe(false);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    for (let n = 1; n < boxes.length; n++) expect(boxes[n].x).toBeGreaterThanOrEqual(boxes[n - 1].x + boxes[n - 1].width - 1);
  }).toPass({ timeout: 5_000 });
  await expectNoCrowding(page.getByRole("group", { name: "View" }));
});
