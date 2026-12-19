import { randomUUID } from "node:crypto";
import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import type { ActivityType, TrackedRecordType } from "../../../shared/time-tracking";

// Sales › Time Tracking's By date (a heading per day, a row per person that
// opens onto what they worked on) and By event (a row per job that opens onto
// its linked work, time tied to no event or lead last).
const [a, b, c] = seedUsers.slice(1, 4);
const today = utcToBusinessTime(new Date()).date;
const [dayOne, dayTwo] = [addLocalDays(today, -2), addLocalDays(today, -1)];
// A lead with no event yet.
const harbor = { ...fallGala(), id: "e0000000-0000-4000-8000-00000000a954", title: "Harbor picnic", status: "inquiry" as const };

async function seed() {
  await seedRecords({ clients: [juniper()], events: [fallGala(), harbor] });
  return browserDb(async (db) => {
    await db.delete(s.activitySessions);
    const session = (userId: string, date: string, time: string, minutes: number, activity: ActivityType, record?: [TrackedRecordType, string]) => {
      const startedAt = businessTimeToUtc(date, time);
      return {
        userId, clientSessionId: randomUUID(), startedAt, endedAt: new Date(startedAt.getTime() + minutes * 60_000),
        recordType: record?.[0] ?? null, recordId: record?.[1] ?? null, activity,
      };
    };
    await db.insert(s.activitySessions).values([
      session(a.id, dayTwo, "10:00", 50, "lead_follow_up", ["lead", leadIdOf(fallGala().id)]),
      session(a.id, dayTwo, "11:00", 30, "event_planning", ["event", fallGala().id]),
      session(a.id, dayTwo, "12:00", 20, "general"),
      session(b.id, dayTwo, "09:00", 40, "lead_follow_up", ["lead", harbor.id]),
      session(c.id, dayOne, "09:00", 45, "kitchen"),
    ]);
    const rows = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users);
    return Object.fromEntries(rows.map((row) => [row.id, row.name || row.email])) as Record<string, string>;
  });
}

// Opens a row unless it's open already (an open row stays open through the
// page editor's redraw).
const open = async (toggle: Locator) => {
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
};
const card = (page: Page, title: string) => page.getByRole("region", { name: title })
  .or(page.locator("section.panel", { has: page.getByRole("heading", { name: title }) })).first();

test("By date: a heading per day and a row per person that opens onto their work", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const names = await seed();
  await page.goto("/#/sales/time-tracking?view=by-date");
  const table = card(page, "Time by date").getByTestId("time-by-date");
  // Only the seeded days: the signed-in Admin's own time on this page shows today.
  const second = table.locator(`tbody[data-date="${dayTwo}"]`);
  const first = table.locator(`tbody[data-date="${dayOne}"]`);
  await expect(second.getByRole("rowheader")).toHaveText(`${formatBusinessWeekdayDate(dayTwo)} · 2 people · 2 h 20 min`);
  await expect(first.getByRole("rowheader")).toHaveText(`${formatBusinessWeekdayDate(dayOne)} · 1 person · 45 min`);
  // Newest day first.
  const dates = await table.locator("tbody").evaluateAll((days) => days.map((day) => day.getAttribute("data-date")));
  expect(dates.indexOf(dayTwo)).toBeLessThan(dates.indexOf(dayOne));

  // One row per person with a split in at most four groups and their total.
  const rowOf = (day: typeof second, userId: string) => day.locator("tr.time-open-row", { hasText: names[userId] });
  await expect(second.locator("tr.time-open-row")).toHaveCount(2);
  const sky = rowOf(second, a.id);
  await expect(sky.locator(".time-row-total")).toHaveText("1 h 40 min");
  await expect(sky.locator(".time-group-part")).toHaveCount(3);
  await expect(sky.locator(".time-group-part").nth(0)).toHaveAccessibleName("Sales 50 min, 50%");

  // The row opens with the keyboard and says it's open.
  const toggle = sky.getByRole("button", { name: names[a.id] });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const lines = second.getByTestId("time-day-lines").getByRole("listitem");
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText("Sales · Fall gala");
  await expect(lines.nth(0)).toContainText("lead");
  await expect(lines.nth(0)).toContainText("50 min");
  await expect(lines.nth(1)).toContainText("Event planning · Fall gala");
  await expect(lines.nth(2)).toContainText("Other · not tied to a record");
  await page.keyboard.press(" ");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  // At 1280×800 with the editor open, an opened row's lines don't crowd. The
  // editor makes the page's controls inert, so the row opens first and stays
  // open through the editor's redraw.
  await open(toggle);
  await startEditing(page);
  await expect(rowOf(table.locator(`tbody[data-date="${dayTwo}"]`), a.id).getByRole("button", { name: names[a.id] }))
    .toHaveAttribute("aria-expanded", "true");
  await expect(table.getByTestId("time-day-lines")).toBeVisible();
  await expectNoCrowding(table.locator(`tbody[data-date="${dayTwo}"]`));
  await expectNoCrowding(card(page, "Time by date").locator(".filter-row").first());
  await cancelEditing(page);

  // On a phone, rows and an opened row's lines fit without sideways scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  await open(rowOf(second, a.id).getByRole("button", { name: names[a.id] }));
  await expect(second.getByTestId("time-day-lines")).toBeVisible();
  const sideways = await table.evaluate((node) => {
    const box = node.closest(".table-scroll") as HTMLElement;
    return Math.max(box.scrollWidth - box.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth);
  });
  expect(sideways).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // A line's record name opens that record.
  await open(rowOf(second, a.id).getByRole("button", { name: names[a.id] }));
  await second.getByTestId("time-day-lines").getByRole("link", { name: "Fall gala" }).first().click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
});

test("By event: a row per job that opens onto its linked work, the rest last", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto("/#/sales/time-tracking?view=by-event");
  const table = card(page, "Time by event").getByTestId("time-by-event");
  const rows = table.locator("tr.time-open-row");
  // The event counts the time on its lead too; the lead with no event has its own row.
  const gala = rows.filter({ hasText: "Fall gala" });
  await expect(gala.locator(".time-row-total")).toHaveText("1 h 20 min");
  const lead = rows.filter({ hasText: "Harbor picnic" });
  await expect(lead).toContainText("Lead, no event yet");
  await expect(lead.locator(".time-row-total")).toHaveText("40 min");
  await expect(rows.last()).toContainText("Not tied to an event or lead");

  // An opened row lists its linked work, adding up to the row.
  await gala.getByRole("button", { name: "Fall gala" }).click();
  const lines = table.getByTestId("time-event-lines").getByRole("listitem");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("Lead · Fall gala");
  await expect(lines.nth(0)).toContainText("50 min");
  await expect(lines.nth(1)).toContainText("Event page");
  await expect(lines.nth(1)).toContainText("30 min");
  await expect(lines.nth(1).getByRole("link", { name: /Event page/ })).toHaveAttribute("href", `#/events/${fallGala().id}`);

  // At 1280×800 with the editor open, the opened row (still open through the
  // editor's redraw; the editor makes the page's controls inert) doesn't crowd.
  await startEditing(page);
  await expect(table.locator("tr.time-open-row", { hasText: "Fall gala" }).getByRole("button", { name: "Fall gala" }))
    .toHaveAttribute("aria-expanded", "true");
  await expect(table.getByTestId("time-event-lines")).toBeVisible();
  await expectNoCrowding(table);
  await cancelEditing(page);

  // A range with no time says so, naming the range.
  await page.goto("/#/sales/time-tracking?view=by-event&from=2020-01-01&to=2020-01-31");
  await expect(card(page, "Time by event").getByText("No time recorded from Jan 1, 2020 to Jan 31, 2020")).toBeVisible();
});
