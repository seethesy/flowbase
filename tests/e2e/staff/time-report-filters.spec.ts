import { randomUUID } from "node:crypto";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, formatBusinessDate, utcToBusinessTime } from "../../../shared/time";

// Sales › Time Tracking filters every table by user (multi-select with
// Select all) and shows time per day, user and context in the By date view.
test("filters time by user and lists it by date, newest first", async ({ page }) => {
  const today = utcToBusinessTime(new Date()).date;
  const [dayOne, dayTwo] = [addLocalDays(today, -2), addLocalDays(today, -1)];
  const [a, b, c] = seedUsers.slice(1, 4);
  const at = (date: string, time: string, minutes: number) => {
    const startedAt = businessTimeToUtc(date, time);
    return { startedAt, endedAt: new Date(startedAt.getTime() + minutes * 60_000) };
  };
  const names = await browserDb(async (db) => {
    await db.delete(s.activitySessions);
    const session = (userId: string, when: { startedAt: Date; endedAt: Date }) => ({
      userId, clientSessionId: randomUUID(), ...when, recordType: null, recordId: null, activity: "general",
    });
    await db.insert(s.activitySessions).values([
      // Two sessions on one day for the same user and context are one row.
      session(a.id, at(dayTwo, "10:00", 30)),
      session(a.id, at(dayTwo, "11:00", 30)),
      session(a.id, at(dayOne, "10:00", 15)),
      session(b.id, at(dayTwo, "09:00", 120)),
      session(c.id, at(dayOne, "09:00", 45)),
    ]);
    const rows = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users);
    return Object.fromEntries(rows.map((row) => [row.id, row.name || row.email]));
  });
  await page.goto("/#/sales/time-tracking?view=by-date");
  const table = page.getByRole("region", { name: "Time by date" }).or(page.locator("section.panel", { has: page.getByRole("heading", { name: "Time by date" }) })).first();
  // Only the seeded people's rows: the signed-in Admin's own browser time on
  // this page is tracked too and may show up as a row for today.
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rows = table.locator("tbody tr").filter({ hasText: new RegExp([a, b, c].map((user) => escape(names[user.id])).join("|")) });
  await expect(rows).toHaveCount(4);
  // One row per day/user/context with summed hours, newest day first.
  // The day shows in the shared date format.
  const [shownOne, shownTwo] = [formatBusinessDate(dayOne), formatBusinessDate(dayTwo)];
  await expect(rows.first()).toContainText(shownTwo);
  await expect(table.locator("tbody tr", { hasText: names[a.id] }).filter({ hasText: shownTwo })).toContainText("1.00");
  await expect(rows.last()).toContainText(shownOne);
  // Re-sorts by a header: longest or shortest first, whichever way it starts.
  await table.getByRole("button", { name: "Hours" }).click();
  await expect.poll(async () => [await rows.first().textContent(), await rows.last().textContent()]
    .map((text) => (text ?? "").match(/\d+\.\d\d/)?.[0]).sort()).toEqual(["0.25", "2.00"]);

  // Two users show only their time; Select all brings everyone back.
  const users = page.getByTestId("time-report-users");
  await choose(users, [names[a.id], names[b.id]]);
  await expect(rows).toHaveCount(3);
  await expect(table.locator("tbody tr", { hasText: names[c.id] })).toHaveCount(0);
  await expect(page).toHaveURL(/users=/);
  await page.reload();
  await expect(rows).toHaveCount(3);
  await choose(users, { label: "Select all" });
  await expect(rows).toHaveCount(4);
  await expect(page).not.toHaveURL(/users=/);
});
