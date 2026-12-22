import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import type { GoogleCalendarStatus } from "../../../shared/google-calendar";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Settings: everyone's own settings, the Admin's included, with
// My notifications, Google Calendar and Appearance. Google itself is never reached: the
// status and connect answers are stubbed, the rest is the real Worker.
const notConnected: GoogleCalendarStatus = { configured: true, connected: false, needsReconnect: false, lastSyncedAt: null };

async function stubGoogle(page: Page, status: () => GoogleCalendarStatus) {
  await page.route("**/api/google-calendar", (route) => route.fulfill({ json: status() }));
  // Google's consent screen is skipped: "Connect" lands straight on the
  // address the callback sends the browser back to.
  await page.route("**/api/google-calendar/connect", (route) =>
    route.fulfill({ json: { url: new URL("/#/settings?google=connected", page.url()).href } }));
}

const cards = (page: Page) => page.locator("#record-panel section.panel h2");

// The gear at the bottom of the sidebar.
const gear = (page: Page) => page.getByRole("navigation", { name: "Settings and help" }).getByRole("link", { name: "Settings", exact: true });

test("the gear opens an Admin's own settings with no tab row, and the old addresses open it too", async ({ page }) => {
  await page.goto("/#/tasks");
  await gear(page).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page.locator("#main-content")).toContainText("How Flowbase works for you.");
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.locator(".section-tabs")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/^\s*Workspace\s*\/\s*Settings\s*$/);
  // The test Worker has no Google secrets, so the card is hidden.
  await expect(cards(page)).toHaveText(["My notifications", "Calendar feed", "Appearance", "Sounds"]);
  for (const old of ["/settings?view=notifications", "/settings?view=company&tab=notifications"]) {
    await page.goto(`/#${old}`);
    await expect(page, old).toHaveURL(/#\/settings$/);
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  }
});

test("Connect Google Calendar returns to Settings showing Connected", async ({ page }) => {
  let status = notConnected;
  await stubGoogle(page, () => status);
  await page.goto("/#/settings");
  await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Calendar feed", "Appearance", "Sounds"]);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card).toContainText("Not connected.");
  status = { ...notConnected, connected: true, lastSyncedAt: "2026-12-10T15:00:00.000Z" };
  await card.getByRole("button", { name: "Connect Google Calendar" }).click();
  await expect(card.getByRole("status")).toContainText("Google Calendar connected.");
  // The result shows once: it leaves the address, so a reload doesn't repeat it.
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(card).toContainText("Connected. Your Flowbase events are copied");
  await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Connect Google Calendar" })).toHaveCount(0);
});

test("a failed or replayed callback shows the failure on Settings, and a refused token offers Reconnect", async ({ page }) => {
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings?google=failed");
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card.getByRole("alert")).toHaveText("Google Calendar couldn't be connected. Try again.");
  await expect(card.getByRole("button", { name: "Reconnect Google Calendar" })).toBeVisible();
});

test("part-time staff open the same Settings from the gear, with no tab row and no Company settings heading", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;
    await mockBrowserAuth(page, { userId: partTime.id });
    await stubGoogle(page, () => notConnected);
    await page.goto("/#/tasks");
    await gear(page).click();
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.locator(".section-tabs")).toHaveCount(0);
    await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Calendar feed", "Appearance", "Sounds"]);
    await expect(page.getByRole("button", { name: "Connect Google Calendar" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company settings" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// The private calendar feed: an address calendar apps fetch without signing
// in; a new address or Turn off stops the old one at once.
test("Calendar feed gives a private address, explains Google's refresh, and stops an old address at once", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/settings");
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Calendar feed" }) });
  await expect(card.getByTestId("calendar-feed-refresh")).toHaveText(
    "Google Calendar refreshes subscribed calendars on its own schedule, often hours apart, so today's changes may not show there yet. Flowbase always has the latest.",
  );
  await expect(card.getByRole("textbox", { name: "Calendar feed address" })).toHaveCount(0);
  await card.getByRole("button", { name: "Get my calendar address" }).click();
  const address = card.getByRole("textbox", { name: "Calendar feed address" });
  await expect(address).toHaveValue(/\/api\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
  const first = await address.inputValue();
  // The address works without signing in.
  const feed = await page.request.get(first);
  expect(feed.status()).toBe(200);
  expect(await feed.text()).toMatch(/^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  await card.getByRole("button", { name: "Copy address" }).click();
  await expect(card.getByRole("status")).toHaveText("Address copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);

  // A new address: the old one stops at once.
  await card.getByRole("button", { name: "Make a new address" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Make a new address" }).click();
  await expect(address).not.toHaveValue(first);
  const second = await address.inputValue();
  expect((await page.request.get(first)).status()).toBe(404);
  expect((await page.request.get(second)).status()).toBe(200);
  // Kept on reload.
  await page.reload();
  await expect(address).toHaveValue(second);

  // Turn off: the address goes, and stops working.
  await card.getByRole("button", { name: "Turn off" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click();
  await expect(card.getByRole("status")).toHaveText("Your calendar feed is off.");
  await expect(address).toHaveCount(0);
  expect((await page.request.get(second)).status()).toBe(404);
  await expect(card.getByRole("button", { name: "Get my calendar address" })).toBeVisible();
});

test("Settings fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings");
  // The editor makes page controls inert, so the feed address is made first.
  const feed = page.locator("section.panel", { has: page.getByRole("heading", { name: "Calendar feed" }) });
  await feed.getByRole("button", { name: "Get my calendar address" }).click();
  await expect(feed.getByRole("textbox", { name: "Calendar feed address" })).toBeVisible();
  await startEditing(page);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card.getByRole("button", { name: "Reconnect Google Calendar" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expectNoCrowding(card);
  await expectNoCrowding(page.locator(".fixed-page-header"));
  // The Calendar feed card with its address, Copy and both buttons.
  await expect(feed.getByRole("textbox", { name: "Calendar feed address" })).toBeVisible();
  await expect(feed.getByRole("button", { name: "Copy address" })).toBeVisible();
  await expect(feed.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expectNoCrowding(feed);
});
