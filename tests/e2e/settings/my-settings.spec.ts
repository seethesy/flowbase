import { test, expect, mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import type { GoogleCalendarStatus } from "../../../shared/google-calendar";
import { eq } from "drizzle-orm";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { browserDb } from "../database";
import { cancelEditing, saveAndExit, startEditing } from "../live-edit";
import { boxOf, builtin, editBlock, editGrid, measure, openGridPanel, viewBlock, viewGrid } from "./page-grid-helpers";
import { expectNoCrowding } from "../no-crowding";

// Settings: each person's own page, the Admin's included, with the tabs
// Settings and Profile. Google itself is never reached: the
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

const strip = (page: Page) => page.getByRole("tablist", { name: "Your settings" });
const openTab = (page: Page) => strip(page).getByRole("tab", { selected: true });
const profileMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Open profile menu" }).click();
  return page.locator(".profile-dropdown");
};

test("the gear opens Settings on its first tab, and the old addresses open it too", async ({ page }) => {
  await page.goto("/#/tasks");
  await gear(page).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(strip(page).getByRole("tab")).toHaveText(["Settings", "Profile"]);
  await expect(openTab(page)).toHaveText("Settings");
  await expect(page.locator(".section-tabs")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/^\s*Workspace\s*\/\s*Settings\s*$/);
  // The test Worker has no Google secrets, so the card is hidden.
  await expect(cards(page)).toHaveText(["My notifications", "Calendar feed", "Appearance", "Sounds", "Animations"]);
  for (const old of ["/settings?view=notifications", "/settings?view=company&tab=notifications"]) {
    await page.goto(`/#${old}`);
    await expect(page, old).toHaveURL(/#\/settings$/);
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  }
});

test("the profile menu is the name and role, Profile and Sign out, and Profile opens the person's own details", async ({ page }) => {
  await page.goto("/#/tasks");
  const menu = await profileMenu(page);
  await expect(menu.locator("> *")).toHaveText(["Test Admin", "Admin", "Profile", "Sign out"]);
  await expect(menu.getByRole("switch")).toHaveCount(0);
  await menu.getByRole("link", { name: "Profile" }).click();
  await expect(page).toHaveURL(/#\/settings\?tab=profile$/);
  await expect(menu).toHaveCount(0);
  await expect(openTab(page)).toHaveText("Profile");
  await expect(page.getByRole("heading", { name: "Test Admin", level: 1 })).toBeVisible();
  await expect(viewBlock(page, "staff.detail", "at-a-glance")).toContainText(signedInUser.email);
  // A reload stays on the tab, and Back returns to the one before.
  await page.reload();
  await expect(openTab(page)).toHaveText("Profile");
  await expect(viewBlock(page, "staff.detail", "staff-facts")).toBeVisible();
  await strip(page).getByRole("tab", { name: "Settings" }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(viewBlock(page, "staff.detail", "staff-facts")).toHaveCount(0);
  await page.goBack();
  await expect(openTab(page)).toHaveText("Profile");
  await page.goBack();
  await expect(page).toHaveURL(/#\/tasks$/);
});

test("the old profile address opens the Profile tab, and a colleague's profile stays on their own page", async ({ page }) => {
  await page.goto("/#/profile");
  await expect(page).toHaveURL(/#\/settings\?tab=profile$/);
  await expect(openTab(page)).toHaveText("Profile");
  const colleague = seedUsers.find((user) => user.role === "staff")!;
  await page.goto("/#/staff");
  await page.getByRole("link", { name: colleague.name }).first().click();
  await expect(page).toHaveURL(new RegExp(`#/staff/${colleague.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(colleague.name);
  await expect(strip(page)).toHaveCount(0);
});

test("the Profile tab fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?tab=profile");
  await expect(viewBlock(page, "staff.detail", "staff-facts")).toBeVisible();
  await startEditing(page);
  await expect(editGrid(page, "staff.detail")).toBeVisible();
  await expect(editGrid(page, "notifications.settings")).toBeVisible();
  await expectNoCrowding(page.locator(".fixed-page-header"));
  await expectNoCrowding(strip(page));
  for (const id of ["staff-facts", "staff-availability"]) await expectNoCrowding(editBlock(page, "staff.detail", id));
  await cancelEditing(page);
});

test("on a phone the tabs fit their strip and the page doesn't scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const address of ["/settings", "/settings?tab=profile"]) {
    await page.goto(`/#${address}`);
    await expect(openTab(page)).toBeVisible();
    // One line of tabs, however many there are.
    const tops = await strip(page).getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => Math.round(tab.getBoundingClientRect().top)));
    expect(new Set(tops).size, address).toBe(1);
    const box = (await strip(page).boundingBox())!;
    expect(box.x, address).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, address).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), address).toBeLessThanOrEqual(390);
  }
});

test("Connect Google Calendar returns to Settings showing Connected", async ({ page }) => {
  let status = notConnected;
  await stubGoogle(page, () => status);
  await page.goto("/#/settings");
  await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Calendar feed", "Appearance", "Sounds", "Animations"]);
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

test("part-time staff open the same Settings from the gear, with no Company settings heading", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;
    await mockBrowserAuth(page, { userId: partTime.id });
    await stubGoogle(page, () => notConnected);
    await page.goto("/#/tasks");
    await gear(page).click();
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(strip(page).getByRole("tab")).toHaveText(["Settings", "Profile"]);
    await expect(page.locator(".section-tabs")).toHaveCount(0);
    await expect(cards(page)).toHaveText(["My notifications", "Google Calendar", "Calendar feed", "Appearance", "Sounds", "Animations"]);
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

// Animations: one switch, saved for the person, that stops every motion.
const animationsCard = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Animations", exact: true }) });
const showAnimations = (page: Page) => animationsCard(page).getByRole("switch", { name: "Show animations" });
async function setAnimations(page: Page, on: boolean) {
  await page.goto("/#/settings");
  await expect(showAnimations(page)).toBeChecked({ checked: !on });
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/animations") && response.request().method() === "PUT" && response.ok());
  await showAnimations(page).click();
  await saved;
}
// Counts, from the first moment of each load, the opening screen's fade and
// the sidebar's draw (every CSS animation that starts), and page crossfades.
async function watchMotion(page: Page) {
  await page.addInitScript(() => {
    const seen = window as unknown as { motion: string[] };
    seen.motion = [];
    document.addEventListener("animationstart", (event) => seen.motion.push(event.animationName), true);
    document.addEventListener("transitionrun", (event) => seen.motion.push(event.propertyName), true);
    const start = document.startViewTransition?.bind(document);
    if (start) document.startViewTransition = ((...args: Parameters<typeof start>) => {
      seen.motion.push("crossfade");
      return start(...args);
    }) as typeof document.startViewTransition;
  });
}
const motion = (page: Page) => page.evaluate(() => (window as unknown as { motion: string[] }).motion);

test.describe("Animations", () => {
  test.use({ playEntrance: true, reducedMotion: "no-preference" });

  test("off, a refresh shows no opening animation and a page change no fade, here and on another device after a reload", async ({ page, browser }) => {
    await watchMotion(page);
    await page.goto("/#/settings");
    // On by default: the opening screen fades away.
    await expect(page.locator("#splash")).toHaveCount(0, { timeout: 10_000 });
    expect(await motion(page)).toContain("splash-out");
    await expect(animationsCard(page)).toContainText("Page changes, the opening screen and other motion. Turn this off to show everything at once.");
    await expect(animationsCard(page)).not.toContainText("Your device is set to reduce motion.");
    await setAnimations(page, false);

    await page.reload();
    await expect(showAnimations(page)).not.toBeChecked();
    await expect(page.locator("#splash")).toHaveCount(0);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
    await expect(page).toHaveURL(/#\/events/);
    await expect(page.locator("#main-content h1").first()).toBeVisible();
    expect(await motion(page)).toEqual([]);

    // Another device: once it has read the saved choice, its next load is still too.
    const other = await browser.newContext({ reducedMotion: "no-preference" });
    try {
      const second = await other.newPage();
      await mockBrowserAuth(second);
      await watchMotion(second);
      await second.goto("/#/settings");
      await expect(showAnimations(second)).not.toBeChecked();
      await second.reload();
      await expect(showAnimations(second)).not.toBeChecked();
      await expect(second.locator("#splash")).toHaveCount(0);
      expect(await motion(second)).toEqual([]);
    } finally {
      await other.close();
    }
  });

  test("off, saving, creating and loading still show their result", async ({ page }) => {
    await setAnimations(page, false);
    await page.getByRole("button", { name: "Save notification settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Notification settings saved." })).toBeVisible();

    await page.goto("/#/tasks");
    await page.getByRole("button", { name: "New task" }).first().click();
    const form = page.getByRole("dialog", { name: "New task" });
    await form.getByRole("textbox", { name: "Title" }).fill("Order the candles");
    await form.getByRole("button", { name: "Create task" }).click();
    await expect(form.getByRole("button", { name: "Added" })).toBeVisible();
    await expect(form).toBeHidden();
    const row = page.getByRole("region", { name: "All Tasks" }).locator("tbody tr").filter({ hasText: "Order the candles" });
    await expect(row).toBeVisible();
    await expect(row).toHaveCSS("animation-name", "none");
    await expect(page.locator(".app-toast")).toContainText("Task added · Order the candles");

    // A page still loading says so with a still bar across the top.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(/\/api\/vendors(\?|$)/, async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto("/#/vendors");
    const bar = page.locator(".top-loading-bar .top-loading-bar__runner");
    await expect(bar).toBeVisible();
    await expect(bar).toHaveCSS("animation-name", "none");
    release();
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Vendors", level: 1 })).toBeVisible();
  });

  test("a failed save switches it back and says so", async ({ page }) => {
    await page.route("**/api/auth/animations", (route) => route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: { error: { code: "INTERNAL", message: "Something went wrong." } } })
      : route.fallback());
    await page.goto("/#/settings");
    await showAnimations(page).click();
    await expect(animationsCard(page).getByRole("alert")).toBeVisible();
    await expect(showAnimations(page)).toBeChecked();
    expect(await page.locator("html").getAttribute("data-motion")).toBeNull();
  });
});

test.describe("Animations with the device set to reduce motion", () => {
  test.use({ playEntrance: true, reducedMotion: "reduce" });

  test("nothing moves with the switch on, and the card says why", async ({ page }) => {
    await watchMotion(page);
    await page.goto("/#/settings");
    await expect(showAnimations(page)).toBeChecked();
    await expect(animationsCard(page)).toContainText("Your device is set to reduce motion.");
    await expect(page.locator("#splash")).toHaveCount(0);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
    await expect(page).toHaveURL(/#\/events/);
    await expect(page.locator("#main-content h1").first()).toBeVisible();
    expect(await motion(page)).toEqual([]);
    await page.goto("/#/settings");
    await page.setViewportSize({ width: 1280, height: 800 });
    await startEditing(page);
    await expect(showAnimations(page)).toBeVisible();
    await expectNoCrowding(animationsCard(page));
    await cancelEditing(page);
  });
});

// A stored layout can lack its table and field box parts (one a migration
// copied) and start with an empty row.
test("Settings with an older stored layout shows no empty row, and a row removed or added in edit mode saves", async ({ page }) => {
  const KEY = "settings.notifications";
  const line = (height: number) => ({ height, cols: [10000], merges: [], stacks: [] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await browserDb((db) => db.insert(uiLayout).values({
    pageKey: KEY,
    layout: { version: 8, grid: { rows: [line(200), line(300)] }, blocks: [builtin("email-settings", 0, 1)] } as unknown as LayoutDoc,
  }));
  const rows = () => browserDb(async (db) => ((await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0].layout as LayoutDoc).grid.rows.length);
  await page.goto("/#/settings");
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
