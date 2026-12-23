import { test, expect } from "../auth-fixture";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Company settings sub-tabs on the real Worker and database.

// The Navigation matrix fits 1280px, its last column included.
test("the Navigation matrix shows every role's column at 1280px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/staff?tab=navigation");
  const grid = page.getByRole("table", { name: "Navigation by role" });
  await expect(grid).toBeVisible();
  for (const name of ["Marketing", "Software Engineer"])
    await expect(grid.getByRole("columnheader", { name, exact: true })).toBeInViewport({ ratio: 1 });
  const scroll = grid.locator("xpath=..");
  expect(await scroll.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await startEditing(page);
  await expect(grid.getByRole("columnheader", { name: "Software Engineer", exact: true })).toBeVisible();
  await expectNoCrowding(grid.locator("thead tr"));
  await cancelEditing(page);
});

// Time Tracking keeps Time tracking and Operational reports, with
// one heading, and no collector, SMS or usage card.
test("Time Tracking has two sub-tabs and no collector, SMS or usage card", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/time-tracking");
  await expect(page.getByRole("heading", { name: "Time Tracking", level: 1 })).toBeVisible();
  const sections = page.getByRole("tablist", { name: "Sections" });
  await expect(sections.getByRole("tab")).toHaveText(["Time tracking", "Operational reports"]);
  await expect(page.locator("#main-content").getByRole("heading", { name: "Time tracking", exact: true })).toHaveCount(0);
  await sections.getByRole("tab", { name: "Operational reports" }).click();
  await expect(page).toHaveURL(/tab=operations$/);
  await expect(page.getByText("Rental utilization")).toBeVisible();
  for (const name of ["Collector health", "Collector sites", "SMS outbox", "Current usage", "Free-tier limits", "Usage"])
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  for (const tab of ["Time tracking", "Operational reports"]) {
    await sections.getByRole("tab", { name: tab }).click();
    await startEditing(page);
    await expect(page.locator("#sub-panel section.panel").first()).toBeVisible();
    await expectNoCrowding(sections);
    await cancelEditing(page);
  }
});

// An Admin finds Collector, SMS outbox and Usage under
// Connections; the old addresses open the matching section.
test("old Collector, Usage and Operations addresses open their Connections sub-tab", async ({ page }) => {
  for (const [path, tab, heading] of [
    ["/settings/collector", "collector", "Collector sites"],
    ["/settings/usage", "usage", "Current usage"],
    ["/settings/operations", "status", "Failed ingest receipts"],
  ]) {
    await page.goto(`/#${path}`);
    await expect(page).toHaveURL(new RegExp(`#/company-settings/connections\\?tab=${tab}$`));
    await expect(page.getByRole("heading", { name: "Connections", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  }
  await page.getByRole("tablist", { name: "Sections" }).getByRole("tab", { name: "SMS outbox" }).click();
  await expect(page.getByRole("heading", { name: "SMS outbox", exact: true })).toBeVisible();
  await expect(page.getByText("No messages yet.")).toBeVisible();
});

test("each Connections sub-tab fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const tab of ["integrations", "status", "collector", "sms", "usage"]) {
    await page.goto(`/#/company-settings/connections?tab=${tab}`);
    const panel = page.locator("#sub-panel");
    await expect(panel.locator("section.panel").first()).toBeVisible();
    await startEditing(page);
    for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
    await expectNoCrowding(page.getByRole("tablist", { name: "Sections" }));
    await cancelEditing(page);
  }
});
