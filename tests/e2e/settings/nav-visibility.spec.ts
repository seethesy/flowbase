import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { startEditing, cancelEditing, saveAndExit } from "../live-edit";

// Which roles see each sidebar heading and tab, on the real Worker and
// database. Each scenario starts from an empty database: nothing hidden.
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;

const saveSettings = async (page: Page) => {
  await page.getByRole("region", { name: "Unsaved changes" }).getByRole("button", { name: "Save Permissions" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();
};
// Venues are on Network, a page of Sales without a tab.
const venuesCell = (page: Page) => page.getByLabel("Sales › Network for Part Time Staff", { exact: true });
const timeCell = (page: Page) => page.getByLabel("Sales › Time Tracking for Part Time Staff", { exact: true });

test("Admin hides Sales › Network and Time Tracking from Part-time Staff", async ({ page, browser }) => {
  await page.goto("/#/company-settings/staff?tab=navigation");
  const grid = page.getByRole("table", { name: "Navigation By Role" });
  // Admin's column can be changed: it hides things from Admin's normal view
  // only.
  await expect(grid.getByLabel("Sales for Admin", { exact: true })).toBeChecked();
  await expect(grid.getByLabel("Sales for Admin", { exact: true })).toBeEnabled();
  // A tab the role can't open anyway is disabled with the reason.
  const leadsCell = grid.getByLabel("Sales › Leads for Part Time Staff", { exact: true });
  await expect(leadsCell).toBeDisabled();
  await expect(grid.getByRole("row").filter({ has: page.getByLabel("Sales › Leads for Part Time Staff", { exact: true }) }))
    .toContainText("No access to Leads");

  await venuesCell(page).uncheck();
  await grid.getByLabel("Sales › Time Tracking for Part Time Staff", { exact: true }).uncheck();
  await saveSettings(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: partTime.id });
  await other.goto("/#/events/overview");
  const sidebar = other.getByRole("navigation", { name: "Main" });
  await expect(sidebar.getByRole("link", { name: "Events" })).toBeVisible();
  // Time Tracking was their only Sales tab, so the heading goes with it.
  await expect(sidebar.getByRole("link", { name: "Sales" })).toHaveCount(0);

  // A direct link to a hidden page.
  await other.goto("/#/sales/network?view=venues");
  await expect(other.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
  await expect(other.getByRole("navigation", { name: "Breadcrumb" })).not.toContainText("Venues");
  await expect(other.getByRole("navigation", { name: "Breadcrumb" })).not.toContainText("Network");
  await expect(other.getByRole("navigation", { name: "Sales pages" })).toHaveCount(0);
  await other.getByRole("link", { name: "Go to Your First Page" }).click();
  await expect(other).toHaveURL(/#\/$/);
  await other.goto("/#/sales/time-tracking");
  await expect(other.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
  // The API still answers by area permissions: tests/db/settings/permissions.test.ts.
  await context.close();

  // Admin still sees everything.
  await page.goto("/#/sales/network?view=venues");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sales" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toHaveCount(0);
});

test("the live-edit popover and the Settings grid show and save the same values", async ({ page }) => {
  await page.goto("/#/sales/overview");
  await startEditing(page);
  await page.getByRole("button", { name: "Who Sees Sales › Time Tracking" }).click();
  const popover = page.getByRole("dialog", { name: "Who Sees Sales › Time Tracking" });
  await expect(popover.getByRole("checkbox", { name: /^Admin/ })).toBeEnabled();
  await popover.getByRole("checkbox", { name: /^Part Time Staff/ }).uncheck();
  await saveAndExit(page);

  // The grid shows what the popover saved.
  await page.goto("/#/company-settings/staff?tab=navigation");
  await expect(timeCell(page)).not.toBeChecked();
  // And the popover shows what the grid saves.
  await timeCell(page).check();
  await saveSettings(page);
  await page.goto("/#/sales/overview");
  await startEditing(page);
  await page.getByRole("button", { name: "Who Sees Sales › Time Tracking" }).click();
  await expect(
    page.getByRole("dialog", { name: "Who Sees Sales › Time Tracking" }).getByRole("checkbox", { name: /^Part Time Staff/ }),
  ).toBeChecked();
  await cancelEditing(page);
});
