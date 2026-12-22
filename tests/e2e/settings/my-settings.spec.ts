import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import type { GoogleCalendarStatus } from "../../../shared/google-calendar";
import { eq } from "drizzle-orm";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { browserDb } from "../database";
import { saveAndExit, startEditing } from "../live-edit";
import { boxOf, builtin, measure, openGridPanel, viewBlock, viewGrid } from "./page-grid-helpers";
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
  await expect(cards(page)).toHaveText(["My notifications", "Calendar feed", "Appearance", "Sounds"]);
});

test("Connect Google Calendar returns to My settings showing Connected", async ({ page }) => {
  let status = notConnected;
  await stubGoogle(page, () => status);
  await page.goto("/#/settings?view=notifications");
  await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Calendar feed", "Appearance", "Sounds"]);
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
    await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Calendar feed", "Appearance", "Sounds"]);
    await expect(page.getByRole("button", { name: "Connect Google Calendar" })).toBeVisible();
  } finally {
    await context.close();
  }
});

// The private calendar feed: an address calendar apps fetch without signing
// in; a new address or Turn off stops the old one at once.
test("Calendar feed gives a private address, explains Google's refresh, and stops an old address at once", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/settings?view=notifications");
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

test("My settings fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings?view=notifications");
  // The editor makes page controls inert, so the feed address is made first.
  const feed = page.locator("section.panel", { has: page.getByRole("heading", { name: "Calendar feed" }) });
  await feed.getByRole("button", { name: "Get my calendar address" }).click();
  await expect(feed.getByRole("textbox", { name: "Calendar feed address" })).toBeVisible();
  await startEditing(page);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card.getByRole("button", { name: "Reconnect Google Calendar" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expectNoCrowding(card);
  await expectNoCrowding(page.getByRole("tablist").first());
  // The Calendar feed card with its address, Copy and both buttons.
  await expect(feed.getByRole("textbox", { name: "Calendar feed address" })).toBeVisible();
  await expect(feed.getByRole("button", { name: "Copy address" })).toBeVisible();
  await expect(feed.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expectNoCrowding(feed);
});

// A stored layout can lack its table and field box parts (one a migration
// copied) and start with an empty row.
test("My settings with an older stored layout shows no empty row, and a row removed or added in edit mode saves", async ({ page }) => {
  const KEY = "settings.notifications";
  const line = (height: number) => ({ height, cols: [10000], merges: [], stacks: [] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await browserDb((db) => db.insert(uiLayout).values({
    pageKey: KEY,
    layout: { version: 8, grid: { rows: [line(200), line(300)] }, blocks: [builtin("email-settings", 0, 1)] } as unknown as LayoutDoc,
  }));
  const rows = () => browserDb(async (db) => ((await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0].layout as LayoutDoc).grid.rows.length);
  await page.goto("/#/settings?view=notifications");
  await expect(viewBlock(page, KEY, "email-settings")).toBeVisible();
  const topOfCards = async () => (await boxOf(viewBlock(page, KEY, "email-settings"))).y - (await boxOf(viewGrid(page, KEY))).y;
  expect(await topOfCards()).toBeLessThanOrEqual(12);

  await startEditing(page);
  const panel = await openGridPanel(page);
  await expectNoCrowding(page.locator(".editor-top-bar"));
  await expectNoCrowding(panel);
  await panel.getByRole("button", { name: "Remove row 1", exact: true }).click();
  await saveAndExit(page);
  await page.reload();
  await expect(viewBlock(page, KEY, "email-settings")).toBeVisible();
  const kept = await rows();
  expect(await topOfCards()).toBeLessThanOrEqual(12);

  // A row added and left empty is kept for the editor and never drawn outside it.
  const before = (await measure(viewGrid(page, KEY))).rows.length;
  await startEditing(page);
  await (await openGridPanel(page)).getByRole("button", { name: "+ Add row" }).click();
  await saveAndExit(page);
  expect(await rows()).toBe(kept + 1);
  expect((await measure(viewGrid(page, KEY))).rows).toHaveLength(before);
});
