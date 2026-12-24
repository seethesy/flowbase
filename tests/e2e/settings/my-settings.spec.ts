import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import type { GoogleCalendarStatus } from "../../../shared/google-calendar";
import { eq } from "drizzle-orm";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { browserDb } from "../database";
import { cancelEditing, saveAndExit, startEditing } from "../live-edit";
import { boxOf, builtin, measure, openGridPanel, viewBlock, viewGrid } from "./page-grid-helpers";
import { expectNoCrowding } from "../no-crowding";
import { shortcutIds } from "../../../shared/shortcuts";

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
const gear = (page: Page) => page.getByRole("navigation", { name: "Settings and Help" }).getByRole("link", { name: "Settings", exact: true });

test("the gear opens an Admin's own settings with no tab row, and the old addresses open it too", async ({ page }) => {
  await page.goto("/#/tasks");
  await gear(page).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.locator(".section-tabs")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/^\s*Workspace\s*\/\s*Settings\s*$/);
  // The test Worker has no Google secrets, so the card is hidden.
  await expect(cards(page)).toHaveText(["My Notifications", "Calendar Feed", "Appearance", "Sounds", "Animations", "Keyboard Shortcuts"]);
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
  await expect(cards(page)).toHaveText(["My Notifications", "Google Calendar", "Calendar Feed", "Appearance", "Sounds", "Animations", "Keyboard Shortcuts"]);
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
    await expect(cards(page)).toHaveText(["My Notifications", "Google Calendar", "Calendar Feed", "Appearance", "Sounds", "Animations", "Keyboard Shortcuts"]);
    await expect(page.getByRole("button", { name: "Connect Google Calendar" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company Settings" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// The private calendar feed: an address calendar apps fetch without signing
// in; a new address or Turn off stops the old one at once.
test("Calendar feed gives a private address, explains Google's refresh, and stops an old address at once", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/settings");
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Calendar Feed" }) });
  await expect(card.getByTestId("calendar-feed-refresh")).toHaveText(
    "Google Calendar refreshes subscribed calendars on its own schedule, often hours apart, so today's changes may not show there yet. Flowbase always has the latest.",
  );
  await expect(card.getByRole("textbox", { name: "Calendar Feed Address" })).toHaveCount(0);
  await card.getByRole("button", { name: "Get My Calendar Address" }).click();
  const address = card.getByRole("textbox", { name: "Calendar Feed Address" });
  await expect(address).toHaveValue(/\/api\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
  const first = await address.inputValue();
  // The address works without signing in.
  const feed = await page.request.get(first);
  expect(feed.status()).toBe(200);
  expect(await feed.text()).toMatch(/^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  await card.getByRole("button", { name: "Copy Address" }).click();
  await expect(card.getByRole("status")).toHaveText("Address copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);

  // A new address: the old one stops at once.
  await card.getByRole("button", { name: "Make a New Address" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Make a New Address" }).click();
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
  await expect(card.getByRole("button", { name: "Get My Calendar Address" })).toBeVisible();
});

test("Settings fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings");
  // The editor makes page controls inert, so the feed address is made first.
  const feed = page.locator("section.panel", { has: page.getByRole("heading", { name: "Calendar Feed" }) });
  await feed.getByRole("button", { name: "Get My Calendar Address" }).click();
  await expect(feed.getByRole("textbox", { name: "Calendar Feed Address" })).toBeVisible();
  await startEditing(page);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Google Calendar" }) });
  await expect(card.getByRole("button", { name: "Reconnect Google Calendar" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expectNoCrowding(card);
  await expectNoCrowding(page.locator(".fixed-page-header"));
  // The Calendar feed card with its address, Copy and both buttons.
  await expect(feed.getByRole("textbox", { name: "Calendar Feed Address" })).toBeVisible();
  await expect(feed.getByRole("button", { name: "Copy Address" })).toBeVisible();
  await expect(feed.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expectNoCrowding(feed);
});

// Keyboard shortcuts: a person's own keys, saved on their account.
const shortcutsCard = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Keyboard Shortcuts", exact: true }) });
const newTask = (page: Page) => page.getByRole("dialog", { name: "New Task" });

test("a changed shortcut works at once, shows everywhere and follows the person to another browser", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await page.goto("/#/settings");
  const card = shortcutsCard(page);
  await expect(card.locator("thead th").first()).toHaveText("Action");
  await expect(card.locator('[data-shortcut-row="search"] td').nth(1)).toHaveText("Ctrl+K");
  await expect(card.locator('[data-shortcut-row="search"] td').nth(2)).toHaveText("⌘K");
  await expect(card.locator("[data-shortcut-row]")).toHaveCount(shortcutIds.length);

  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/shortcuts") && response.request().method() === "PUT" && response.ok());
  await card.getByRole("button", { name: "Change New task (Windows), Now N" }).click();
  await page.keyboard.press("t");
  await saved;
  await expect(card.getByRole("button", { name: "Change New task (Mac), Now T" })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    await mockBrowserAuth(other);
    for (const each of [page, other]) {
      const loaded = each === other ? other.waitForResponse((response) => response.url().endsWith("/api/auth/shortcuts") && response.ok()) : null;
      await each.goto("/#/tasks");
      await loaded;
      await expect(each.getByRole("button", { name: "New Task" }).first()).toHaveAttribute("title", "New Task (T)");
      await each.keyboard.press("n");
      await each.keyboard.press("?");
      const list = each.getByRole("dialog", { name: "Keyboard Shortcuts" });
      await expect(list.locator('[data-shortcut-row="new-task"] td')).toHaveText(["New Task", "T", "T"]);
      await expect(newTask(each)).toHaveCount(0);
      await each.keyboard.press("Escape");
      await expect(list).toHaveCount(0);
      await each.keyboard.press("t");
      await expect(newTask(each)).toBeVisible();
    }
  } finally {
    await context.close();
  }
});

test("Keyboard shortcuts fits at 1280×800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings");
  const card = shortcutsCard(page);
  // A question between the rows: Shift+N is New lead's.
  await card.getByRole("button", { name: /^Change New Task \(Windows\)/ }).click();
  await page.keyboard.press("Shift+N");
  await expect(card.getByRole("alert")).toContainText("Shift+N is already used by New Lead.");
  await expectNoCrowding(card);
  await startEditing(page);
  await expect(card.getByRole("button", { name: "Reset All" })).toBeVisible();
  await expectNoCrowding(card);
});

// Animations: one switch, saved for the person, that stops every motion.
const animationsCard = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Animations", exact: true }) });
const showAnimations = (page: Page) => animationsCard(page).getByRole("switch", { name: "Show Animations" });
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
    await page.getByRole("button", { name: "Save Notification Settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Notification settings saved." })).toBeVisible();

    await page.goto("/#/tasks");
    await page.getByRole("button", { name: "New Task" }).first().click();
    const form = page.getByRole("dialog", { name: "New Task" });
    await form.getByRole("textbox", { name: "Title" }).fill("Order the candles");
    await form.getByRole("button", { name: "Create Task" }).click();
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
  await panel.getByRole("button", { name: "Remove Row 1", exact: true }).click();
  await saveAndExit(page);
  await page.reload();
  await expect(viewBlock(page, KEY, "email-settings")).toBeVisible();
  const kept = await rows();
  expect(await topOfCards()).toBeLessThanOrEqual(12);

  // A row added and left empty is kept for the editor and never drawn outside it.
  const before = (await measure(viewGrid(page, KEY))).rows.length;
  await startEditing(page);
  await (await openGridPanel(page)).getByRole("button", { name: "+ Add Row" }).click();
  await saveAndExit(page);
  expect(await rows()).toBe(kept + 1);
  expect((await measure(viewGrid(page, KEY))).rows).toHaveLength(before);
});
