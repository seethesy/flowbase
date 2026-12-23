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
