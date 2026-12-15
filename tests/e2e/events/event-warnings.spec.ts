import { test, expect } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// FLOW-436: the Lead contact card has no Edit button of its own (the page's
// Edit lead edits it, FLOW-718), and the record's warnings sit beside the status
// (FLOW-778), where a click says why and Dismiss hides them for everyone.
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });

test("the page's Edit changes the lead's email and phone; the Lead contact card has no Edit lead (AC1)", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", email: "maya@example.com", phone: "" });
  await seedLeads([seeded]);
  await page.goto(`/#/events/${seeded.id}/operations`);
  await expect(card(page, "Lead contact")).toBeVisible();
  await expect(card(page, "Lead contact").getByRole("button", { name: /Edit/ })).toHaveCount(0);
  // FLOW-718: the ops page has no event Edit; its header's Edit (FLOW-825, was Edit lead) edits the lead cards.
  await expect(page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true }).click();
  await card(page, "Lead contact").getByRole("textbox", { name: "Email" }).fill("maya.o@example.com");
  await card(page, "Lead contact").getByRole("textbox", { name: "Phone" }).fill("2025550199");
  await page.locator(".record-heading").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await page.reload();
  await expect(card(page, "Lead contact")).toContainText("maya.o@example.com");
  await expect(card(page, "Lead contact")).toContainText("(202) 555-0199");
});

// FLOW-777/778: the warning is a triangle right of the status on both record
// pages and at the far left of the Leads row (which is yellow); clicked on the
// page it says why and Dismiss hides it for everyone.
test("a lead with no date shows a warning triangle beside its status; Dismiss hides it for good (AC2, AC3)", async ({ page }) => {
  const seeded = lead({ name: "Noah Kim", eventDate: null });
  await seedLeads([seeded]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Noah Kim", exact: true }) });
  await expect(row).toBeVisible();
  await expect(row).toHaveClass(/lead-needs-review/);
  await expect(row.getByRole("img", { name: "Needs review" })).toBeVisible();
  await expect(row.getByText("Needs review")).toHaveCount(0);

  // The event page: the triangle sits right of the Status dropdown.
  await page.goto(`/#/events/${seeded.id}`);
  const status = page.locator(".record-heading-meta");
  await expect(status.getByRole("button", { name: /Needs review/ })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(status);
  await cancelEditing(page);

  await page.goto(`/#/events/${seeded.id}/operations`);
  const triangle = page.locator(".record-heading").getByRole("button", { name: /Needs review/ });
  await expect(triangle).toBeVisible();
  // Not inside any card.
  await expect(card(page, "Lead contact").getByText("Needs review")).toHaveCount(0);
  await triangle.hover();
  await expect(page.getByRole("tooltip")).toContainText("No event date");
  await expect(page.getByRole("tooltip")).toContainText("Click for details or to dismiss.");
  await triangle.click();
  const popover = page.getByRole("dialog", { name: "Warnings" });
  await expect(popover).toContainText("No event date");
  await popover.getByRole("button", { name: "Dismiss" }).click();
  await expect(triangle).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Noah Kim", level: 1 })).toBeVisible();
  await expect(page.locator(".record-heading").getByRole("button", { name: /Needs review/ })).toHaveCount(0);
  // The history row is checked in tests/db/leads/lead-warnings.test.ts.
  await page.goto("/#/leads");
  await expect(row).toBeVisible();
  await expect(row).not.toHaveClass(/lead-needs-review/);
  await expect(row.getByRole("img", { name: "Needs review" })).toHaveCount(0);
});
