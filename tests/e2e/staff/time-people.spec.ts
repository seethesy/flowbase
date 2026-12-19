import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { ActivityType, TimeReport } from "../../../shared/time-tracking";

// Sales › Time Tracking opens on People: one row per person with
// their total; a row opens in place to show how the hours split.
const [a, b, c] = seedUsers.slice(1, 4);
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const today = utcToBusinessTime(new Date()).date;
const [dayOne, dayTwo] = [addLocalDays(today, -2), addLocalDays(today, -1)];

async function seed() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  return browserDb(async (db) => {
    await db.delete(s.activitySessions);
    const session = (userId: string, date: string, time: string, minutes: number, activity: ActivityType, eventId?: string) => {
      const startedAt = businessTimeToUtc(date, time);
      return {
        userId, clientSessionId: randomUUID(), startedAt, endedAt: new Date(startedAt.getTime() + minutes * 60_000),
        recordType: eventId ? "event" as const : null, recordId: eventId ?? null, activity,
      };
    };
    await db.insert(s.activitySessions).values([
      session(a.id, dayTwo, "10:00", 60, "event_planning", fallGala().id),
      session(a.id, dayOne, "10:00", 30, "general"),
      session(b.id, dayTwo, "09:00", 120, "general"),
      session(c.id, dayOne, "09:00", 45, "kitchen"),
      session(staffUser.id, dayTwo, "12:00", 20, "general"),
    ]);
    const rows = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users);
    return Object.fromEntries(rows.map((row) => [row.id, row.name || row.email])) as Record<string, string>;
  });
}

// The People card (a nested page layout's blocks carry no data-block-id).
const people = (page: Page) => page.getByRole("region", { name: "Time by person" })
  .or(page.locator("section.panel", { has: page.getByRole("heading", { name: "Time by person" }) })).first();
// The people table's rows (not an opened row's split below it, nor the split's own rows).
const personRows = (page: Page) => people(page).locator("table:not(.time-split-table) > tbody > tr:not(.table-row-detail)");
const rowOf = (page: Page, name: string) => personRows(page).filter({ hasText: name });
const opener = (page: Page, name: string) => rowOf(page, name).locator("button.table-link");

test("People lists one row per person; a row opens on its splits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const names = await seed();
  const loaded = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/time/report");
  await page.goto("/#/sales/time-tracking");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "People" })).toHaveAttribute("aria-pressed", "true");
  // The report carries the seeded people's time.
  const report = await (await loaded).json() as TimeReport;
  expect(report.workload.map((row) => row.userId), JSON.stringify(report).slice(0, 2000)).toEqual(expect.arrayContaining([a.id, b.id, c.id]));
  await expect(people(page).getByRole("alert")).toHaveCount(0);
  // A row per person with time, each with their total and days active.
  // (The signed-in Admin's own time on this page may show as a row too.)
  for (const user of [a, b, c]) await expect(rowOf(page, names[user.id])).toHaveCount(1);
  await expect(rowOf(page, names[a.id])).toContainText("1 h 30 min");
  await expect(rowOf(page, names[a.id]).locator("td").nth(2)).toHaveText("2");
  await expect(rowOf(page, names[b.id])).toContainText("2 h 00 min");
  await expect(rowOf(page, names[c.id])).toContainText("45 min");
  // Largest total first.
  const order = await personRows(page).allTextContents();
  const at = (name: string) => order.findIndex((text) => text.includes(name));
  expect(at(names[b.id])).toBeLessThan(at(names[a.id]));
  expect(at(names[a.id])).toBeLessThan(at(names[c.id]));

  // The colour key names the four groups, and each Split shows at most four
  // parts, one per group with time.
  await expect(people(page).getByRole("list", { name: "Kinds of work" }).getByRole("listitem"))
    .toHaveText(["Sales", "Event planning", "Operations", "Other"]);
  const parts = rowOf(page, names[a.id]).locator(".time-group-part");
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toHaveAccessibleName("Event planning 1 h 00 min, 67%");
  await expect(parts.nth(1)).toHaveAccessibleName("Other 30 min, 33%");
  await expect(rowOf(page, names[c.id]).locator(".time-group-part")).toHaveAccessibleName("Operations 45 min, 100%");
  // A part's tip, reached with the keyboard, lists the kinds of work in it.
  await parts.nth(0).focus();
  const tip = page.getByRole("tooltip").filter({ hasText: "Event planning · 1 h 00 min" });
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("Event prep 1 h 00 min");
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();

  // A click opens By kind of work, in the four groups, adding up to the total.
  await expect(opener(page, names[a.id])).toHaveAttribute("aria-expanded", "false");
  await opener(page, names[a.id]).click();
  await expect(opener(page, names[a.id])).toHaveAttribute("aria-expanded", "true");
  const split = people(page).getByTestId("time-person-split");
  await expect(split).toHaveCount(1);
  await expect(split.locator("tr", { hasText: "Event planning" })).toContainText("1 h 00 min");
  await expect(split.locator("tr", { hasText: "Event planning" })).toContainText("67%");
  await expect(split.locator("tr", { hasText: "Event planning" })).toContainText("Event prep 1 h 00 min");
  await expect(split.locator("tr", { hasText: "Other" })).toContainText("30 min");
  await split.getByRole("button", { name: "By record" }).click();
  await expect(split.getByRole("link", { name: "Fall gala" })).toBeVisible();
  await expect(split.locator("tr", { hasText: "Fall gala" })).toContainText("1 h 00 min");
  await split.getByRole("button", { name: "By day" }).click();
  await expect(split.locator("tr")).toHaveCount(2);

  // Enter and Space open and close a row; several stay open at once.
  await opener(page, names[b.id]).focus();
  await page.keyboard.press("Enter");
  await expect(opener(page, names[b.id])).toHaveAttribute("aria-expanded", "true");
  await expect(people(page).getByTestId("time-person-split")).toHaveCount(2);
  await page.keyboard.press(" ");
  await expect(opener(page, names[b.id])).toHaveAttribute("aria-expanded", "false");
  await expect(opener(page, names[a.id])).toHaveAttribute("aria-expanded", "true");

  // The split's tabs at 1280×800. Opening the editor redraws the page, which
  // closes open rows, so the editor-open check (agents workflow §4.3) covers the
  // filter row with the view buttons and the People table.
  await expectNoCrowding(people(page).locator(".time-split-tabs").first());
  await startEditing(page);
  await expectNoCrowding(people(page).locator(".filter-row").first());
  await expectNoCrowding(personRows(page).first());
  await cancelEditing(page);

  // Export CSV keeps the kind of work and adds its group.
  const download = page.waitForEvent("download");
  await people(page).getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile((await (await download).path())!, "utf8");
  const lines = csv.split(/\r?\n/);
  expect(lines[0]).toContain("Person,Group,Kind of work,Time");
  expect(lines.find((line) => line.includes(names[c.id]))).toContain("Operations,Kitchen,45 min");
});

test("By event shows Time by event, and an old Summary link opens it", async ({ page }) => {
  await seed();
  await page.goto("/#/sales/time-tracking?view=summary");
  const views = page.getByRole("group", { name: "View" });
  await expect(views.getByRole("button", { name: "By event" })).toHaveAttribute("aria-pressed", "true");
  const effort = page.getByRole("region", { name: "Time by event" })
    .or(page.locator("section.panel", { has: page.getByRole("heading", { name: "Time by event" }) })).first();
  await expect(effort.getByRole("link", { name: "Fall gala" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Workload" })).toHaveCount(0);
  await views.getByRole("button", { name: "People" }).click();
  await expect(page).not.toHaveURL(/view=/);
  await expect(people(page)).toBeVisible();
  await views.getByRole("button", { name: "By event" }).click();
  await expect(page).toHaveURL(/view=by-event/);
});

test("a Staff user sees only their own row and no Users filter", async ({ page, browser }) => {
  const names = await seed();
  await page.goto("/#/sales/time-tracking");
  await expect(page.getByTestId("time-report-users")).toBeVisible();
  const context = await browser.newContext();
  const staff = await context.newPage();
  await mockBrowserAuth(staff, { userId: staffUser.id });
  await staff.goto("/#/sales/time-tracking");
  await expect(rowOf(staff, names[staffUser.id])).toHaveCount(1);
  await expect(personRows(staff)).toHaveCount(1);
  await expect(staff.getByTestId("time-report-users")).toHaveCount(0);
  await context.close();
});
