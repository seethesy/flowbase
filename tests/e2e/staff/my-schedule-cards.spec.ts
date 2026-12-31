import { eq } from "drizzle-orm";
import { boxOf } from "../box";
import type { Locator } from "@playwright/test";
import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb } from "../database";
import { editorBar, saveAndExit, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { expectScreenWide } from "../screen-wide";
import { editGrid, viewBlock, viewGrid } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staffing › My schedule's two cards on the real Worker and database: My
// shifts and My availability share one row and end level whichever holds
// more; in the page editor the row can be dragged shorter than its content,
// and then keeps that height while its cards scroll; on a phone the cards
// share a carousel and the page does not scroll sideways.

const KEY = "staffing.my-schedule";
const desktop = { width: 1280, height: 800 };
const today = utcToBusinessTime(new Date()).date;
const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today, days), time);
const eventId = (n: number) => `c4200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const card = (page: Page, title: string) =>
  page.locator("section", { has: page.getByRole("heading", { name: title, exact: true }) }).last();
const bottomOf = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return box.y + box.height;
};

// The signed-in Admin's own shifts, one event a day from tomorrow.
async function seedShifts(count: number) {
  await browserDb(async (db) => {
    for (let n = 1; n <= count; n++) {
      const title = `Level event ${n}`;
      await db.insert(s.events).values({ id: eventId(n), title, startsAt: on(n, "17:00"), status: "preparation" });
      const [shift] = await db.insert(s.eventShifts).values({ eventId: eventId(n), kind: "event_day", startsAt: on(n, "16:00"), endsAt: on(n, "23:00") })
        .returning({ id: s.eventShifts.id });
      // Already told, so the notice sweep has nothing to send.
      await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: signedInUser.id,
        notifiedAssigneeId: signedInUser.id, notifiedDetail: { date: addLocalDays(today, n), position: "Server", time: "4PM–11PM", eventTitle: title } });
    }
  });
}
// The Admin's own Unavailable entries, one day each.
async function seedUnavailable(count: number) {
  await browserDb((db) => db.insert(s.staffTimeOff).values(Array.from({ length: count }, (_, n) => {
    const day = addLocalDays(today, 20 + n);
    return { userId: signedInUser.id, kind: "unavailable" as const, status: "approved" as const, fromDate: day, toDate: day, note: `Away ${n + 1}`, createdBy: signedInUser.id };
  })));
}
// The two cards' bottom edges are at the same pixel row, the row's own.
async function expectLevel(page: Page) {
  const row = viewGrid(page, KEY).locator("> .grid-row").first();
  await expect.poll(async () => Math.abs((await bottomOf(card(page, "My Shifts"))) - (await bottomOf(card(page, "My Availability"))))).toBeLessThanOrEqual(1);
  expect(Math.abs((await bottomOf(card(page, "My Shifts"))) - (await bottomOf(row)))).toBeLessThanOrEqual(1);
  const [left, right] = [(await card(page, "My Shifts").boundingBox())!, (await card(page, "My Availability").boundingBox())!];
  expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
}

test("My shifts and My availability end level at 1280×800: with two shifts and nothing marked, and with no shifts and five Unavailable entries", async ({ page }) => {
  await seedShifts(2);
  await page.setViewportSize(desktop);
  await page.goto("/#/staffing/my-schedule");
  const shifts = card(page, "My Shifts");
  const availability = card(page, "My Availability");
  await expect(shifts.getByRole("row", { name: /Level event 2/ })).toBeVisible();
  await expect(availability.getByRole("table", { name: "Usual week" })).toBeVisible();
  await expect(availability).toContainText("Nothing marked.");
  await expectLevel(page);

  // No shifts and five entries: My availability holds more, My shifts is empty.
  await browserDb((db) => db.delete(s.eventStaffSlots));
  await seedUnavailable(5);
  await page.reload();
  await expect(card(page, "My Shifts")).toContainText("No upcoming shifts.");
  await expect(card(page, "My Availability").getByRole("table", { name: "Unavailable" }).locator("tbody tr")).toHaveCount(5);
  await expectLevel(page);
});

test("in the page editor the cards' row is dragged shorter than its content; saved and reloaded it keeps that height and the shifts scroll inside their card", async ({ page }) => {
  await seedShifts(8);
  await page.setViewportSize(desktop);
  await page.goto("/#/staffing/my-schedule");
  await expect(card(page, "My Shifts").locator("tbody tr")).toHaveCount(8);
  await expect(card(page, "My Availability").getByRole("table", { name: "Usual week" })).toBeVisible();
  const grown = (await viewGrid(page, KEY).locator("> .grid-row").first().boundingBox())!.height;

  // 1280×800 with the editor open: the two cards' headings aren't crowded.
  await startEditing(page);
  const grid = editGrid(page, KEY);
  await expectNoCrowding(card(page, "My Shifts").locator(".section-heading").first());
  await expectNoCrowding(page.locator(".availability-card .availability-actions"));
  // The row's lower edge, dragged up: the row follows and says its content scrolls.
  const edge = grid.getByRole("separator", { name: "Lower Edge of row 1" });
  await edge.scrollIntoViewIfNeeded();
  const at = (await edge.boundingBox())!;
  const x = at.x + 30;
  const y = at.y + at.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 130, { steps: 5 });
  await page.mouse.move(x, y - 260, { steps: 5 });
  await page.mouse.up();
  await expect(editorBar(page).getByRole("status")).toContainText("shorter than its content, which scrolls inside it");
  await expect(grid.locator(".layout-row-label").first()).toContainText("scrolls");
  await expectNoCrowding(card(page, "My Shifts").locator(".section-heading").first());
  await expectNoCrowding(page.locator(".availability-card .availability-actions"));
  await saveAndExit(page);

  const stored = async () => (await browserDb((db) => db.select().from(s.uiLayout).where(eq(s.uiLayout.pageKey, KEY))))[0]?.layout as LayoutDoc | undefined;
  await expect.poll(async () => (await stored())?.grid.rows[0].fixed).toBe(true);
  const height = (await stored())!.grid.rows[0].height;
  expect(height).toBeLessThan(grown - 100);

  await page.reload();
  const shifts = viewBlock(page, KEY, "my-shifts");
  const availability = viewBlock(page, KEY, "time-off");
  await expect(shifts.locator("tbody tr")).toHaveCount(8);
  await expect(availability.getByRole("table", { name: "Usual week" })).toBeVisible();
  // Both cards are exactly the saved height; neither pushes itself taller.
  for (const block of [shifts, availability])
    await expect.poll(async () => Math.abs((await boxOf(block)).height - height)).toBeLessThanOrEqual(1);
  await expectLevel(page);
  // The list is taller than the card and scrolls inside it to its last row.
  const scrolls = () => shifts.evaluate((block) =>
    [block, ...block.querySelectorAll("*")].some((element) =>
      element.scrollHeight > element.clientHeight + 1 && ["auto", "scroll"].includes(getComputedStyle(element).overflowY)));
  expect(await scrolls()).toBe(true);
  const last = shifts.locator("tbody tr").last();
  await expect(last).not.toBeInViewport();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const [inside, around] = [(await last.boundingBox())!, (await shifts.boundingBox())!];
  expect(inside.y).toBeGreaterThanOrEqual(around.y - 1);
  expect(inside.y + inside.height).toBeLessThanOrEqual(around.y + around.height + 1);
  expect(Math.abs((await shifts.boundingBox())!.height - height)).toBeLessThanOrEqual(1);
});

test("at 390 px wide the two cards share a carousel, each as wide as it, with no sideways scroll", async ({ page }) => {
  await seedShifts(2);
  await seedUnavailable(5);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/staffing/my-schedule");
  const shifts = card(page, "My Shifts");
  const availability = card(page, "My Availability");
  await expect(shifts).toContainText("Level event 2");
  const first = await boxOf(shifts);
  await expectScreenWide(page);
  await openCard(page, "time-off");
  await expect(availability.getByRole("table", { name: "Unavailable" }).locator("tbody tr")).toHaveCount(5);
  const second = await boxOf(availability);
  expect(Math.abs(second.x - first.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(second.width - first.width)).toBeLessThanOrEqual(1);
  await expectScreenWide(page);
});
