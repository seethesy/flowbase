import { test, expect } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editRecord, saveRecord } from "../record-page";

// The lead page's Contact card has no Edit button of its own (the header's
// Edit edits it), and the lead's warnings sit beside the status, where a click
// says why and Dismiss hides them for everyone.
const pageKey = "leads.detail";
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });

test("the lead page's Edit changes the lead's email and phone; the Contact card has no Edit of its own", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", email: "maya@example.com", phone: "" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await expect(card(page, "Contact")).toBeVisible();
  await expect(card(page, "Contact").getByRole("button", { name: /Edit/ })).toHaveCount(0);
  await editRecord(page, pageKey);
  await card(page, "Contact").getByRole("textbox", { name: "Email" }).fill("maya.o@example.com");
  await card(page, "Contact").getByRole("textbox", { name: "Phone" }).fill("2025550199");
  await saveRecord(page, pageKey);
  await page.reload();
  await expect(card(page, "Contact")).toContainText("maya.o@example.com");
  await expect(card(page, "Contact")).toContainText("(202) 555-0199");
});

// The warning is a triangle right of the status on the lead page; clicked, it
// says why, and Dismiss hides it for everyone.
test("a lead with no date shows a warning triangle beside its status; Dismiss hides it for good", async ({ page }) => {
  const seeded = lead({ name: "Noah Kim", eventDate: null });
  await seedLeads([seeded]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/leads/${seeded.id}`);
  const status = page.locator(".record-heading-meta");
  const triangle = status.getByRole("button", { name: /Needs review/ });
  await expect(triangle).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(status);
  await cancelEditing(page);

  // Not inside any card.
  await expect(card(page, "Contact").getByText("Needs review")).toHaveCount(0);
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
});
