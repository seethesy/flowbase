import type { Locator } from "@playwright/test";
import { test, databaseTest, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { choose } from "../dropdown";
import { blockTab, cancelEditing, saveAndExit, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openAs, personOf } from "../notes-card";
import { seedUsers } from "../../../worker/db/seed";

// What each role may do (Developer › Roles & Access, for a Software Engineer), who
// sees a card, and who gives a person a role, on the real Worker and database.
const rolesTab = "/#/developer/roles";
const staff = seedUsers.find((user) => user.role === "staff")!;
const salesManager = seedUsers.find((user) => user.role === "sales_manager")!;
// The Worker keeps the matrix in memory across scenarios, so each one that changes
// it puts the seeded rules back before it ends.

test.describe("a Software Engineer on Roles & Access", () => {
  test.use({ signInAs: "software_engineer" });

  test("removes Inventory from Staff, and the change applies", async ({ page, browser }) => {
    await page.goto(rolesTab);
    await expect(page.getByRole("heading", { name: "Areas", exact: true })).toBeVisible();
    // Admin and Software Engineer always have Write.
    for (const role of ["Admin", "Software Engineer"])
      await expect(page.getByLabel(`Inventory and Bar for ${role}: Write, locked`)).toBeVisible();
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

  test("creates, renames, assigns, removes and restores a role", async ({ page }) => {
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
    // Ten people a page: the search brings theirs up.
    await expect(page.getByLabel(/^Role for /).first()).toBeVisible();
    await page.getByRole("textbox", { name: "Search name or email…" }).fill(staff.name);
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
    const archivedRole = page.locator("section.panel", { has: page.getByRole("heading", { name: "Archived Roles" }) })
      .getByRole("listitem").filter({ hasText: "Event Lead" });
    await expect(archivedRole).toBeVisible();
    await archivedRole.getByRole("button", { name: "Restore Role" }).click();
    await expect(archivedRole).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Roles" }).getByRole("row", { name: /Event Lead/ })).toBeVisible();
  });

  test("fits at 1280×800 with the editor open, the Areas grid scrolling inside its card", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/company-settings/staff?tab=roles");
    await expect(page).toHaveURL(/#\/developer\/roles$/);
    await expect(page.locator(".fixed-page-header")).toContainText("Software Engineers Only");
    const cards = page.locator("#record-panel section.panel h2");
    await expect(cards).toHaveText(["Roles", "Archived Roles", "Areas"]);
    const [roles, archived, areas] = await Promise.all([0, 1, 2].map(async (at) => (await cards.nth(at).boundingBox())!));
    expect(archived.x).toBeGreaterThan(roles.x + roles.width);
    expect(Math.abs(archived.y - roles.y)).toBeLessThan(5);
    expect(areas.y).toBeGreaterThan(archived.y);

    // Scrolled to its last role, the area names still show and the page hasn't moved.
    const grid = page.getByRole("table", { name: "Area Permissions By Role" });
    const scroll = grid.locator("xpath=..");
    const last = grid.getByRole("columnheader", { name: "Software Engineer", exact: true });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 0.9 });
    const name = (await grid.getByRole("rowheader", { name: "Inventory and Bar", exact: true }).boundingBox())!;
    expect(name.x).toBeGreaterThanOrEqual((await scroll.boundingBox())!.x - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    await startEditing(page);
    for (const card of await cards.all()) await expect(card).toBeVisible();
    await expectNoCrowding(page.locator(".fixed-page-header"));
    // Built in, with nothing on it to rename or remove.
    const engineer = page.getByRole("table", { name: "Roles" }).getByRole("row", { name: /^Software Engineer Built-In/ });
    await expect(engineer.getByRole("button")).toHaveCount(0);
    await expectNoCrowding(page.getByRole("table", { name: "Roles" }).getByRole("row", { name: /^Staff Built-In/ }));
    await cancelEditing(page);
  });
});

test("live editing hides a Dashboard card from a role, and shows it again", async ({ page, browser }) => {
  // Each change is a pass in the editor: the card's Visibility tab, then Save.
  const showWorkingStaff = async (shown: boolean) => {
    await page.goto("/#/");
    await startEditing(page);
    const visibility = await blockTab(page, "Working Staff", "Visibility");
    await visibility.getByRole("checkbox", { name: "Sales Manager" }).setChecked(shown);
    await saveAndExit(page);
  };
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesManager.id });
  await showWorkingStaff(false);
  await other.goto("/#/");
  await expect(other.getByRole("heading", { name: /^My Tasks/ })).toBeVisible();
  await expect(other.getByRole("heading", { name: /^Working Staff/ })).toHaveCount(0);
  // Everyone else still sees it.
  await expect(page.getByRole("heading", { name: /^Working Staff/ })).toBeVisible();

  await showWorkingStaff(true);
  await other.reload();
  await expect(other.getByRole("heading", { name: /^Working Staff/ })).toBeVisible();
  await context.close();
});

// A Sales Manager's only Company settings page is Company › Templates, for the
// clients' email templates; Staff, Setup and Developer's pages are not there,
// even by their address.
databaseTest("a Sales Manager's Company settings is Templates alone", async ({ page }) => {
  await mockBrowserAuth(page, { userId: salesManager.id });
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [path, message] of [
    [rolesTab, "You don't have access to Developer."],
    ["/#/company-settings/connections?tab=usage", "You don't have access to Developer."],
    ["/#/settings/collector", "You don't have access to Developer."],
    ["/#/company-settings/imports", "You don't have access to Developer."],
    ["/#/company-settings/navigation", "You don't have access to Developer."],
    ["/#/company-settings/lists", "You don't have access to this part of Company Settings."],
    ["/#/company-settings/company?tab=defaults", "You don't have access to this part of Company Settings."],
  ]) {
    await page.goto(path);
    await expect(page.getByTestId("no-access")).toContainText(message);
    for (const name of ["Roles", "Areas", "Navigation", "Collector Health", "Usage", "Limits"])
      await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  }
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company Settings" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/company$/);
  await expect(page.getByRole("heading", { name: "Company", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Email Templates" })).toBeVisible();
  // One tab alone needs no row of tabs, and one page no row of sub-tabs.
  await expect(page.getByRole("navigation", { name: "Company Settings Pages" })).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "Sections" })).toHaveCount(0);
});

// Only a Software Engineer gives and takes the Software Engineer role; an Admin
// sees who has it, and nothing on those people's rows gives or takes access.
async function accessRow(page: Page, name: string) {
  await page.goto("/#/company-settings/staff");
  await page.getByRole("textbox", { name: "Search name or email…" }).fill(name);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toBeVisible();
  return row;
}
const roleOptions = async (page: Page, picker: Locator) => {
  await picker.click();
  const names = await page.getByRole("listbox").last().getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  return names;
};

test("an Admin sees who is a Software Engineer and can't give, take or change it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const engineer = personOf("software_engineer");
  const row = await accessRow(page, engineer.name);
  await expect(row).toContainText("Software Engineer");
  await expect(row.getByRole("combobox")).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Deactivate" })).toHaveCount(0);
  const other = await accessRow(page, staff.name);
  expect(await roleOptions(page, other.getByRole("combobox", { name: `Role for ${staff.name}` }))).not.toContain("Software Engineer");
  await page.getByRole("button", { name: "Invite User", exact: true }).click();
  const invite = page.getByRole("dialog", { name: "Invite User" });
  expect(await roleOptions(page, invite.getByRole("combobox", { name: "Role" }))).not.toContain("Software Engineer");
});

databaseTest("a Software Engineer gives the role to someone and takes it back", async ({ browser }) => {
  const page = await openAs(browser, "software_engineer");
  try {
    const picker = (await accessRow(page, staff.name)).getByRole("combobox", { name: `Role for ${staff.name}` });
    await choose(picker, { label: "Software Engineer" });
    await expect(picker).toContainText("Software Engineer");
    await page.reload();
    const again = (await accessRow(page, staff.name)).getByRole("combobox", { name: `Role for ${staff.name}` });
    await expect(again).toContainText("Software Engineer");
    await choose(again, { label: "Staff" });
    await expect(again).toHaveText("Staff");
  } finally {
    await page.context().close();
  }
});
