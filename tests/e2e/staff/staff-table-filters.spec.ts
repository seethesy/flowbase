import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { startEditing, saveAndExit, inspectorTab, selectElement, resetPage } from "../live-edit";

// On the real Worker and database: the Admin arranges the Staff
// table's filters in live edit, saved in the page layout for everyone.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const pending = seedUsers.find((user) => user.role === "kitchen_staff")!;

// A row by its member's name (the name cell is an inline editor for Admin).
const rowOf = (page: import("@playwright/test").Page, name: string) =>
  page.getByRole("row", { name: new RegExp(name.replace(/[()]/g, "\\$&")) });
const filtersBar = (page: import("@playwright/test").Page) => page.locator(".filter-bar").first();

test("Admin adds an Account status filter and hides Has a car; everyone gets them and the table filters", async ({
  page,
  browser,
}) => {
  await browserDb(async (db) => {
    await db.update(s.users).set({ status: "pending" }).where(eq(s.users.id, pending.id));
  });
  await page.goto("/#/staff");
  await expect(filtersBar(page).getByLabel("Has a car", { exact: true })).toBeVisible();

  await startEditing(page);
  // The bar's filters are in its inspector's Content tab.
  await selectElement(page, "Filter bar");
  const editor = (await inspectorTab(page, "Content")).getByRole("group", { name: "Filters" });
  await choose(editor.getByLabel("Add filter", { exact: true }), "status");
  await editor.getByRole("button", { name: "Hide Has a car filter" }).click();
  // The added filter moves to the front.
  for (let i = 0; i < 5; i += 1) {
    const up = editor.getByRole("button", { name: "Move Account status filter up" });
    if (await up.isDisabled()) break;
    await up.click();
  }
  await saveAndExit(page);

  await expect(filtersBar(page).getByLabel("Has a car", { exact: true })).toHaveCount(0);
  const status = filtersBar(page).getByLabel("Account status", { exact: true });
  await expect(status).toBeVisible();
  // A pending member is inactive: show them, then filter to Pending. (The
  // table shows 8 rows a page, so the check is on the filtered rows.)
  await page.getByLabel("Show inactive", { exact: true }).check();
  await choose(status, ["pending"]);
  await expect(rowOf(page, pending.name)).toBeVisible();
  await expect(rowOf(page, salesperson.name)).toHaveCount(0);

  // Another user gets the same filters.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/staff");
  await expect(filtersBar(other).getByLabel("Account status", { exact: true })).toBeVisible();
  await expect(filtersBar(other).getByLabel("Has a car", { exact: true })).toHaveCount(0);
  await context.close();
});

test("Reset this page to the original brings the code's filters back", async ({ page }) => {
  await page.goto("/#/staff");
  await startEditing(page);
  // The bar's filters are in its inspector's Content tab.
  await selectElement(page, "Filter bar");
  const editor = (await inspectorTab(page, "Content")).getByRole("group", { name: "Filters" });
  await choose(editor.getByLabel("Add filter", { exact: true }), "status");
  await editor.getByRole("button", { name: "Hide Has a car filter" }).click();
  await saveAndExit(page);
  await expect(filtersBar(page).getByLabel("Has a car", { exact: true })).toHaveCount(0);

  await startEditing(page);
  await resetPage(page);
  await saveAndExit(page);
  await expect(filtersBar(page).getByLabel("Has a car", { exact: true })).toBeVisible();
  await expect(filtersBar(page).getByLabel("Account status", { exact: true })).toHaveCount(0);
});
