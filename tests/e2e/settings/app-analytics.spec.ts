import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb, collectUsage } from "../database";
import { answerDialog } from "../dialog";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import { businessToday } from "../../../shared/time";
import { personCode, reportPeople, seedReport, weeksBefore } from "../../fixtures/app-usage-report";

// Company settings › App analytics on the real Worker, with the invented report week
// moved to the latest Friday and coded with the browser Worker's key
// (tests/e2e/wrangler.jsonc). The exact figures are checked in the database
// tests; here the page shows them in the right places.
const KEY = "browser-test-usage-key";
const panel = (page: Page) => page.locator("#record-panel");
const tile = (page: Page, label: string) => panel(page).locator(".kpi-card").filter({ hasText: label });
const card = (page: Page, title: string) => page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });

async function openAnalytics(page: Page) {
  const report = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/app-usage/report" && response.ok());
  await page.goto("/#/company-settings/analytics");
  await report;
}

test.beforeEach(async () => {
  await collectUsage();
  await browserDb((db) => seedReport(db, { weeks: weeksBefore(businessToday()), secret: KEY }));
});

test("an Admin sees App analytics with its tag, figures, journey, automation candidates and workflows, and no one's name or code", async ({ page }) => {
  await page.goto("/#/company-settings/company");
  await page.getByRole("navigation", { name: "Company settings pages" }).getByRole("link", { name: "App analytics" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/analytics$/);
  await expect(page.getByRole("heading", { name: "App analytics", level: 1 })).toBeVisible();
  const intro = page.locator(".analytics-intro");
  await expect(intro.locator(".pill")).toHaveText("Admins only");
  await expect(intro).toContainText("Counts and timings only. People appear as numbered codes; no names, note text, typing or audio is collected.");
  await expect(page.getByRole("combobox", { name: "Dates" })).toHaveText(/Last 30 days/);
  await expect(page.getByRole("combobox", { name: "Role" })).toHaveText(/All roles/);

  // Four tiles, each with its figure and a line in words.
  await expect(panel(page).locator(".kpi-card")).toHaveCount(4);
  await expect(tile(page, "Active time per booked job").locator("strong")).toHaveText(/^\d+(\.\d)? (s|min|h)$/);
  await expect(tile(page, "Active time per booked job").locator(".kpi-bottom"))
    .toHaveText(/(less|more) than the range before|Same as the range before|No earlier range to compare/);
  await expect(tile(page, "Clicks per booked job").locator("strong")).toHaveText(/^\d+(\.\d)?$/);
  await expect(tile(page, "Clicks per booked job").locator(".kpi-bottom"))
    .toHaveText(/(fewer|more) clicks than the range before|Same as the range before|No earlier range to compare/);
  await expect(tile(page, "Inquiry to first response").locator("strong")).toHaveText(/^\d+(\.\d+)? h$/);
  await expect(tile(page, "Inquiry to first response").locator(".kpi-bottom")).toHaveText("Median, in working hours (Mon–Fri, 9 AM–5 PM)");
  await expect(tile(page, "Errors shown to staff").locator("strong")).toHaveText(/^\d+$/);
  await expect(tile(page, "Errors shown to staff").locator(".kpi-bottom")).toHaveText("3 on Mark proposal sent");

  // Five steps, each with the leads that reached it.
  const steps = panel(page).locator(".analytics-journey > li");
  await expect(steps).toHaveCount(5);
  await expect(steps.locator(".analytics-journey__step")).toHaveText(["Inquiry", "First response", "Proposal sent", "Closing", "Closed"]);
  for (const step of await steps.all()) await expect(step.locator("strong")).toHaveText(/^\d+( · \d+(\.\d+)? (h|d))?$/);

  const automation = card(page, "Repeated by hand: automation candidates");
  await expect(automation.getByRole("columnheader")).toHaveText(["Sequence", "Times", "Median time", "Total"]);
  await expect(automation.getByRole("row").nth(1).getByRole("cell")).toHaveText(["Proposal sent → Task created", "12 of 17", "7 min", "1.3 h"]);

  const workflows = card(page, "Workflows");
  await expect(workflows.getByRole("columnheader"))
    .toHaveText(["Workflow", "Completed", "Abandoned", "Median active time", "Median clicks", "Repeated steps", "Errors"]);
  const rows = workflows.getByRole("row");
  await expect(rows).toHaveCount(5);
  // The invented week's Thursday has twelve runs that open a BEO and then
  // staffing and save neither. An open run counts as abandoned once it is a
  // week old, so those two counts depend on the day the test runs.
  for (const [name, completed, abandoned] of [
    ["Qualify an inquiry", "2", "1"],
    ["Build and send a proposal", "3", "0"],
    ["Prepare a BEO", "3", /^\d+$/],
    ["Staff an event", "3", /^\d+$/],
  ]) {
    const cells = rows.filter({ hasText: name }).getByRole("cell");
    await expect(cells).toHaveCount(7);
    await expect(cells.nth(1)).toHaveText(completed);
    await expect(cells.nth(2)).toHaveText(abandoned);
  }

  // No one's name and no person code anywhere on the page.
  const text = await panel(page).innerText();
  for (const person of Object.keys(reportPeople) as (keyof typeof reportPeople)[]) {
    expect(text).not.toContain(reportPeople[person].name);
    expect(text).not.toContain(await personCode(person));
  }
  for (const user of seedUsers) expect(text).not.toContain(user.name);
});

test("a role with too few people shows no figures", async ({ page }) => {
  await openAnalytics(page);
  await expect(tile(page, "Errors shown to staff").locator("strong")).toHaveText(/^\d+$/);
  const report = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/app-usage/report" && response.url().includes("role=staff"));
  await choose(page.getByRole("combobox", { name: "Role" }), "staff");
  await report;
  await expect(page.getByRole("status").filter({ hasText: "Not enough people to show this" })).toBeVisible();
  await expect(panel(page).locator(".kpi-card strong")).toHaveText(["—", "—", "—", "—"]);
  await expect(panel(page).locator(".analytics-journey")).toHaveCount(0);
  await expect(card(page, "Workflows").getByRole("table")).toHaveCount(0);
  await expect(card(page, "Repeated by hand: automation candidates").getByRole("table")).toHaveCount(0);
});

test("turning collection off asks first, then the page says it is off", async ({ page }) => {
  await openAnalytics(page);
  const collection = card(page, "Collection");
  await expect(collection).toContainText("On. Keeps 30 days of detail and 12 months of daily totals.");
  const toggle = collection.getByRole("switch");
  await expect(toggle).toBeChecked();

  // Keep collecting: nothing changes.
  await toggle.click();
  await answerDialog(page, "Cancel");
  await expect(toggle).toBeChecked();

  const saved = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/app-usage/collection" && response.ok());
  await toggle.click();
  await expect(page.getByRole("alertdialog")).toContainText("Turn off collection?");
  await answerDialog(page, "Turn off");
  expect(await (await saved).json()).toMatchObject({ enabled: false, collecting: false });
  await expect(toggle).not.toBeChecked();
  await expect(collection).toContainText("Off.");
  await expect(page.getByRole("status").filter({ hasText: "Collection is off. Nothing new is counted." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Collection is off. Nothing new is counted." })).toBeVisible();
  await expect(card(page, "Collection").getByRole("switch")).not.toBeChecked();
});

test("a Sales Manager has no App analytics tab, and its address shows no access", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const manager = seedUsers.find((user) => user.role === "sales_manager")!;
    await mockBrowserAuth(page, { userId: manager.id });
    await page.goto("/#/company-settings/templates");
    await expect(page.getByRole("heading", { name: "Templates", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "App analytics" })).toHaveCount(0);
    await page.goto("/#/company-settings/analytics");
    await expect(page.getByTestId("no-access")).toContainText("You don't have access to App analytics.");
    await expect(page.locator(".kpi-card")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("App analytics fits at 1280×800 with the editor open and at 390 px without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openAnalytics(page);
  await expect(panel(page).locator(".kpi-card")).toHaveCount(4);
  await startEditing(page);
  await expectNoCrowding(page.locator(".analytics-filters"));
  await expectNoCrowding(panel(page).locator(".analytics-tiles"));
  await expectNoCrowding(card(page, "Collection"));
  await expectNoCrowdingInRow(page.getByRole("navigation", { name: "Company settings pages" }));

  await cancelEditing(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const report = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/app-usage/report" && response.ok());
  await page.reload();
  await report;
  await expect(page.locator(".analytics-journey > li")).toHaveCount(5);
  // Tiles two by two, tables as one card per row.
  const tiles = await panel(page).locator(".kpi-card").evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().top)));
  expect(tiles[0]).toBe(tiles[1]);
  expect(tiles[2]).toBeGreaterThan(tiles[0]);
  expect(tiles[2]).toBe(tiles[3]);
  await expect(card(page, "Workflows").locator(".analytics-card")).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
