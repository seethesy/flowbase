import { test, expect, type Page } from "../auth-fixture";
import { choose, optionTexts } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import * as s from "../../../worker/db/schema";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { putLayout, row, rowsDoc, builtin } from "./page-grid-helpers";

// On the real Worker and database: every table's filters, search
// and saved views sit in one filter row inside the table's organizer.

// The page audit's 25 pages with a filter bar or search that sat outside its table.
const auditPages = [
  "/#/inventory", "/#/kitchen/ingredients", "/#/inventory/bar", "/#/inventory/order", "/#/vendors",
  "/#/recipes", "/#/recipes/client", "/#/kitchen/menus", "/#/proposals", "/#/sales/pricing",
  "/#/leads", "/#/sales/pipeline", "/#/leads/dashboard", "/#/sales/network", "/#/sales/network?view=venues",
  "/#/beos", "/#/events/beos", "/#/production", "/#/sales/time-tracking", "/#/staffing/payroll",
  "/#/events/overview", "/#/documents", "/#/documents/templates", "/#/tasks/all", "/#/staff",
];

// What sits outside a table's organizer: a filter row that isn't in a page
// block (its data-block names the block), or a filter bar or search box that
// isn't in a filter row. A table's own Search box sits in its
// header bar, right above the table: inside the organizer on a page with a
// layout, in the table's own bar on a page laid out by its code (Payroll).
const loose = (page: Page) =>
  page.locator("#main-content").evaluate((main) => [
    ...[...main.querySelectorAll(".filter-row:not([data-block])")].map((row) => `filter row ${row.getAttribute("data-filter-row")}`),
    ...[...main.querySelectorAll(".filter-bar, .layout-filter-row, .search-input, input[type=search], [role=searchbox]")]
      .filter((element) => !element.closest(".filter-row"))
      .filter((element) => !(element.matches(".table-search") && element.closest(".layout-table-bar")))
      .map((element) => element.className || element.getAttribute("aria-label") || element.tagName),
  ]);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("none of the 25 audit pages has a filter bar or search outside its table's organizer", async ({ page }) => {
  test.setTimeout(180_000);
  for (const path of auditPages) {
    await page.goto(path);
    await expect(page.locator("#main-content .filter-row").first(), path).toBeVisible();
    expect(await loose(page), path).toEqual([]);
  }
});

test("folding the organizer hides its filters too", async ({ page }) => {
  await page.goto("/#/sales/time-tracking?view=by-date");
  const doc = rowsDoc([row([10000], 3000)], [builtin("by-date", 0, 0, 1, 1, { fold: { allowed: true, start: "open", stamp: "s1" } })]);
  expect((await putLayout(page, "reports.time", doc)).status).toBe(200);
  await page.reload();
  const block = page.locator('.page-grid[data-page-layout="reports.time"] [data-block-id="by-date"]');
  await expect(block.locator(".filter-row")).toBeVisible();
  await block.getByRole("button", { name: "Fold Time by date" }).click();
  await expect(block.locator(".filter-row")).toBeHidden();
  await block.getByRole("button", { name: "Unfold Time by date" }).click();
  await expect(block.locator(".filter-row")).toBeVisible();
});

test("on All BEOs: two statuses, Clear resets every filter, and a filter row that wraps clear of the actions", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const draft = { ...fallGala(), date };
  const approved = { ...fallGala(), id: "e0000000-0000-4000-8000-000000005861", title: "Winter dinner", date };
  await seedRecords({ clients: [juniper()], events: [draft, approved] });
  await browserDb(async (db) => {
    await db.insert(s.beos).values([
      { eventId: draft.id, status: "working_on", snapshot: {} },
      { eventId: approved.id, status: "approved", approvedAt: new Date(), snapshot: {} },
    ]);
  });
  await page.goto("/#/beos");
  const filterRow = page.locator('.filter-row[data-block="list"]');
  const clear = filterRow.getByRole("button", { name: "Clear all filters" });
  await expect(clear).toBeDisabled();
  const status = filterRow.getByRole("combobox", { name: "Status", exact: true });
  await choose(status, ["draft", "approved"]);
  await expect(status).toHaveText("Status · 2");
  await expect(page.getByRole("row", { name: /Fall gala/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Winter dinner/ })).toBeVisible();
  await choose(status, ["approved"]);
  await expect(page.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  const when = filterRow.getByRole("combobox", { name: "When", exact: true });
  await choose(when, "all");
  await expect(clear).toBeEnabled();
  await clear.click();
  await expect(status).toHaveText("Status");
  await expect(when).toHaveText(/Upcoming/);
  await expect(page.getByRole("row", { name: /Fall gala/ })).toBeVisible();
  await expect(clear).toBeDisabled();
  await expectNoCrowding(filterRow);
  // With the editor open the canvas is narrower: the row wraps, nothing overlaps.
  await startEditing(page);
  await expectNoCrowding(page.locator("#main-content .filter-row").first());
  await cancelEditing(page);
});

test("on Inventory › Bar: two categories, Clear resets search and filters, and the row with the editor open", async ({ page }) => {
  await page.goto("/#/inventory/bar");
  const filterRow = page.locator('.filter-row[data-block="list"]');
  const clear = filterRow.getByRole("button", { name: "Clear all filters" });
  await expect(clear).toBeDisabled();
  const category = filterRow.getByRole("combobox", { name: "Category", exact: true });
  const options = await optionTexts(category);
  expect(options.length).toBeGreaterThanOrEqual(2);
  await choose(category, options.slice(0, 2));
  await expect(category).toHaveText("Category · 2");
  // The name search, not the Distributor pill.
  const search = filterRow.getByPlaceholder("Search name or brand…");
  await search.fill("Synthetic");
  await expect(clear).toBeEnabled();
  // One click resets the search and every filter.
  await clear.click();
  await expect(category).toHaveText("Category");
  await expect(search).toHaveValue("");
  await expect(clear).toBeDisabled();
  await expectNoCrowding(filterRow);
  await startEditing(page);
  await expectNoCrowding(page.locator("#main-content .filter-row").first());
  await cancelEditing(page);
});

test("a saved view on one table doesn't appear on another table of the page", async ({ page }) => {
  await page.goto("/#/sales/time-tracking?view=by-date");
  const byDate = page.locator('.filter-row[data-block="by-date"]');
  await byDate.getByRole("combobox", { name: "Saved views" }).click();
  await page.getByRole("textbox", { name: "Name this view" }).fill("Last month");
  await page.getByRole("textbox", { name: "Name this view" }).press("Enter");
  await expect(byDate.getByRole("combobox", { name: "Saved views" })).toHaveText("Last month");
  // By event shows Effort per booking, another table with its own views.
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "By event" }).click();
  const effort = page.locator('.filter-row[data-block="effort"]');
  await effort.getByRole("combobox", { name: "Saved views" }).click();
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Last month" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "By date" }).click();
  await byDate.getByRole("combobox", { name: "Saved views" }).click();
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Last month" })).toBeVisible();
});
