import { test, expect } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";

// Settings › Fields (FLOW-387): an Admin makes Budget unavailable for Events; it
// leaves the Event page and has no Edit input, its value is kept, and making it
// available again brings it back.
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });

test("an unavailable field leaves the Event page and Edit mode, and comes back when re-enabled (FLOW-387 AC1-AC4)", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", budget: "$12,000" });
  await seedLeads([seeded]);
  await page.goto(`/#/events/${seeded.id}/operations`);
  await expect(card(page, "Lead contact")).toContainText("$12,000");

  await page.goto("/#/settings?view=events");
  const events = page.getByRole("table", { name: "Event fields" });
  // AC3: a required field's toggle is disabled.
  await expect(events.getByRole("checkbox", { name: "Event available", exact: true }).first()).toBeDisabled();
  await events.getByRole("checkbox", { name: "Budget available", exact: true }).uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

  // AC1: gone from the Event page; AC2: no input in Edit mode.
  await page.goto(`/#/events/${seeded.id}/operations`);
  await expect(card(page, "Lead contact")).toBeVisible();
  await expect(card(page, "Lead contact")).not.toContainText("Budget");
  // FLOW-718: the ops page's header Edit (FLOW-825, was Edit lead) edits the lead cards.
  await page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true }).click();
  await expect(card(page, "Lead contact").getByRole("textbox", { name: "Budget" })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // AC4: available again, the stored value shows where it was.
  await page.goto("/#/settings?view=events");
  await page.getByRole("table", { name: "Event fields" }).getByRole("checkbox", { name: "Budget available", exact: true }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await page.goto(`/#/events/${seeded.id}/operations`);
  await expect(card(page, "Lead contact")).toContainText("$12,000");
});
