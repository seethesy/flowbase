import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { editEvent, eventCard, eventHeader, saveEvent } from "../event-page";
import { openEventWithRecordCard } from "../settings/page-grid-helpers";
import { openSalespeople, pickSalespeople } from "../salespeople-picker";

// Roles and invites on the real Worker and database:
// - the Salespeople picker lists people by
//   role (Admin, Sales Manager, Salesperson, Marketing), not by their Events
//   level, so a Part Time Staff person is never offered and Marketing is.
// - Marketing, staffed on nothing, sees every event on
//   Events › Overview and opens it read-only, with no payments or clients.

const partTimer = seedUsers.find((user) => user.role === "part_time_staff")!;
const marketing = seedUsers.find((user) => user.role === "marketing")!;
const gala = () => ({ ...fallGala(), date: "2026-09-17", startTime: "17:00", endTime: "22:00" });

test("the Salespeople picker offers Marketing and never Part Time Staff, and saves", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await browserDb(async (db) => {
    await db.update(s.users).set({ name: "Robin Parks" }).where(eq(s.users.id, partTimer.id));
    await db.update(s.users).set({ name: "Dylan Marsh" }).where(eq(s.users.id, marketing.id));
  });
  // The salespeople are picked on a card an Admin added, in the page's one Edit.
  const people = await openEventWithRecordCard(page, gala().id, "People", ["assignedSalespersonId"]);
  await editEvent(page);
  const list = await openSalespeople(people);
  await expect(list.getByRole("option", { name: /Dylan Marsh/ })).toBeVisible();
  await expect(list.getByRole("option", { name: /Robin Parks/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pickSalespeople(people, ["Dylan Marsh"]);
  await expectNoCrowding(people);
  await saveEvent(page);
  await expect
    .poll(async () => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, gala().id))))[0].assignedSalespersonId)
    .toBe(marketing.id);
  await expect(people).toContainText("Dylan Marsh");
});

databaseTest("Marketing sees every event read-only, with no payments or clients", async ({ page }) => {
  // Marketing works none of these events.
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await mockBrowserAuth(page, { userId: marketing.id });
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(page.getByRole("heading", { name: "Events calendar", level: 1 })).toBeVisible();
  const chip = page.locator('.fc-daygrid-day[data-date="2026-09-17"] .calendar-event');
  await expect(chip).toContainText("Fall gala");
  await chip.click();
  await expect(page).toHaveURL(new RegExp(`#/events/${gala().id}$`));
  await expect(eventCard(page, "at-a-glance")).toBeVisible();
  // Read-only: no Edit (the page's one Edit, in its header), and no payment amounts.
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  for (const id of ["payments-total", "payments-balance", "financials-revenue"]) await expect(page.getByTestId(id)).toHaveCount(0);
  // No Clients, no Payment tab, no leads table.
  await page.goto("/#/sales/network?view=venues");
  await expect(page.getByRole("heading", { name: "Venues", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Clients" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Payment", exact: true })).toHaveCount(0);
});
