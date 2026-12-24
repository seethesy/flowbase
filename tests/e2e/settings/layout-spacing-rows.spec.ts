import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { editRecord, saveRecord } from "../record-page";
import { vendors } from "../../../worker/db/schema";
import { editPage, saveAndExit, tool, blockTab, inspectorTab, selectElement, openPanel, styleSection } from "../live-edit";
// The one deleted item, restored from the Deleted panel.
async function restoreOnly(page: Page) {
  const panel = await openPanel(page, "Deleted");
  await expect(panel.getByRole("heading", { name: "Deleted (1)", exact: true }).first()).toBeVisible();
  await panel.getByRole("button", { name: /^Restore / }).click();
}

// Spacing in px, deletable required field boxes, and buttons, headings,
// toggles and filters as layout items.
const vendorId = "f0000000-0000-4000-8000-0000000000e6";
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const edit = (page: Page) => editPage(page).click();
const save = async (page: Page) => {
  await saveAndExit(page);
};
// A grid element (a card's box) deletes from its mini toolbar; a header item
// (a button, a heading) is selected first, then its own Delete.
async function remove(page: Page, name: string, header = false) {
  if (header) await selectElement(page, name.replace(/ header$/, " title"));
  const button = header ? page.getByRole("button", { name: `Delete ${name}`, exact: true }) : await tool(page, name, `Delete ${name}`);
  await button.click();
  await page.getByRole("dialog", { name: `Delete ${name}?`, exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
}
async function asUser(browser: import("@playwright/test").Browser, userId: string) {
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId });
  return { page: other, close: () => context.close() };
}

test("24px padding and a 16px left margin on a card, seen by everyone after reload", async ({ page, browser }) => {
  await page.goto("/#/sales/network?view=venues");
  await edit(page);
  // Spacing is in the Layout tab, with Custom and "Link sides".
  const style = await blockTab(page, "List", "Layout");
  await style.getByRole("button", { name: "Custom", exact: true }).click();
  await style.getByRole("spinbutton", { name: "Padding px" }).fill("24");
  await style.getByRole("checkbox", { name: "Link Sides" }).uncheck();
  await style.getByRole("spinbutton", { name: "Margin left px" }).fill("16");
  await save(page);
  const other = await asUser(browser, salesperson.id);
  await other.page.goto("/#/sales/network?view=venues");
  const block = other.page.locator('.page-grid[data-page-layout="venues.list"] > .grid-line > [data-block-id="list"]');
  await expect(block).toHaveCSS("margin-left", "16px");
  await expect(block).toHaveAttribute("style", /--layout-pad: min\(24px, 8vw\)/);
  await expect(block).toHaveClass(/layout-custom-padding/);
  await other.close();
});

// A vendor's Ordering facts, a record page's own field card.
test("a field box deletes and restores, and the record still saves without it", async ({ page }) => {
  await browserDb((db) => db.insert(vendors).values({ id: vendorId, name: "Imperio", type: "food_distributor", accountNumber: "SYN-204" }));
  await page.goto(`/#/vendors/${vendorId}`);
  await edit(page);
  await remove(page, "Account Number");
  await save(page);
  const card = page.locator('[data-field-card="vendor-facts"]');
  await expect(card.locator('[data-box-id]')).not.toHaveCount(0);
  await expect(card.getByText("Account Number", { exact: true })).toHaveCount(0);
  // Edit mode has no Account number input; saving keeps the value.
  await editRecord(page, "vendors.detail");
  await expect(card.getByRole("textbox", { name: "Account number", exact: true })).toHaveCount(0);
  await card.getByRole("textbox", { name: "Order cutoff", exact: true }).fill("Synthetic Tuesday noon");
  await saveRecord(page, "vendors.detail");
  await expect(card.getByText("Synthetic Tuesday noon", { exact: true })).toBeVisible();
  // Restore puts it back.
  await edit(page);
  await restoreOnly(page);
  await save(page);
  await expect(card.getByText("SYN-204", { exact: true })).toBeVisible();
});

// New event sits in the fixed page header, whose buttons can't be deleted
// (only the whole header hides), so it stays for everyone.
test("Events › Overview swaps the view switch, keeps the header's New event, then restores", async ({ page, browser }) => {
  await page.goto("/#/events/overview");
  await expect(page.getByRole("button", { name: "New Event", exact: true })).toBeVisible();
  await edit(page);
  await selectElement(page, "Month/Week/Day");
  await page.getByRole("button", { name: "Move Month/Week/Day Left", exact: true }).click();
  await save(page);
  // The saved layout can land after the first paint and redraw the toolbar, so
  // the order is read until it settles: switch left of the date controls is < 0.
  const switchSide = async (p: Page) => {
    const [view, nav] = await Promise.all([p.locator(".calendar-view-switch").boundingBox(), p.locator(".calendar-toolbar-nav").boundingBox()]);
    return view && nav ? Math.sign(view.x - nav.x) : NaN;
  };
  const other = await asUser(browser, salesperson.id);
  await other.page.goto("/#/events/overview");
  await expect(other.page.locator(".calendar-view-switch")).toBeVisible();
  await expect(other.page.getByRole("button", { name: "New Event", exact: true })).toBeVisible();
  await expect.poll(() => switchSide(other.page)).toBe(-1);
  await other.close();
  await edit(page);
  await selectElement(page, "Month/Week/Day");
  await page.getByRole("button", { name: "Move Month/Week/Day Right", exact: true }).click();
  await save(page);
  await page.reload();
  await expect.poll(() => switchSide(page)).toBe(1);
});

test("the Notes heading on an event page restyles and deletes", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await edit(page);
  await selectElement(page, "Notes title");
  await page.getByRole("button", { name: "Style Notes title", exact: true }).click();
  const style = await inspectorTab(page, "Style");
  await styleSection(style, "Text");
  await style.getByRole("button", { name: "Pick text color", exact: true }).click();
  await style.getByRole("button", { name: "Text Color: Blue" }).dispatchEvent("click");
  await save(page);
  await expect(page.locator(".layout-header-styled.layout-styled-text").getByRole("heading", { name: "Notes" })).toBeVisible();
  await edit(page);
  await remove(page, "Notes header", true);
  await save(page);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
});

test("a Leads filter moves and is removed from the bar", async ({ page }) => {
  await page.goto("/#/leads");
  await edit(page);
  // The bar's filters are in its inspector's Content tab.
  await selectElement(page, "Filter Bar");
  const filters = (await inspectorTab(page, "Content")).getByRole("group", { name: "Filters" });
  await filters.getByRole("button", { name: "Move Statuses filter Up" }).click();
  await filters.getByRole("button", { name: "Hide Sources Filter" }).click();
  await save(page);
  await page.reload();
  const slots = page.locator('[data-table-filters="leads.inbox.table"] [data-filter-id]');
  await expect(slots).toHaveCount(3);
  const ids = await slots.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-filter-id")));
  expect(ids).toEqual(["search", "statuses", "owners"]);
});
