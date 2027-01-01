import { test, expect } from "../auth-fixture";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Time Tracking keeps Time tracking and Operational reports, with
// one heading, and no collector, SMS or usage card.
test("Time Tracking has two sub-tabs and no collector, SMS or usage card", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/time-tracking");
  await expect(page.getByRole("heading", { name: "Time Tracking", level: 1 })).toBeVisible();
  const sections = page.getByRole("tablist", { name: "Sections" });
  await expect(sections.getByRole("tab")).toHaveText(["Time Tracking", "Operational Reports"]);
  await expect(page.locator("#main-content").getByRole("heading", { name: "Time Tracking", exact: true })).toHaveCount(1);
  await sections.getByRole("tab", { name: "Operational Reports" }).click();
  await expect(page).toHaveURL(/tab=operations$/);
  await expect(page.getByText("Rental Utilization")).toBeVisible();
  for (const name of ["Collector Health", "Collector Sites", "SMS Outbox", "Current Usage", "Free-Tier Limits", "Usage"])
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  for (const tab of ["Time Tracking", "Operational Reports"]) {
    await sections.getByRole("tab", { name: tab }).click();
    await startEditing(page);
    await expect(page.locator("#sub-panel section.panel").first()).toBeVisible();
    await expectNoCrowding(sections);
    await cancelEditing(page);
  }
});
