import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { eq } from "drizzle-orm";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import { builtin, halfWidthAndMove, putLayout, row, rowsDoc } from "./page-grid-helpers";
import { saveAndExit, startEditing, phoneToggle, tool } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { chooseList, dragHandle } from "../lists";

// Company settings: a sidebar heading with one page per tab.
const companyTabs = ["Company", "Staff", "Compensation", "Lists", "Events", "Inventory", "Imports", "Templates", "History", "Navigation"];
const tabRow = (page: Page) => page.getByRole("navigation", { name: "Company Settings Pages" });
const tab = (page: Page, name: string) => tabRow(page).getByRole("link", { name, exact: true });

test("an Admin's Company settings tabs are in order, keep their URL and show only their own cards", async ({ page }) => {
  await page.goto("/#/tasks");
  const heading = page.getByRole("navigation", { name: "Main" }).getByRole("link").last();
  await expect(heading).toHaveText("Company Settings");
  await heading.click();
  await expect(page).toHaveURL(/#\/company-settings\/company$/);
  await expect(page.getByRole("heading", { name: "Business Settings", level: 1 })).toHaveCount(1);
  await expect(tabRow(page).getByRole("link")).toHaveText(companyTabs);
  const cards = page.locator("#record-panel section.panel h2");
  // Company's cards are sub-tabs, one card each.
  const sections = page.getByRole("tablist", { name: "Sections" });
  await expect(sections.getByRole("tab")).toHaveText(["Company", "Defaults", "SMS"]);
  await expect(cards).toHaveText(["Company Profile"]);
  for (const [name, card] of [["Defaults", "Defaults"], ["SMS", "SMS Settings"]]) {
    await sections.getByRole("tab", { name }).click();
    await expect(page).toHaveURL(new RegExp(`tab=${name.toLowerCase()}$`));
    await expect(cards).toHaveText([card]);
  }

  await tab(page, "Staff").click();
  await expect(page).toHaveURL(/#\/company-settings\/staff$/);
  // Users and Roles & permissions are cards here; on three
  // sub-tabs.
  await expect(sections.getByRole("tab")).toHaveText(["People", "Roles & Access", "Navigation"]);
  await expect(cards).toHaveText(["Invite a User", "Staff Access", "Time Tracking"]);
  await expect(page.getByRole("link", { name: "Staff Directory" })).toHaveCount(0);
  await sections.getByRole("tab", { name: "Roles & Access" }).click();
  await expect(page).toHaveURL(/company-settings\/staff\?tab=roles$/);
  await expect(cards).toHaveText(["Roles", "Areas", "Dashboard and Custom Cards"]);
  await sections.getByRole("tab", { name: "Navigation" }).click();
  await expect(cards).toHaveText(["Navigation"]);
  await page.goBack();
  await expect(sections.getByRole("tab", { name: "Roles & Access" })).toHaveAttribute("aria-selected", "true");

  // Each of Records' former cards is on exactly one tab.
  await tab(page, "Lists").click();
  await expect(page).toHaveURL(/#\/company-settings\/lists$/);
  await expect(cards).toHaveText(["Lists"]);
  await expect(page.getByRole("button", { name: "Fold Lists" })).toBeVisible();
  await tab(page, "Events").click();
  await expect(page).toHaveURL(/#\/company-settings\/events$/);
  await expect(cards).toHaveText(["Fields", "Event Cards", "Cost Categories"]);
  await tab(page, "Inventory").click();
  await page.reload();
  await expect(tab(page, "Inventory")).toHaveAttribute("aria-current", "page");
  await expect(cards).toHaveText(["Categories and Types", "Locations", "Per-Guest Ratio Defaults", "Pull List Buffer"]);
  const categories = await page.getByRole("heading", { name: "Categories and Types", exact: true }).boundingBox();
  const ratios = await page.getByRole("heading", { name: "Per-Guest Ratio Defaults", exact: true }).boundingBox();
  expect(ratios!.x).toBeGreaterThan(categories!.x + categories!.width);
  expect(Math.abs(ratios!.y - categories!.y)).toBeLessThan(5);
  await tab(page, "Imports").click();
  await expect(cards).toHaveText(["Imports", "Recent Imports"]);
  await expect(page.getByRole("heading", { name: "Heading", exact: true })).toHaveCount(0);

  await tab(page, "History").click();
  await expect(cards).toHaveText(["Deleted Records", "Archived Roles", "Recent Changes"]);
  await page.goBack();
  await expect(tab(page, "Imports")).toHaveAttribute("aria-current", "page");
});

test("old Settings addresses open the same page under Company settings", async ({ page }) => {
  await page.goto("/#/settings?view=templates");
  await expect(page).toHaveURL(/#\/company-settings\/templates$/);
  await expect(page.getByRole("heading", { name: "Templates", level: 1 })).toBeVisible();
  await page.goto("/#/settings?view=events&tab=automatic-tasks");
  await expect(page).toHaveURL(/#\/company-settings\/events\?tab=automatic-tasks$/);
  await expect(page.getByRole("tablist", { name: "Sections" }).getByRole("tab", { name: "Suggested Tasks" })).toHaveAttribute("aria-selected", "true");
});

test("old Records links open Lists, or the tab holding the card they name", async ({ page }) => {
  await page.goto("/#/settings?view=records");
  await expect(page).toHaveURL(/#\/company-settings\/lists$/);
  await expect(tab(page, "Lists")).toHaveAttribute("aria-current", "page");
  await page.goto("/#/settings?view=records&card=drink-packages");
  await expect(page).toHaveURL(/#\/kitchen\/packages$/);
  await expect(page.getByRole("heading", { name: "Drink Packages", exact: true })).toBeVisible();
  // The Lists hint links to Locations on Inventory.
  await page.goto("/#/company-settings/lists");
  await page.locator("#record-panel").getByRole("link", { name: "Locations", exact: true }).click();
  await expect(page).toHaveURL(/#\/company-settings\/inventory$/);
});

// Event Types' built-in Internal: last, with a lock and an ⓘ hint, and no
// handle, Rename or Archive.
test("Lists shows Event Types' Internal last and locked, with no handle, rename or archive", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/lists");
  await chooseList(page, "Event Types");
  const list = page.getByRole("list", { name: "Event Types" });
  const rows = list.getByRole("listitem");
  await expect(rows.last()).toContainText("Internal");
  const internal = rows.filter({ hasText: "Internal" });
  await expect(internal.locator(".lucide-lock")).toBeVisible();
  await expect(internal.getByRole("button", { name: "About Internal" })).toBeVisible();
  await internal.getByRole("button", { name: "About Internal" }).focus();
  await expect(page.getByRole("tooltip")).toHaveText("Built in. Choosing it makes an event internal.");
  await expect(internal.getByRole("button", { name: /^(Reorder|Rename|Archive|Delete) / })).toHaveCount(0);
  // The value above it can't move below it.
  await dragHandle(page, "Private").press("ArrowDown");
  await expect(rows.last()).toContainText("Internal");
  await expect(rows.nth(-2)).toContainText("Private");
  await startEditing(page);
  await expectNoCrowding(internal);
});

test("Lists, Events, Inventory and Imports fit at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const view of ["lists", "events", "inventory", "imports"]) {
    await page.goto(`/#/company-settings/${view}`);
    await startEditing(page);
    const panel = page.locator("#record-panel");
    await expect(panel.locator("section.panel").first()).toBeVisible();
    for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
    await expectNoCrowdingInRow(tabRow(page));
    await page.getByRole("toolbar", { name: "Page Editor" }).getByRole("button", { name: "Cancel", exact: true }).click();
  }
});

test("staff have no Company settings heading, and a company address shows no access", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const staff = seedUsers.find((user) => user.role === "staff")!;
    await mockBrowserAuth(page, { userId: staff.id });
    await page.goto("/#/settings?view=records");
    await expect(page.getByTestId("no-access")).toBeVisible();
    await expect(page.locator("#record-panel")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company Settings" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("at 390 px every Company settings tab can be reached", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/company-settings/company");
  await expect(tabRow(page).getByRole("link")).toHaveText(companyTabs);
  for (const name of companyTabs) {
    await tab(page, name).scrollIntoViewIfNeeded();
    await expect(tab(page, name)).toBeInViewport({ ratio: 1 });
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
  }
  // Only the row scrolls sideways, not the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("a Company settings page and its tabs fit at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company");
  await expect(page.getByRole("heading", { name: "Company Profile" })).toBeVisible();
  await startEditing(page);
  await expect(tabRow(page).getByRole("link")).toHaveCount(companyTabs.length);
  await expectNoCrowdingInRow(tabRow(page));
  await expectNoCrowding(page.locator(".fixed-page-header"));
});

test("moving a Company card saves only the Company layout", async ({ page }) => {
  await page.goto("/#/company-settings/staff");
  await startEditing(page);
  await (await phoneToggle(page, "Time Tracking")).click();
  await saveAndExit(page);
  const staffBefore = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "settings.staff")));
  expect(staffBefore).toHaveLength(1);

  await tab(page, "Company").click();
  await startEditing(page);
  await halfWidthAndMove(page, "settings.company", "Company");
  await saveAndExit(page);
  const company = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "settings.company")));
  const staffAfter = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "settings.staff")));
  expect(company).toHaveLength(1);
  expect(staffAfter[0].layout).toEqual(staffBefore[0].layout);
});

const section = (page: Page, name: string) => page.getByRole("tablist", { name: "Sections" }).getByRole("tab", { name, exact: true });

// Each Company sub-tab has its one Save.
test("Company profile, Defaults, SMS and My notifications each save on their own", async ({ page }) => {
  await page.goto("/#/company-settings/company");
  await page.getByLabel("Company Name *").fill("Example Catering");
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Save Company Profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  await section(page, "Defaults").click();
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Save Defaults" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Defaults saved." })).toBeVisible();
  // SMS settings save on their own.
  await section(page, "SMS").click();
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByLabel("Monthly SMS Cap").fill("321");
  await page.getByRole("button", { name: "Save SMS Settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SMS settings saved." })).toBeVisible();
  await page.goto("/#/settings");
  // My notifications has no Save: a tick saves itself.
  const overdue = page.getByRole("checkbox", { name: "Task Overdue Email" });
  await expect(overdue).not.toBeChecked();
  await overdue.click();
  await expect(overdue).toBeChecked();
  await expect(page.getByRole("status").filter({ hasText: "Task Overdue" })).toBeVisible();
  await expect(page.locator("#record-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(0);
  await page.goto("/#/company-settings/company");
  await expect(page.getByLabel("Company Name *")).toHaveValue("Example Catering");
  await page.goto("/#/company-settings/company?tab=sms");
  await expect(page.getByLabel("Monthly SMS Cap")).toHaveValue("321");
});

// Leaving a sub-tab with unsaved changes asks first; Keep editing
// stays with the draft, Discard opens the other sub-tab without saving.
test("leaving a Company sub-tab with unsaved changes asks first", async ({ page }) => {
  await page.goto("/#/company-settings/company?tab=sms");
  const cap = page.getByLabel("Monthly SMS Cap");
  const saved = await cap.inputValue();
  await cap.fill("77");
  await section(page, "Defaults").click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Discard your unsaved changes?");
  await ask.getByRole("button", { name: "Keep Editing" }).click();
  await expect(cap).toHaveValue("77");
  await expect(section(page, "SMS")).toHaveAttribute("aria-selected", "true");
  await section(page, "Defaults").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("button", { name: "Save Defaults" })).toBeVisible();
  await section(page, "SMS").click();
  await expect(page.getByLabel("Monthly SMS Cap")).toHaveValue(saved);
});

// People and Roles & access are under 2,000px with seeded data (the clearance
// kept below the page for the action bar doesn't count). Navigation grows with
// the sidebar, a row per heading and tab, so its rows stay compact instead. Every
// Company and Staff sub-tab fits at 1280×800 with the editor open.
test("Staff's sub-tabs stay compact and every Company and Staff sub-tab fits with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["company", "company?tab=defaults", "company?tab=sms",
    "staff", "staff?tab=roles", "staff?tab=navigation"]) {
    await page.goto(`/#/company-settings/${path}`);
    const panel = page.locator("#sub-panel");
    await expect(panel.locator("section.panel").first()).toBeVisible();
    // Measure the loaded content, not a first-load placeholder.
    await expect(panel.locator("[aria-busy='true'], .placeholder-body")).toHaveCount(0);
    // Navigation's table has a compact row for every tab and more.
    const navigation = path === "staff?tab=navigation";
    const table = panel.getByRole("table", { name: "Navigation By Role" });
    await expect(table).toBeVisible({ visible: navigation });
    const rows = await table.locator("tbody tr").evaluateAll((all) => all.map((row) => row.getBoundingClientRect().height));
    expect(rows.length > companyTabs.length, path).toBe(navigation);
    expect(Math.max(0, ...rows)).toBeLessThanOrEqual(22);
    // Staff's other two tabs fit in 2000 px.
    const height = await page.evaluate(() => document.documentElement.scrollHeight
      - parseFloat(getComputedStyle(document.querySelector(".app-main")!).paddingBottom));
    expect(path.startsWith("staff") && !navigation ? height : 0, path).toBeLessThan(2000);
    await startEditing(page);
    for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
    await expectNoCrowding(page.getByRole("tablist", { name: "Sections" }));
    await page.getByRole("toolbar", { name: "Page Editor" }).getByRole("button", { name: "Cancel", exact: true }).click();
  }
});

// ---- A saved layout never leaves a page blank ---------------------------------

test("a page whose saved layout hides every card offers Show All Cards, and the cards stay after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=defaults");
  const hidden = rowsDoc([row([10000], 3000)], [builtin("defaults", 0, 0, 1, 1, { hidden: true })]);
  expect((await putLayout(page, "settings.defaults", hidden)).status).toBe(200);
  await page.reload();
  const panel = page.locator("#sub-panel");
  await expect(panel.getByRole("heading", { name: "Every card on this page is hidden." })).toBeVisible();
  await expectNoCrowding(panel.locator(".empty-state"));
  await panel.getByRole("button", { name: "Show All Cards" }).click();
  await expect(panel.getByRole("heading", { name: "Defaults", exact: true })).toBeVisible();
  await page.reload();
  await expect(panel.getByLabel("Rental Buffer Days Before")).toBeVisible();
  await expect(page.getByText("Every card on this page is hidden.")).toHaveCount(0);
});

test("someone who can't edit layouts is told to ask an Admin when every card is hidden", async ({ page, browser }) => {
  await page.goto("/#/inventory/photos");
  const hidden = rowsDoc([row([5000, 5000], 3000)], ["filters", "gallery"].map((id, x) => builtin(id, x, 0, 1, 1, { hidden: true })));
  expect((await putLayout(page, "inventory.photos", hidden)).status).toBe(200);
  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    await mockBrowserAuth(other, { userId: seedUsers.find((user) => user.role === "salesperson")!.id });
    await other.goto("/#/inventory/photos");
    await expect(other.getByRole("heading", { name: "Nothing to show here. Ask an Admin to check this page's layout." })).toBeVisible();
    await expect(other.getByRole("button", { name: "Show All Cards" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("Defaults fits at 1280×800 with the editor open, and its only card can't be hidden or deleted", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=defaults");
  await expect(page.getByRole("button", { name: "Save Defaults" })).toBeVisible();
  await startEditing(page);
  const card = page.locator('[data-field-card="defaults"]');
  for (const label of ["Rental Buffer Days Before", "Payment Reminder Days", "Run of Show Guest Threshold"]) {
    const field = card.getByRole("spinbutton", { name: label });
    await field.scrollIntoViewIfNeeded();
    await expectNoCrowding(field.locator("xpath=ancestor::*[contains(@class,'form-field')][1]"));
  }
  const reason = "A page always shows at least one card, so its last one can't be hidden or deleted.";
  for (const action of ["Hide", "Delete"]) {
    const control = await tool(page, "Defaults", `${action} Defaults`);
    await expect(control).toBeDisabled();
    await expect(control).toHaveAttribute("title", reason);
  }
});
