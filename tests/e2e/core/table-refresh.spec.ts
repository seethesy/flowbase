import { test, expect, type Page } from "../auth-fixture";
import { watchOnceLoaded } from "../loading";
import { choose } from "../dropdown";
import { chairs, fallGala, juniper, lead } from "../fixtures";
import { seedInventory, seedLeads, seedRecords } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// A table loading again (another sort, filter or search) keeps its
// rows on screen, dimmed under a thin bar at its top, with no placeholder;
// the placeholder shows only on a table's first load, and a sort of rows that are all
// loaded asks the server nothing.
test.use({ timezoneId: "America/Los_Angeles" });

// Counts every in-place placeholder or spinner that appears from now on, however briefly.
async function watchSpinners(page: Page) {
  await page.evaluate(() => {
    const seen = window as unknown as { spinners: number };
    seen.spinners = 0;
    new MutationObserver((changes) => {
      for (const change of changes)
        for (const node of change.addedNodes)
          if (node instanceof Element && (node.matches("[data-loading]") || node.querySelector("[data-loading]"))) seen.spinners += 1;
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { spinners: number }).spinners);
}

// Holds every matching API response until release() is called.
async function holdResponses(page: Page, pattern: string) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(pattern, async (route) => { await gate; await route.continue(); });
  return () => release();
}

const gala = () => ({ ...fallGala(), date: "2026-09-17", startTime: "17:00", endTime: "22:00" });
const brunch = () => ({ ...gala(), id: "e0000000-0000-4000-8000-0000000006f5", title: "Harvest brunch", date: "2026-09-24", status: "pending" as const });

test("Events: a sort keeps the rows and asks nothing; a filter dims them under the bar until the new rows arrive", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala(), brunch()] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const table = page.locator(".calendar-events-table");
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  const spinners = await watchOnceLoaded(page, watchSpinners);

  // The sort runs in the browser.
  const requests: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) requests.push(request.url()); });
  // The header's name gains the sort arrow.
  const eventHeader = table.getByRole("button", { name: /^Event( ↑| ↓)?$/ });
  await eventHeader.click();
  await expect(rows.first()).toContainText("Fall gala");
  await eventHeader.click();
  await expect(rows.first()).toContainText("Harvest brunch");
  await expect(rows).toHaveCount(2);
  expect(requests).toEqual([]);

  // A filter keeps the rows, dimmed, under the bar.
  const release = await holdResponses(page, "**/api/events?**");
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending"]);
  await page.keyboard.press("Escape");
  const card = table.locator(".table-card");
  await expect(card).toHaveAttribute("aria-busy", "true");
  await expect(card.locator("[data-refreshing]")).toBeVisible();
  // The table narrows the rows it has at once (the calendar filter); the
  // rest wait, dimmed, for the server's answer.
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Harvest brunch");
  await expect.poll(() => card.locator("tbody").evaluate((body) => Number(getComputedStyle(body).opacity))).toBeLessThan(1);
  release();
  await expect(card).not.toHaveAttribute("aria-busy");
  await expect(card.locator("[data-refreshing]")).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Harvest brunch");
  expect(await spinners()).toBe(0);
});

const chair = (index: number, overrides: Partial<ReturnType<typeof chairs>> = {}) =>
  ({ ...chairs(), id: `c0000000-0000-4000-8000-00000000063${index}`, code: `CH-63${index}`, name: `Chair ${index}`, ...overrides });

test("Inventory: the first visit shows the table placeholder; a filter keeps the rows until its empty answer arrives", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [chair(1), chair(2), chair(3)] });
  // The first load shows grey rows until the real ones arrive.
  const first = await holdResponses(page, "**/api/inventory/items?**");
  await page.goto("/#/inventory");
  await expect(page.locator(".table-card tbody.placeholder-body.placeholder--shown")).toBeVisible();
  first();
  const rows = page.locator(".table-card tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(page.locator(".table-card tbody.placeholder-body")).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Loading Records" })).toHaveCount(0);
  await page.unrouteAll();
  const spinners = await watchOnceLoaded(page, watchSpinners);

  // No chair is below par; the rows stay until the answer says so,
  // also with the editor open (1280×800, agents workflow §4.3).
  const release = await holdResponses(page, "**/api/inventory/items?**");
  await page.getByText("Below Par Only").click();
  const card = page.locator(".table-card");
  await expect(card).toHaveAttribute("aria-busy", "true");
  await expect(card.locator("[data-refreshing]")).toBeVisible();
  await expect(rows).toHaveCount(3);
  await startEditing(page);
  await expect(card.locator("[data-refreshing]")).toBeVisible();
  await expect(rows).toHaveCount(3);
  // The bar spans the card's top edge without covering a header control.
  const bar = (await card.locator("[data-refreshing]").boundingBox())!;
  const box = (await card.boundingBox())!;
  const header = (await card.locator("thead button").first().boundingBox())!;
  expect(Math.abs(bar.x - box.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(bar.width - box.width)).toBeLessThanOrEqual(2);
  expect(bar.y + bar.height).toBeLessThanOrEqual(header.y);
  await expectNoCrowding(card.locator("thead"));
  release();
  await expect(rows).toHaveCount(0);
  await expect(card).not.toHaveAttribute("aria-busy");
  expect(await spinners()).toBe(0);
});

test("Leads: every lead is loaded, so a sort asks nothing and keeps the rows", async ({ page }) => {
  await seedLeads([
    lead({ name: "Zed", source: "Bark", receivedAt: "2026-10-01T14:00:00.000Z" }),
    lead({ name: "Amy", source: "Referral", receivedAt: "2026-10-03T14:00:00.000Z" }),
  ]);
  await page.goto("/#/leads");
  const rows = page.locator(".lead-pipeline-table tbody tr");
  await expect(rows.first()).toContainText("Amy");
  const spinners = await watchOnceLoaded(page, watchSpinners);
  const requests: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/leads")) requests.push(request.url()); });
  const client = page.locator(".lead-pipeline-table").getByRole("button", { name: "Client" });
  await client.click();
  await expect(rows.first()).toContainText("Amy");
  await client.click();
  await expect(rows.first()).toContainText("Zed");
  await expect(page).toHaveURL(/sort=name&direction=desc/);
  expect(requests).toEqual([]);
  expect(await spinners()).toBe(0);
  // The sort in the address still applies after a reload.
  await page.reload();
  await expect(rows.first()).toContainText("Zed");
});
