import { test, expect } from "../auth-fixture";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Developer › Connections, for a Software Engineer. The test Worker has only DocuSign's webhook
// key (tests/e2e/wrangler.jsonc), so DocuSign, partly set up, reads Problem and
// every other card Not set up.
// In page order: three columns, read top to bottom.
const services = ["DocuSign", "Bark", "Gmail Lead Mailbox", "Square", "Eventective", "Eventbrite", "ZoomInfo"];

test.use({ signInAs: "software_engineer" });

test("a Software Engineer sees a card per service with its status and setup steps", async ({ page }) => {
  await page.goto("/#/developer/connections");
  await expect(page.getByRole("heading", { name: "Connections", level: 1 })).toBeVisible();
  const panel = page.locator("#record-panel");
  // System status, Collector, SMS outbox and Usage are sub-tabs.
  await expect(panel.getByRole("tab")).toHaveText(["Integrations", "System Status", "Collector", "SMS Outbox", "Usage"]);
  await expect(panel.locator("section.panel h2")).toHaveText(services);
  await expect(panel.locator("[data-status='not_set_up']")).toHaveCount(6);
  await expect(panel.locator("[data-connection='docusign']").getByRole("status")).toHaveText("Problem");
  const square = panel.locator("[data-connection='square']");
  await expect(square.getByRole("status")).toHaveText("Not set up");
  await expect(square).toContainText("No webhooks received yet.");
  await square.getByRole("button", { name: "Show Setup Steps" }).click();
  await expect(square).toContainText("Worker secrets: SQUARE_ACCESS_TOKEN, SQUARE_LOCATION_ID, SQUARE_WEBHOOK_SIGNATURE_KEY, SQUARE_ENV");
  await expect(square.getByRole("link", { name: "Setup Instructions" })).toHaveAttribute("href", /\/FLOW-\d+$/);
  await expectNoCrowding(square);
  await expect(panel.locator("[data-connection='lead-mailbox']")).toContainText("No lead collector runs yet.");
  // No connect or disconnect buttons: setup stays in Cloudflare and GitHub.
  await expect(panel.getByRole("button", { name: /^(Dis)?connect/i })).toHaveCount(0);
});

test("the Connections cards fit at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/developer/connections");
  const panel = page.locator("#record-panel");
  await expect(panel.locator("section.panel h2")).toHaveCount(7);
  await startEditing(page);
  for (const card of await panel.locator(".connection-card").all()) {
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByRole("status")).toBeVisible();
    await expect(card.getByRole("button", { name: "Show Setup Steps" })).toBeVisible();
    await expectNoCrowding(card);
  }
});
