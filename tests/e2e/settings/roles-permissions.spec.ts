import { test, databaseTest, expect, mockBrowserAuth } from "../auth-fixture";
import { choose } from "../dropdown";
import { seedUsers } from "../../../worker/db/seed";

// Roles & permissions, cards on Company settings › Staff's
// Roles & access sub-tab, on the real Worker and database.
const rolesTab = "/#/company-settings/staff?tab=roles";
const staff = seedUsers.find((user) => user.role === "staff")!;
const salesManager = seedUsers.find((user) => user.role === "sales_manager")!;
// The Worker keeps the matrix in memory across scenarios, so each one that changes
// it puts the seeded rules back before it ends.

test("an Admin removes Inventory from Staff, and the change applies", async ({ page, browser }) => {
  await page.goto(rolesTab);
  await expect(page.getByRole("heading", { name: "Areas", exact: true })).toBeVisible();
  // The Admin column is locked.
  await expect(page.getByLabel("Inventory and Bar for Admin: Write, locked")).toBeVisible();
  await expect(page.getByRole("region", { name: "Unsaved changes" })).toHaveCount(0);

  const cell = page.getByLabel("Inventory and Bar for Staff", { exact: true });
  await choose(cell, { label: "None" });
  const bar = page.getByRole("region", { name: "Unsaved changes" });
  await expect(bar).toBeVisible();
  // Discard puts the draft back.
  await bar.getByRole("button", { name: "Discard" }).click();
  await expect(bar).toHaveCount(0);
  await expect(cell).toContainText("Read");

  await choose(cell, { label: "None" });
  await bar.getByRole("button", { name: "Save Permissions" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();
  await expect(bar).toHaveCount(0);

  // Staff no longer have Inventory: the API refuses (403) and the page says so.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: staff.id });
  await other.goto("/#/inventory");
  await expect(other.getByRole("link", { name: "Inventory", exact: true })).toHaveCount(0);
  await context.close();

  // Put the seeded rules back for the next scenario.
  await choose(cell, { label: "Read" });
  await page.getByRole("button", { name: "Save Permissions" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();
});

test("hiding a dashboard card for a role hides it on their dashboard", async ({ page, browser }) => {
  await page.goto(rolesTab);
  await choose(page.getByLabel("Working Staff for Sales Manager", { exact: true }), { label: "Hidden" });
  await page.getByRole("button", { name: "Save Permissions" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesManager.id });
  await other.goto("/#/");
  await expect(other.getByRole("heading", { name: /^My Tasks/ })).toBeVisible();
  await expect(other.getByRole("heading", { name: /^Working Staff/ })).toHaveCount(0);
  await context.close();

  // Everyone else still sees it.
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: /^Working Staff/ })).toBeVisible();

  await page.goto(rolesTab);
  await choose(page.getByLabel("Working Staff for Sales Manager", { exact: true }), { label: "Visible" });
  await page.getByRole("button", { name: "Save Permissions" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();
});

// A Sales Manager's only Company settings tab is Templates, for the Clients
// email templates; Staff, Connections and the permissions cards are not there,
// even by their address.
databaseTest("a Sales Manager's Company settings is Templates alone", async ({ page }) => {
  await mockBrowserAuth(page, { userId: salesManager.id });
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of [rolesTab, "/#/company-settings/connections?tab=usage", "/#/settings/collector"]) {
    await page.goto(path);
    await expect(page.getByTestId("no-access")).toContainText("You don't have access to this part of Company Settings.");
    for (const name of ["Roles", "Areas", "Navigation", "Collector Health", "Usage", "Limits"])
      await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  }
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company Settings" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/templates$/);
  await expect(page.getByRole("heading", { name: "Templates", level: 1 })).toBeVisible();
  // One tab alone needs no row of tabs.
  await expect(page.getByRole("navigation", { name: "Company Settings Pages" })).toHaveCount(0);
});

test("an Admin creates, renames, assigns, removes and restores a role", async ({ page }) => {
  await page.goto(rolesTab);
  const roles = page.getByRole("table", { name: "Roles" });
  await expect(roles).toBeVisible();
  await expect(roles.getByRole("row", { name: /^Staff Built-In Staff / })).toBeVisible();
  await page.getByRole("button", { name: "Add Role" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Event Captain");
  await choose(page.getByLabel("Based on"), { label: "Staff" });
  await page.getByRole("button", { name: "Save Role" }).click();
  const row = roles.getByRole("row", { name: /Event Captain/ });
  await expect(row).toContainText("Staff");
  await expect(page.getByLabel("Inventory and Bar for Event Captain", { exact: true })).toContainText("Read");

  await row.getByRole("button", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Event Lead");
  await page.getByRole("button", { name: "Save Role" }).click();
  await expect(roles.getByRole("row", { name: /Event Lead/ })).toBeVisible();
  await expect(page.getByLabel("Inventory and Bar for Event Lead", { exact: true })).toBeVisible();

  await page.goto("/#/company-settings/staff");
  // Staff access shows ten people a page; a longer list is searched.
  const search = page.locator("section.panel", { hasText: "Staff Access" }).getByRole("textbox", { name: "Search", exact: true });
  await expect(page.getByLabel(/^Role for /).first()).toBeVisible();
  if (await search.count()) await search.fill(staff.name);
  await choose(page.getByLabel(`Role for ${staff.name}`), { label: "Event Lead" });
  await expect(page.getByLabel(`Role for ${staff.name}`)).toContainText("Event Lead");
  await page.goto(rolesTab);
  const assigned = page.getByRole("table", { name: "Roles" }).getByRole("row", { name: /Event Lead/ });
  await expect(assigned).toContainText("1 user");
  await assigned.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("listitem").and(page.getByText(staff.name, { exact: true }))).toBeVisible();
  await choose(page.getByLabel("Move to Role"), { label: "Staff" });
  await page.getByRole("button", { name: "Move and Remove" }).click();
  await expect(page.getByRole("table", { name: "Roles" }).getByRole("row", { name: /Event Lead/ })).toHaveCount(0);
  await page.goto("/#/company-settings/history");
  const archivedRole = page.locator("section.panel", { has: page.getByRole("heading", { name: "Archived Roles" }) })
    .getByRole("listitem").filter({ hasText: "Event Lead" });
  await expect(archivedRole).toBeVisible();
  await archivedRole.getByRole("button", { name: "Restore Role" }).click();
  await page.goto(rolesTab);
  await expect(page.getByRole("table", { name: "Roles" }).getByRole("row", { name: /Event Lead/ })).toBeVisible();
});
