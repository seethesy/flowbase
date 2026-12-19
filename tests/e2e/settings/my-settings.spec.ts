import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import type { GoogleCalendarStatus } from "../../../shared/google-calendar";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Settings › My settings: everyone's own settings, the Admin's included, with
// My notifications, Google Calendar and Appearance. Google itself is never reached: the
// status and connect answers are stubbed, the rest is the real Worker.
const notConnected: GoogleCalendarStatus = { configured: true, connected: false, needsReconnect: false, lastSyncedAt: null };

async function stubGoogle(page: Page, status: () => GoogleCalendarStatus) {
  await page.route("**/api/google-calendar", (route) => route.fulfill({ json: status() }));
  // Google's consent screen is skipped: "Connect" lands straight on the
  // address the callback sends the browser back to.
  await page.route("**/api/google-calendar/connect", (route) =>
    route.fulfill({ json: { url: new URL("/#/settings?view=notifications&google=connected", page.url()).href } }));
}

const cards = (page: Page) => page.locator("#record-panel section.panel h2");

test("an Admin has My settings after Company, and the old Notifications address opens it", async ({ page }) => {
  await page.goto("/#/settings");
  const tabs = page.getByRole("tablist").first().getByRole("tab");
  await expect(tabs.nth(0)).toHaveText("Company");
  await expect(tabs.nth(1)).toHaveText("My settings");
  await expect(page.getByRole("tablist", { name: "Sections" }).getByRole("tab")).toHaveText(["Company", "Defaults", "SMS"]);

  await page.goto("/#/settings?view=company&tab=notifications");
  await expect(page).toHaveURL(/#\/settings\?view=notifications$/);
  await expect(page.getByRole("tab", { name: "My settings" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "My settings", level: 1 })).toBeVisible();
  // The test Worker has no Google secrets, so the card is hidden.
  await expect(cards(page)).toHaveText(["My notifications", "Appearance", "Sounds"]);
});

test("Connect Google Calendar returns to My settings showing Connected", async ({ page }) => {
  let status = notConnected;
  await stubGoogle(page, () => status);
  await page.goto("/#/settings?view=notifications");
  await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Appearance", "Sounds"]);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card).toContainText("Not connected.");
  status = { ...notConnected, connected: true, lastSyncedAt: "2026-12-10T15:00:00.000Z" };
  await card.getByRole("button", { name: "Connect Google Calendar" }).click();
  await expect(card.getByRole("status")).toContainText("Google Calendar connected.");
  // The result shows once: it leaves the address, so a reload doesn't repeat it.
  await expect(page).toHaveURL(/view=notifications$/);
  await expect(card).toContainText("Connected. Your Flowbase events are copied");
  await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Connect Google Calendar" })).toHaveCount(0);
});

test("a failed or replayed callback shows the failure on My settings, and a refused token offers Reconnect", async ({ page }) => {
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings?view=notifications&google=failed");
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card.getByRole("alert")).toHaveText("Google Calendar couldn't be connected. Try again.");
  await expect(card.getByRole("button", { name: "Reconnect Google Calendar" })).toBeVisible();
});

test("a salesperson's Settings shows the same My settings tab and cards", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
    await mockBrowserAuth(page, { userId: salesperson.id });
    await stubGoogle(page, () => notConnected);
    await page.goto("/#/settings");
    await expect(page.getByRole("tablist").first().getByRole("tab").first()).toHaveText("My settings");
    await expect(page.getByRole("tab", { name: "My settings" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "My settings", level: 1 })).toBeVisible();
    await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Appearance", "Sounds"]);
    await expect(page.getByRole("button", { name: "Connect Google Calendar" })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("My settings fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings?view=notifications");
  await startEditing(page);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card.getByRole("button", { name: "Reconnect Google Calendar" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expectNoCrowding(card);
  await expectNoCrowding(page.getByRole("tablist").first());
});
