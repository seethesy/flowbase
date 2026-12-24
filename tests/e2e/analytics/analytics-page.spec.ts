import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { choose } from "../dropdown";
import { cancelEditing, saveAndExit, startEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { boxOf, halfWidthAndMove, viewBlock, viewGrid } from "../settings/page-grid-helpers";
import { seedUsers } from "../../../worker/db/seed";

// The Analytics heading: its tabs by role, the Period and Event Type that stay
// chosen across them, in the address, and its reports as blocks of the page.
const as = (role: (typeof seedUsers)[number]["role"]) => seedUsers.find((user) => user.role === role)!.id;
const entry = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Analytics", exact: true });
const tabRow = (page: Page) => page.getByRole("navigation", { name: "Analytics pages" });
const tabs = (page: Page) => tabRow(page).getByRole("link");
const filters = (page: Page) => page.getByRole("group", { name: "Filters for every report" });
const period = (page: Page) => filters(page).getByRole("combobox", { name: "Period" });
const eventType = (page: Page) => filters(page).getByRole("combobox", { name: "Event Type" });
const clear = (page: Page) => filters(page).getByRole("button", { name: "Clear Filters" });
// Overview's reports: the scorecard, which is several cards, and two of one card.
const scorecard = (page: Page) => page.locator(".scorecard");
const report = (page: Page, name: string) => page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
const pageFitsAcross = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function chooseAprilWeddings(page: Page) {
  await choose(period(page), { label: "Custom Range" });
  await filters(page).getByLabel("From", { exact: true }).fill("2026-04-01");
  await filters(page).getByLabel("To", { exact: true }).fill("2026-04-30");
  await choose(eventType(page), ["Wedding"]);
}
async function expectAprilWeddings(page: Page) {
  await expect(period(page)).toHaveText("Custom Range");
  await expect(eventType(page)).toHaveText("Wedding");
  await expect(filters(page).getByLabel("From", { exact: true })).toHaveValue("2026-04-01");
  await expect(filters(page).getByLabel("To", { exact: true })).toHaveValue("2026-04-30");
  await expect(filters(page)).toContainText("April 2026 · Wedding");
}

test("April 2026 and Wedding chosen on Overview stay chosen on Sales, after a reload, and at a copied address", async ({ page, browser }) => {
  await page.goto("/#/analytics");
  await expect(page).toHaveURL(/#\/analytics\/overview$/);
  await expect(tabs(page)).toHaveText(["Overview", "Sales", "Profitability", "Clients & Venues", "Operations"]);
  await expect(period(page)).toHaveText("This Month");
  await chooseAprilWeddings(page);
  await expectAprilWeddings(page);
  await tabs(page).filter({ hasText: "Sales" }).click();
  await expect(page.getByRole("heading", { name: "Sales", level: 1 })).toBeVisible();
  await expectAprilWeddings(page);
  await page.reload();
  await expectAprilWeddings(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: as("sales_manager") });
  await other.goto(page.url());
  await expect(other.getByRole("heading", { name: "Sales", level: 1 })).toBeVisible();
  await expectAprilWeddings(other);
  await context.close();
});

test("Clear Filters returns to this month and every event type", async ({ page }) => {
  await page.goto("/#/analytics/overview?period=last-month&type=Wedding&type=Corporate");
  await expect(period(page)).toHaveText("Last Month");
  await expect(eventType(page)).toHaveText("2 Event Types");
  await clear(page).click();
  await expect(period(page)).toHaveText("This Month");
  await expect(eventType(page)).toHaveText("All Event Types");
  await expect(page).toHaveURL(/#\/analytics\/overview$/);
  await expect(clear(page)).toHaveCount(0);
});

test("a tab with no reports yet says what will be there", async ({ page }) => {
  for (const [tab, words] of [
    ["sales", "Booking rates, reply times and lead times will appear here."],
    ["profitability", "Event profit, profit per guest and pricing will appear here."],
    ["clients-venues", "Client value, venues, referral partners and vendor prices will appear here."],
    ["operations", "Time saved, admin time and automations will appear here."],
  ]) {
    await page.goto(`/#/analytics/${tab}`);
    await expect(page.getByText(words)).toBeVisible();
  }
});

test("Overview has the scorecard across the page, and Revenue Forecast beside Cash Flow under it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/analytics/overview");
  await expect(scorecard(page)).toBeVisible();
  for (const name of ["Revenue Forecast", "Cash Flow"]) await expect(report(page, name)).toBeVisible();
  // Read together again until every card has its answer and its place.
  await expect(async () => {
    const [first, forecast, cash] = await Promise.all(["scorecard", "forecast", "cash-flow"].map((id) => boxOf(viewBlock(page, "analytics.overview", id))));
    expect(forecast.y).toBeGreaterThanOrEqual(first.y + first.height);
    expect(Math.abs(forecast.y - cash.y)).toBeLessThanOrEqual(1);
    expect(cash.x).toBeGreaterThanOrEqual(forecast.x + forecast.width);
    expect(first.width).toBeGreaterThan(forecast.width + cash.width - 1);
  }).toPass({ timeout: 10_000 });
});

test("an Admin moves a report on Overview, and it stays there after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/analytics/overview");
  await expect(scorecard(page)).toBeVisible();
  await startEditing(page);
  await halfWidthAndMove(page, "analytics.overview", "Scorecard");
  await saveAndExit(page);
  await page.reload();
  // The page starts as its code lays it out, until the saved layout is in.
  await expect(async () => {
    const [grid, moved] = [await boxOf(viewGrid(page, "analytics.overview")), await boxOf(viewBlock(page, "analytics.overview", "scorecard"))];
    expect(moved.x).toBeGreaterThan(grid.x + grid.width * 0.45);
    expect(moved.width).toBeLessThan(grid.width * 0.55);
  }).toPass({ timeout: 10_000 });
});

test("every tab and filter works from the keyboard", async ({ page }) => {
  await page.goto("/#/analytics/overview");
  await period(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(period(page)).toHaveText("Last Month");
  await expect(period(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(eventType(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("searchbox", { name: "Search options" })).toBeFocused();
  await page.keyboard.type("Wedd");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(eventType(page)).toHaveText("Wedding");
  await expect(eventType(page)).toBeFocused();
  await tabs(page).filter({ hasText: "Profitability" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Profitability", level: 1 })).toBeVisible();
  await expect(period(page)).toHaveText("Last Month");
  await clear(page).focus();
  await page.keyboard.press("Enter");
  await expect(period(page)).toHaveText("This Month");
  await expect(period(page)).toBeFocused();
});

test("on a phone only the tab row scrolls sideways, and every tab can be reached", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/analytics/overview");
  await chooseAprilWeddings(page);
  await expectAprilWeddings(page);
  expect(await pageFitsAcross(page)).toBe(true);
  await expectNoCrowding(filters(page));
  expect(await tabRow(page).evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true);
  for (const name of ["Operations", "Clients & Venues", "Profitability", "Sales"]) {
    await tabs(page).filter({ hasText: name }).click();
    const marked = tabRow(page).locator('a[aria-current="page"]');
    await expect(marked).toHaveText(name);
    await marked.scrollIntoViewIfNeeded();
    await expect(marked).toBeInViewport({ ratio: 0.99 });
    expect(await pageFitsAcross(page), name).toBe(true);
  }
});

test("Overview's tabs, filters and cards don't crowd at 1280×800, with the page editor open too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/analytics/overview");
  await chooseAprilWeddings(page);
  await expect(clear(page)).toBeVisible();
  const reports = [scorecard(page), report(page, "Revenue Forecast"), report(page, "Cash Flow")];
  await expect(scorecard(page)).toContainText("No finished events in April 2026.");
  await expectNoCrowding(filters(page));
  for (const each of reports) await expectNoCrowding(each);
  await startEditing(page);
  await expectNoCrowdingInRow(tabRow(page));
  await expectNoCrowding(filters(page));
  for (const each of reports) await expectNoCrowding(each);
  await cancelEditing(page);
});

databaseTest("a salesperson has the Sales tab only, for their own leads; another tab's address has no access", async ({ page }) => {
  await mockBrowserAuth(page, { userId: as("salesperson") });
  await page.goto("/#/");
  await entry(page).click();
  await expect(page).toHaveURL(/#\/analytics\/sales$/);
  await expect(tabs(page)).toHaveText(["Sales"]);
  await expect(page.getByText("Showing your leads.")).toBeVisible();
  await page.goto("/#/analytics/profitability");
  const refused = page.getByTestId("no-access");
  await expect(refused).toContainText("You don't have access to this part of Analytics.");
  await expect(filters(page)).toHaveCount(0);
  await refused.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/analytics\/sales$/);
});

databaseTest("kitchen staff have no Analytics heading, and no access at its address", async ({ page }) => {
  await mockBrowserAuth(page, { userId: as("kitchen_staff") });
  await page.goto("/#/analytics/overview");
  await expect(page.getByTestId("no-access")).toContainText("You don't have access to Analytics.");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen", exact: true })).toBeVisible();
  await expect(entry(page)).toHaveCount(0);
});
