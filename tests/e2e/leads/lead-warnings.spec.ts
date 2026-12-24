import { test, expect } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editRecord, saveRecord } from "../record-page";

// The lead page's At a glance has no Edit button of its own (the header's
// Edit edits its fields), and the lead's warnings sit beside the status, where a click
// says why and Dismiss hides them for everyone.
const pageKey = "leads.detail";
const glance = (page: import("@playwright/test").Page) => page.locator('[data-block-id="at-a-glance"]').first();

test("the lead page's Edit changes the lead's email and phone; At a glance has no Edit of its own", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", email: "maya@example.com", phone: "" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await expect(glance(page)).toBeVisible();
  await expect(glance(page).getByRole("button", { name: /Edit/ })).toHaveCount(0);
  await editRecord(page, pageKey);
  await glance(page).getByRole("textbox", { name: "Email" }).fill("maya.o@example.com");
  await glance(page).getByRole("textbox", { name: "Phone" }).fill("2025550199");
  await saveRecord(page, pageKey);
  await page.reload();
  await expect(glance(page)).toContainText("maya.o@example.com");
  await expect(glance(page)).toContainText("(202) 555-0199");
});

// The warning is a triangle right of the status on the lead page; clicked, it
// says why, and Dismiss hides it for everyone.
test("a lead with no date shows a warning triangle beside its status; Dismiss hides it for good", async ({ page }) => {
  const seeded = lead({ name: "Noah Kim", eventDate: null });
  await seedLeads([seeded]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/leads/${seeded.id}`);
  const status = page.locator(".record-heading-meta");
  const triangle = status.getByRole("button", { name: /Needs Review/ });
  await expect(triangle).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(status);
  await cancelEditing(page);

  // Not inside any card.
  await expect(glance(page).getByText("Needs Review")).toHaveCount(0);
  await triangle.hover();
  await expect(page.getByRole("tooltip")).toContainText("No Event Date");
  await expect(page.getByRole("tooltip")).toContainText("Click for details or to dismiss.");
  await triangle.click();
  const popover = page.getByRole("dialog", { name: "Warnings" });
  await expect(popover).toContainText("No Event Date");
  await popover.getByRole("button", { name: "Dismiss" }).click();
  await expect(triangle).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Noah Kim", level: 1 })).toBeVisible();
  await expect(page.locator(".record-heading").getByRole("button", { name: /Needs Review/ })).toHaveCount(0);
});
