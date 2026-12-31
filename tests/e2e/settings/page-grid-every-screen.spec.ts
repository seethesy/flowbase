import { inArray } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { uiLayout } from "../../../worker/db/schema";
import { pressFrame } from "./page-grid-helpers";
import { startEditing, cancelEditing, saveAndExit, saveChanges, inspectorTab } from "../live-edit";

// Extending layout-every-screen.spec.ts: every screen's page
// grids enter live edit with their guides drawn, take an edit, and save as
// version 6 without a validation error. Print, sign-in and offline screens
// have no page grid.

const screens = [
  "/", "/leads", "/leads/dashboard", "/leads/contracts", "/leads/payment", "/proposals",
  "/sales/overview", "/sales/pipeline", "/sales/time-tracking", "/marketing/overview", "/documents/overview",
  // The new Sales and Marketing tabs.
  "/sales/past-events", "/sales/past-events?view=lost", "/sales/network", "/sales/network?view=venues",
  "/sales/network?view=corporate", "/sales/network?view=industry", "/sales/analytics", "/sales/analytics?view=reports",
  "/sales/analytics?view=marketing", "/marketing/socials", "/marketing/influencers", "/marketing/partners", "/marketing/events",
  "/marketing/orders", "/marketing/seo",
  "/marketing/website", "/marketing/analytics",
  "/analytics/overview", "/analytics/sales", "/analytics/profitability", "/analytics/clients-venues", "/analytics/operations",
  "/inventory", "/inventory/order",
  "/inventory/order/approvals", "/kitchen/ingredients", "/inventory/bar",
  "/recipes", "/kitchen/overview", "/kitchen/menus", "/recipes/client", "/events/overview",
  "/beos", "/production", "/vendors", "/staff", "/staffing/my-schedule", "/staffing/schedule", "/compensation/hours", "/compensation/earnings", "/compensation/staff-hours", "/compensation/payroll",
  "/marketing", "/kitchen/photos", "/documents", "/settings?tab=profile", "/settings?tab=templates", "/tasks", "/tasks/all", "/tasks/templates", "/sops",
  "/settings", "/company-settings/staff", "/company-settings/lists", "/company-settings/events", "/company-settings/inventory",
  "/company-settings/imports", "/company-settings/history", "/developer/analytics", "/developer/connections",
  // Users, Roles & permissions, Fields, Locations, Categories,
  // Imports and Archived are cards on the Staff, History and Lists,
  // Events, Inventory and Imports tabs.
  // The Company, Staff and Developer › Connections sub-tabs, each its own
  // page layout, and Time Tracking's Operational reports.
  "/company-settings/company", "/company-settings/company?tab=defaults", "/company-settings/company?tab=sms",
  "/company-settings/staff?tab=roles", "/company-settings/staff?tab=navigation",
  "/developer/connections?tab=status", "/developer/connections?tab=collector",
  "/developer/connections?tab=sms", "/developer/connections?tab=usage", "/sales/time-tracking?tab=operations",
];

// The Software Engineer opens every screen, Developer's tabs too.
test.use({ signInAs: "software_engineer" });

async function expectGridsSave(page: Page, path: string) {
  await page.goto(`/#${path}`);
  await startEditing(page);
  const grids = page.locator(".page-grid-editing");
  await expect(grids.first(), path).toBeVisible();
  const keys: string[] = [];
  for (const grid of await grids.all()) {
    const key = (await grid.getAttribute("data-page-layout"))!;
    keys.push(key);
    // The guides: a frame with each row's labels.
    const frame = grid.locator("> .page-grid-frame");
    await expect(frame, key).toBeVisible();
    await expect(frame.locator("> .grid-row > .layout-line-guides .layout-row-label").first(), key).toBeAttached();
    // An edit to save: Show on phones off for the grid's first block, from
    // its inspector's Layout tab.
    const block = frame.locator("> .grid-line > [data-block-id]").first();
    if (await block.count()) {
      await pressFrame(block);
      const toggle = (await inspectorTab(page, "Layout")).getByRole("checkbox", { name: "Show on Phones" });
      if (await toggle.count()) await toggle.click();
    }
  }
  if (await saveChanges(page).isEnabled()) {
    await saveAndExit(page);
    await expect(page.getByRole("alert").filter({ hasText: /layout|grid|cell|row|column/i }), path).toHaveCount(0);
  } else await cancelEditing(page);
  const saved = await browserDb((db) => db.select().from(uiLayout).where(inArray(uiLayout.pageKey, keys)));
  for (const row of saved) expect(row.layout.version, `${path} ${row.pageKey}`).toBe(8);
}

test("every main screen's page grids show guides and save as version 8", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough for this sweep.");
  test.setTimeout(5 * 60_000);
  for (const path of screens) await expectGridsSave(page, path);
});

test("record pages' page grids, nested event tab grids included, show guides and save as version 8", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough for this sweep.");
  test.setTimeout(5 * 60_000);
  const record = lead({ name: "Grid sweep lead" });
  await seedLeads([record]);
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  for (const path of [`/leads/${record.id}`, `/clients/${juniper().id}`, `/events/${fallGala().id}`]) await expectGridsSave(page, path);
});
