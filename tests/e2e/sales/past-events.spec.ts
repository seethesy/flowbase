import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords, type SeedEvent } from "../database";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";

// Sales › Past Events on the real Worker and database: events
// dated before today that were booked (Preparation or Finished) are Past, the
// rest (still Pending, or Canceled) are Lost, newest first; today's and later
// events are in neither.

const today = () => utcToBusinessTime(new Date()).date;
const event = (n: number, title: string, days: number, status: SeedEvent["status"]) => ({
  ...fallGala(),
  id: `e0000000-0000-4000-8000-00000000034${n}`,
  title,
  date: addLocalDays(today(), days),
  status,
});

test("Past Events splits past events into Past and Lost, newest first", async ({ page }) => {
  await seedRecords({
    clients: [juniper()],
    events: [
      event(1, "Older finished", -30, "finished"),
      event(2, "Newer closed", -3, "preparation"),
      event(3, "Never closed", -10, "pending"),
      event(4, "Marked lost", -5, "canceled"),
      event(5, "Upcoming closed", 4, "preparation"),
    ],
  });
  await page.goto("/#/sales/past-events");
  // Each title is an event bubble (a link to the event).
  // One tab row (Sales'); Past or Lost is the Show filter.
  await expect(page.getByRole("tab", { name: /^(Past|Lost)$/ })).toHaveCount(0);
  const show = page.getByRole("combobox", { name: "Show", exact: true });
  await expect(show).toHaveText(/Past/);
  const titles = page.locator("tbody tr").getByRole("link", { name: /^(Older finished|Newer closed|Never closed|Marked lost|Upcoming closed)$/ });
  await expect(titles).toHaveText(["Newer closed", "Older finished"]);

  await show.click();
  await page.getByRole("option", { name: "Lost", exact: true }).click();
  await expect(page).toHaveURL(/#\/sales\/past-events\?view=lost$/);
  await expect(titles).toHaveText(["Marked lost", "Never closed"]);
  // An event its lead canceled shows the Canceled pill and no status picker
  // (the lead brings it back); a Pending one keeps its picker.
  await expect(page.locator("tbody tr").filter({ hasText: "Marked lost" }).locator(".status-pill")).toHaveText("Canceled");
  await expect(page.getByRole("combobox", { name: "Status for Marked lost" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Status for Never closed" })).toBeVisible();
});

test("Network has Clients, Venues, Corporate and Industry", async ({ page }) => {
  await page.goto("/#/sales/network");
  await expect(page.getByRole("tablist").first().getByRole("tab")).toHaveText(["Clients", "Venues", "Corporate", "Industry"]);
  await page.getByRole("tab", { name: "Corporate" }).click();
  await expect(page).toHaveURL(/view=corporate$/);
  await expect(page.getByRole("heading", { name: "Corporate", level: 1 })).toBeVisible();
  // Marketing analytics joins them once it holds something (marketing-tabs.spec.ts).
  await page.goto("/#/sales/analytics");
  await expect(page.getByRole("tablist").first().getByRole("tab")).toHaveText(["Sales tracker", "Sales reports"]);
});
