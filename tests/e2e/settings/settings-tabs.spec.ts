import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { eq } from "drizzle-orm";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import { builtin, halfWidthAndMove, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { saveAndExit, startEditing, phoneToggle, tool } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { chooseList, dragHandle } from "../lists";

// Company settings: a sidebar heading with four tabs. Company and Setup hold
// several pages each, as sub-tabs.
const companyTabs = ["Company", "Staff", "Setup", "History"];
const tabRow = (page: Page) => page.getByRole("navigation", { name: "Company Settings Pages" });
const tab = (page: Page, name: string) => tabRow(page).getByRole("link", { name, exact: true });
const sections = (page: Page) => page.getByRole("tablist", { name: "Sections" });
const section = (page: Page, name: string) => sections(page).getByRole("tab", { name, exact: true });
const cardTitles = (page: Page) => page.locator("#record-panel section.panel h2");

test("an Admin's Company settings has four tabs, whose sub-tabs keep their address and show only their own cards", async ({ page }) => {
  await page.goto("/#/tasks");
  const heading = page.getByRole("navigation", { name: "Main" }).getByRole("link").last();
  await expect(heading).toHaveText("Company Settings");
  await heading.click();
  await expect(page).toHaveURL(/#\/company-settings\/company$/);
  await expect(page.getByRole("heading", { name: "Company", level: 1 })).toHaveCount(1);
  await expect(tabRow(page).getByRole("link")).toHaveText(companyTabs);
  const cards = cardTitles(page);
  await expect(sections(page).getByRole("tab")).toHaveText(["Company", "Defaults", "Text Messages", "Templates"]);
  await expect(cards).toHaveText(["Company Profile"]);
  for (const [name, address, card] of [["Defaults", "defaults", "Defaults"], ["Text Messages", "sms", "SMS Settings"]]) {
    await section(page, name).click();
    await expect(page).toHaveURL(new RegExp(`tab=${address}$`));
    await expect(cards).toHaveText([card]);
  }
  await expect(page.getByText("Monthly Text Limit")).toHaveCount(0);

  await tab(page, "Staff").click();
  await expect(page).toHaveURL(/#\/company-settings\/staff$/);
  // One page, so no row of sub-tabs: straight to the table.
  await expect(sections(page)).toHaveCount(0);
  await expect(cards).toHaveCount(0);
  await expect(page.locator("#record-panel").getByRole("table")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Staff Directory" })).toHaveCount(0);

  await tab(page, "Setup").click();
  await expect(page).toHaveURL(/#\/company-settings\/setup$/);
  await expect(sections(page).getByRole("tab")).toHaveText(["Lists", "Events", "Inventory", "Compensation"]);
  await expect(cards).toHaveText(["Lists"]);
  await expect(page.getByRole("button", { name: "Fold Lists" })).toBeVisible();
  await section(page, "Events").click();
  await expect(page).toHaveURL(/#\/company-settings\/setup\?tab=events$/);
  await expect(cards).toHaveText(["Fields", "Event Cards"]);
  await section(page, "Inventory").click();
  await expect(cards).toHaveText(["Categories and Types", "Locations", "Per-Guest Ratio Defaults", "Pull List Buffer"]);
  const categories = await page.getByRole("heading", { name: "Categories and Types", exact: true }).boundingBox();
  const ratios = await page.getByRole("heading", { name: "Per-Guest Ratio Defaults", exact: true }).boundingBox();
  expect(ratios!.x).toBeGreaterThan(categories!.x + categories!.width);
  expect(Math.abs(ratios!.y - categories!.y)).toBeLessThan(5);

  await tab(page, "History").click();
  await expect(sections(page)).toHaveCount(0);
  await expect(cards).toHaveText(["Deleted Records", "Recent Changes"]);
  await page.goBack();
  await expect(tab(page, "Setup")).toHaveAttribute("aria-current", "page");
  await expect(section(page, "Inventory")).toHaveAttribute("aria-selected", "true");
});

test("a reload stays on Setup › Events, and on the section open there", async ({ page }) => {
  await page.goto("/#/company-settings/setup");
  await section(page, "Events").click();
  await page.reload();
  await expect(page).toHaveURL(/#\/company-settings\/setup\?tab=events$/);
  await expect(section(page, "Events")).toHaveAttribute("aria-selected", "true");
  await expect(cardTitles(page)).toHaveText(["Fields", "Event Cards"]);
  await page.getByRole("radiogroup", { name: "Event Settings" }).getByRole("radio", { name: "Suggested Tasks" }).click();
  await page.reload();
  await expect(page).toHaveURL(/#\/company-settings\/setup\?tab=events&section=automatic-tasks$/);
  await expect(page.getByRole("radio", { name: "Suggested Tasks" })).toBeChecked();
  // Another sub-tab leaves the section behind.
  await section(page, "Lists").click();
  await expect(page).toHaveURL(/#\/company-settings\/setup$/);
});

test("Cost Categories is a list, and no card on Setup › Events", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=events");
  await expect(cardTitles(page)).toHaveText(["Fields", "Event Cards"]);
  await expect(page.locator("#record-panel").getByText("Cost Categories")).toHaveCount(0);
  await section(page, "Lists").click();
  await chooseList(page, "Cost Categories");
  await expect(page.getByRole("list", { name: "Cost Categories" }).getByRole("listitem").first()).toBeVisible();
});

test("old Settings addresses open the same page where it is now", async ({ page }) => {
  for (const [from, to, subTab] of [
    ["/settings?view=templates", "/company-settings/company?tab=templates", "Templates"],
    ["/company-settings/templates", "/company-settings/company?tab=templates", "Templates"],
    ["/settings?view=records", "/company-settings/setup?tab=lists", "Lists"],
    ["/company-settings/lists", "/company-settings/setup?tab=lists", "Lists"],
    ["/company-settings/inventory", "/company-settings/setup?tab=inventory", "Inventory"],
    ["/settings?view=events&tab=automatic-tasks", "/company-settings/setup?tab=events&section=automatic-tasks", "Events"],
  ]) {
    await page.goto(`/#${from}`);
    await expect.poll(() => new URL(page.url()).hash, from).toBe(`#${to}`);
    await expect(section(page, subTab), from).toHaveAttribute("aria-selected", "true");
  }
  await expect(page.getByRole("radio", { name: "Suggested Tasks" })).toBeChecked();
});

test("old links to a card open the page holding it", async ({ page }) => {
  await page.goto("/#/settings?view=records&card=drink-packages");
  await expect(page).toHaveURL(/#\/kitchen\/packages$/);
  await expect(page.getByRole("heading", { name: "Drink Packages", exact: true })).toBeVisible();
  // The Lists hint links to Locations on Inventory.
  await page.goto("/#/company-settings/setup?tab=lists");
  await page.locator("#record-panel").getByRole("link", { name: "Locations", exact: true }).click();
  await expect(page).toHaveURL(/#\/company-settings\/setup\?tab=inventory$/);
});

test("a layout saved for Inventory is the layout of Setup › Inventory", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=inventory");
  await expect(cardTitles(page)).toHaveText(["Categories and Types", "Locations", "Per-Guest Ratio Defaults", "Pull List Buffer"]);
  const saved = rowsDoc(Array.from({ length: 4 }, () => row([10000], 2000)),
    ["pull-list-buffer", "locations", "ratio-defaults", "categories"].map((id, index) => builtin(id, 0, index)));
  expect((await putLayout(page, "settings.inventory", saved)).status).toBe(200);
  await page.goto("/#/company-settings/inventory");
  await page.reload();
  await expect(page).toHaveURL(/#\/company-settings\/setup\?tab=inventory$/);
  const top = async (id: string) => (await viewBlock(page, "settings.inventory", id).boundingBox())!.y;
  await expect(viewBlock(page, "settings.inventory", "pull-list-buffer")).toBeVisible();
  expect(await top("pull-list-buffer")).toBeLessThan(await top("locations"));
  expect(await top("locations")).toBeLessThan(await top("categories"));
});

// Event Types' built-in Internal: last, with a lock and an ⓘ hint, and no
// handle, Rename or Archive.
test("Lists shows Event Types' Internal last and locked, with no handle, rename or archive", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=lists");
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

test("Setup's pages fit at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const view of ["lists", "events", "inventory", "compensation"]) {
    await page.goto(`/#/company-settings/setup?tab=${view}`);
    await startEditing(page);
    const panel = page.locator("#record-panel");
    await expect(panel.locator("section.panel").first()).toBeVisible();
    for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
    await expectNoCrowdingInRow(tabRow(page));
    await expectNoCrowding(sections(page));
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

test("at 390 px every Company settings tab and sub-tab can be reached", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/company-settings/company");
  await expect(tabRow(page).getByRole("link")).toHaveText(companyTabs);
  for (const name of companyTabs) {
    await tab(page, name).scrollIntoViewIfNeeded();
    await expect(tab(page, name)).toBeInViewport({ ratio: 1 });
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
  }
  for (const [name, subTabs] of [["Company", ["Company", "Defaults", "Text Messages", "Templates"]], ["Setup", ["Lists", "Events", "Inventory", "Compensation"]]] as const) {
    await tab(page, name).click();
    await expect(sections(page).getByRole("tab")).toHaveText([...subTabs]);
    for (const subTab of subTabs) {
      await section(page, subTab).scrollIntoViewIfNeeded();
      await expect(section(page, subTab)).toBeInViewport({ ratio: 1 });
      await section(page, subTab).click();
      await expect(section(page, subTab)).toHaveAttribute("aria-selected", "true");
      // Only the rows scroll sideways, not the page.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), subTab).toBeLessThanOrEqual(1);
    }
  }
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
  await (await phoneToggle(page, "Staff Access")).click();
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

// A notification that can also go out as a text.
const textWhen = (page: Page, name: string) => page.locator("#sub-panel").getByRole("checkbox", { name, exact: true });

// Each Company sub-tab has its one Save.
test("Company profile, Defaults, Text Messages and My notifications each save on their own", async ({ page }) => {
  await page.goto("/#/company-settings/company");
  await page.getByLabel("Company Name *").fill("Example Catering");
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Save Company Profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  await section(page, "Defaults").click();
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Save Defaults" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Defaults saved." })).toBeVisible();
  // Text messages save on their own.
  await section(page, "Text Messages").click();
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await expect(textWhen(page, "Task Assigned")).not.toBeChecked();
  await textWhen(page, "Task Assigned").click();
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
  await expect(textWhen(page, "Task Assigned")).toBeChecked();
});

// Leaving a sub-tab with unsaved changes asks first; Keep editing
// stays with the draft, Discard opens the other sub-tab without saving.
test("leaving a Company sub-tab with unsaved changes asks first", async ({ page }) => {
  await page.goto("/#/company-settings/company?tab=sms");
  const assigned = textWhen(page, "Task Assigned");
  await expect(assigned).not.toBeChecked();
  await assigned.click();
  await section(page, "Defaults").click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Discard your unsaved changes?");
  await ask.getByRole("button", { name: "Keep Editing" }).click();
  await expect(assigned).toBeChecked();
  await expect(section(page, "Text Messages")).toHaveAttribute("aria-selected", "true");
  await section(page, "Defaults").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("button", { name: "Save Defaults" })).toBeVisible();
  await section(page, "Text Messages").click();
  await expect(assigned).not.toBeChecked();
});

// Staff is under 2,000px with seeded data (the clearance kept below the page for
// the action bar doesn't count), and it and every Company sub-tab fit at 1280×800
// with the editor open.
test("Staff stays compact, and it and every Company sub-tab fit with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["company", "company?tab=defaults", "company?tab=sms", "company?tab=templates", "staff"]) {
    await page.goto(`/#/company-settings/${path}`);
    const panel = page.locator("#record-panel");
    await expect(panel.locator("section.panel").first()).toBeVisible();
    // Measure the loaded content, not a first-load placeholder.
    await expect(panel.locator("[aria-busy='true'], .placeholder-body")).toHaveCount(0);
    const height = await page.evaluate(() => document.documentElement.scrollHeight
      - parseFloat(getComputedStyle(document.querySelector(".app-main")!).paddingBottom));
    expect(path === "staff" ? height : 0, path).toBeLessThan(2000);
    await startEditing(page);
    for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
    await expectNoCrowding(path === "staff" ? page.locator(".fixed-page-header") : sections(page));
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
  for (const label of ["Rental Buffer Days Before", "Payment Reminder Days"]) {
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
