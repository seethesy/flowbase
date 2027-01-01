import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { startEditing, cancelEditing, saveAndExit } from "../live-edit";

// Which roles see each sidebar heading and tab, set by a Software Engineer on the
// real Worker and database. Each scenario starts from an empty database: nothing
// hidden.
test.use({ signInAs: "software_engineer" });
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;

const openNavigation = async (page: Page) => {
  await page.goto("/#/developer/navigation");
  await expect(page.getByRole("list", { name: "Sidebar Headings" })).toBeVisible();
};
const saveNavigation = async (page: Page) => {
  await page.getByRole("button", { name: "Save Navigation" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Navigation saved." })).toBeVisible();
};
// Who sees one heading, tab or page without a tab: its roles, opened in its row.
const rolesOf = async (page: Page, label: string) => {
  await page.getByRole("button", { name: `Visible to: ${label}`, exact: true }).click();
  return page.getByRole("group", { name: `Visible to ${label}`, exact: true });
};

test("a Software Engineer hides Sales › Network and Time Tracking from Part-time Staff", async ({ page, browser }) => {
  // The address that chose it in a grid opens Navigation.
  await page.goto("/#/company-settings/staff?tab=navigation");
  await expect(page).toHaveURL(/#\/developer\/navigation$/);
  // Admin's own view can be changed: it hides things from Admin's normal view only.
  const admin = (await rolesOf(page, "Sales")).getByRole("checkbox", { name: /^Admin/ });
  await expect(admin).toBeChecked();
  await expect(admin).toBeEnabled();
  // A tab the role can't open anyway is disabled with the reason.
  const leads = await rolesOf(page, "Sales › Leads");
  await expect(leads.getByRole("checkbox", { name: /^Part Time Staff/ })).toBeDisabled();
  await expect(leads.getByRole("listitem").filter({ hasText: "Part Time Staff" })).toContainText("No access to Leads");

  // Venues are on Network, a page of Sales without a tab.
  for (const label of ["Sales › Network", "Sales › Time Tracking"])
    await (await rolesOf(page, label)).getByRole("checkbox", { name: /^Part Time Staff/ }).uncheck();
  await saveNavigation(page);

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
  await expect(other.getByRole("navigation", { name: "Sales Pages" })).toHaveCount(0);
  await other.getByRole("link", { name: "Go to Your First Page" }).click();
  await expect(other).toHaveURL(/#\/$/);
  await other.goto("/#/sales/time-tracking");
  await expect(other.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
  // The API still answers by area permissions: tests/db/settings/permissions.test.ts.
  await context.close();

  // The Software Engineer still sees everything.
  await page.goto("/#/sales/network?view=venues");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sales" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toHaveCount(0);
});

test("the live-edit popover and Navigation show and save the same values, and a hidden page can be shown again", async ({ page }) => {
  await page.goto("/#/sales/overview");
  await startEditing(page);
  await page.getByRole("button", { name: "Who Sees Sales › Time Tracking" }).click();
  const popover = page.getByRole("dialog", { name: "Who Sees Sales › Time Tracking" });
  await expect(popover.getByRole("checkbox", { name: /^Admin/ })).toBeEnabled();
  await popover.getByRole("checkbox", { name: /^Part Time Staff/ }).uncheck();
  await saveAndExit(page);

  // Navigation shows what the popover saved.
  await openNavigation(page);
  const staff = (await rolesOf(page, "Sales › Time Tracking")).getByRole("checkbox", { name: /^Part Time Staff/ });
  await expect(staff).not.toBeChecked();
  // And the popover shows what Navigation saves.
  await staff.check();
  await saveNavigation(page);
  await page.goto("/#/sales/overview");
  await startEditing(page);
  await page.getByRole("button", { name: "Who Sees Sales › Time Tracking" }).click();
  await expect(
    page.getByRole("dialog", { name: "Who Sees Sales › Time Tracking" }).getByRole("checkbox", { name: /^Part Time Staff/ }),
  ).toBeChecked();
  await cancelEditing(page);
});
