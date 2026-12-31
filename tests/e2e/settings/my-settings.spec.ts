import type { Locator } from "@playwright/test";
import { test, expect, mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import type { GoogleCalendarStatus } from "../../../shared/google-calendar";
import { eq } from "drizzle-orm";
import { settings, uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { browserDb } from "../database";
import { blockTab, cancelEditing, saveAndExit, startEditing } from "../live-edit";
import { boxOf, builtin, editBlock, editGrid, gridRow, measure, openGridPanel, viewBlock, viewGrid } from "./page-grid-helpers";
import { expectNoCrowding } from "../no-crowding";
import { generalCard } from "./general-card";
import { shortcutIds } from "../../../shared/shortcuts";

// Settings: each person's own page, the Admin's included, with the tabs
// Settings, Profile and, for those who keep templates, My Templates
// (my-templates.spec.ts). Google itself is never reached: the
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

// General's rows, one per setting, and one of them by its name.
const settingNames = (page: Page) => generalCard(page).locator(".setting-row__name button");
const settingRow = (page: Page, name: string) =>
  generalCard(page).locator(".setting-row").filter({ has: page.getByRole("button", { name, exact: true }) });

// The gear at the bottom of the sidebar.
const gear = (page: Page) => page.getByRole("navigation", { name: "Settings and Help" }).getByRole("link", { name: "Settings", exact: true });

const strip = (page: Page) => page.getByRole("tablist", { name: "Your Settings" });
const openTab = (page: Page) => strip(page).getByRole("tab", { selected: true });
const profileMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Open Profile Menu" }).click();
  return page.locator(".profile-dropdown");
};

test("the gear opens Settings on its first tab, and the old addresses open it too", async ({ page }) => {
  await page.goto("/#/tasks");
  await gear(page).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(strip(page).getByRole("tab")).toHaveText(["Settings", "Profile", "My Templates"]);
  await expect(openTab(page)).toHaveText("Settings");
  await expect(page.locator(".section-tabs")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/^\s*Workspace\s*\/\s*Settings\s*$/);
  for (const old of ["/settings?view=notifications", "/settings?view=company&tab=notifications"]) {
    await page.goto(`/#${old}`);
    await expect(page, old).toHaveURL(/#\/settings$/);
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  }
});

test("the profile menu is the name and role, Profile and Sign out, and Profile opens the person's own details", async ({ page }) => {
  await page.goto("/#/tasks");
  const menu = await profileMenu(page);
  await expect(menu.locator("> *")).toHaveText(["Test Admin", "Admin", "Profile", "Sign Out"]);
  await expect(menu.getByRole("switch")).toHaveCount(0);
  await menu.getByRole("link", { name: "Profile" }).click();
  await expect(page).toHaveURL(/#\/settings\?tab=profile$/);
  await expect(menu).toHaveCount(0);
  await expect(openTab(page)).toHaveText("Profile");
  await expect(page.getByRole("heading", { name: "Test Admin", level: 1 })).toBeVisible();
  await expect(viewBlock(page, "staff.detail", "staff-facts")).toContainText(signedInUser.email);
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
  await expectNoCrowding(page.locator(".fixed-page-header"));
  await expectNoCrowding(strip(page));
  for (const id of ["staff-facts", "staff-availability"]) await expectNoCrowding(editBlock(page, "staff.detail", id));
  await cancelEditing(page);
});

test("on a phone the tabs fit their strip and the page doesn't scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const address of ["/settings", "/settings?tab=profile", "/settings?tab=templates"]) {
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

test("the Settings tab is one General card, its title not showing, above the other cards", async ({ page }) => {
  await stubGoogle(page, () => notConnected);
  await page.goto("/#/settings");
  await expect(settingNames(page)).toHaveText(["Appearance", "Sound Effects", "First-Load Sound", "Message Sounds", "Animations", "Show Profile Pictures", "Google Calendar"]);
  await expect(cards(page)).toHaveText(["General", "My Notifications", "Keyboard Shortcuts"]);
  await expect(cards(page).first()).toBeHidden();
  const top = async (card: Locator) => (await card.boundingBox())!.y;
  expect(await top(generalCard(page))).toBeLessThan(await top(page.locator("#record-panel section.panel").last()));
});

test("without Google sign-in set up, General has no Google Calendar row", async ({ page }) => {
  // The test Worker has no Google secrets.
  await page.goto("/#/settings");
  await expect(settingNames(page)).toHaveText(["Appearance", "Sound Effects", "First-Load Sound", "Message Sounds", "Animations", "Show Profile Pictures"]);
});

test("a setting's name shows its hint on hover and on keyboard focus, and by touch on a phone", async ({ page, browser }) => {
  const hint = "Play when you press a button, save, delete, change page or get an error.";
  const name = (at: Page) => generalCard(at).getByRole("button", { name: "Sound Effects", exact: true });
  const shown = (at: Page) => at.locator(".hint-tip__text[data-open]");
  await page.goto("/#/settings");
  await expect(shown(page)).toHaveCount(0);
  await name(page).hover();
  await expect(shown(page)).toHaveText(hint);
  await page.mouse.move(0, 0);
  await expect(shown(page)).toHaveCount(0);
  // Tab from the control before it.
  await generalCard(page).getByRole("radio", { checked: true }).focus();
  await page.keyboard.press("Tab");
  await expect(name(page)).toBeFocused();
  await expect(shown(page)).toHaveText(hint);
  await page.keyboard.press("Tab");
  await expect(generalCard(page).getByRole("switch", { name: "Sound Effects" })).toBeFocused();
  await expect(shown(page)).toHaveCount(0);
  await expect(generalCard(page).getByRole("switch", { name: "Sound Effects" })).toHaveAccessibleDescription(hint);

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    const small = await phone.newPage();
    await mockBrowserAuth(small);
    await stubGoogle(small, () => ({ ...notConnected, connected: true, needsReconnect: true }));
    await small.goto("/#/settings");
    await expect(settingNames(small)).toHaveCount(7);
    await expect(settingRow(small, "Google Calendar").getByRole("button", { name: "Reconnect" })).toBeVisible();
    await expectNoCrowding(generalCard(small));
    expect(await small.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await name(small).tap();
    await expect(shown(small)).toHaveText(hint);
    const tip = (await shown(small).boundingBox())!;
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.x + tip.width).toBeLessThanOrEqual(390);
  } finally {
    await phone.close();
  }
});

test("the theme, the sound switches and Animations apply at once and survive a reload", async ({ page }) => {
  await page.goto("/#/settings");
  const saved = (what: string) => page.waitForResponse((response) =>
    response.url().endsWith(`/api/auth/${what}`) && response.request().method() === "PUT" && response.ok());
  const flip = async (name: string, what: string) => {
    const control = generalCard(page).getByRole("switch", { name });
    const before = await control.isChecked();
    const answer = saved(what);
    await control.click();
    await answer;
    await expect(control).toBeChecked({ checked: !before });
    return !before;
  };
  const dark = saved("appearance");
  await generalCard(page).getByRole("radio", { name: "Dark" }).click();
  await dark;
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const kept = {
    "Sound Effects": await flip("Sound Effects", "sounds"),
    "First-Load Sound": await flip("First-Load Sound", "sounds"),
    "Message Sounds": await flip("Message Sounds", "sounds"),
    Animations: await flip("Animations", "animations"),
  };
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(generalCard(page).getByRole("radio", { name: "Dark" })).toBeChecked();
  for (const [name, on] of Object.entries(kept))
    await expect(generalCard(page).getByRole("switch", { name }), name).toBeChecked({ checked: on });
});

test("Connect returns to Settings showing Connected, and Disconnect goes back", async ({ page }) => {
  // The connected line names the CRM as it is named now.
  await browserDb((db) => db.insert(settings).values({ key: "company", value: { name: "Example Catering", crmName: "Ace CRM" } }));
  let status = notConnected;
  await stubGoogle(page, () => status);
  await page.goto("/#/settings");
  const row = settingRow(page, "Google Calendar");
  await expect(row).toContainText("Not connected.");
  status = { ...notConnected, connected: true, lastSyncedAt: "2026-12-10T15:00:00.000Z" };
  await row.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(row.getByRole("status")).toContainText("Google Calendar connected.");
  // The result shows once: it leaves the address, so a reload doesn't repeat it.
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(row).toContainText("Connected. Your Ace CRM events are copied");
  await expect(row.getByRole("button", { name: "Connect", exact: true })).toHaveCount(0);
  status = notConnected;
  await row.getByRole("button", { name: "Disconnect" }).click();
  await expect(row).toContainText("Not connected.");
  await expect(row.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
});

test("a failed or replayed callback shows the failure on Settings, and a refused token offers Reconnect", async ({ page }) => {
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings?google=failed");
  const row = settingRow(page, "Google Calendar");
  await expect(row.getByRole("alert")).toHaveText("Google Calendar couldn't be connected. Try again.");
  await expect(row.getByRole("button", { name: "Reconnect" })).toBeVisible();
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
    await expect(cards(page)).toHaveText(["General", "My Notifications", "Keyboard Shortcuts"]);
    await expect(settingRow(page, "Google Calendar").getByRole("button", { name: "Connect", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company Settings" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("an old calendar feed address is gone: 410, and no events", async ({ page }) => {
  const answer = await page.request.get(`/api/calendar/feed/${"a".repeat(43)}.ics`);
  expect(answer.status()).toBe(410);
  expect(await answer.text()).not.toContain("VCALENDAR");
});

test("Settings fits at 1280×800 with the editor open, and General's title can be shown", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubGoogle(page, () => ({ ...notConnected, connected: true, needsReconnect: true }));
  await page.goto("/#/settings");
  await expect(settingNames(page)).toHaveCount(7);
  await startEditing(page);
  await expect(settingRow(page, "Google Calendar").getByRole("button", { name: "Reconnect" })).toBeVisible();
  await expect(settingRow(page, "Google Calendar").getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expectNoCrowding(generalCard(page));
  await expectNoCrowding(page.locator(".fixed-page-header"));
  await expectNoCrowding(strip(page));
  // The title is off until the editor's switch turns it on.
  const show = (await blockTab(page, "General", "Content")).getByRole("checkbox", { name: "Show Header" });
  await expect(show).not.toBeChecked();
  await expect(cards(page).first()).toBeHidden();
  await show.check();
  await expect(cards(page).first()).toBeVisible();
  await saveAndExit(page);
  await page.reload();
  await expect(cards(page).first()).toHaveText("General");
  await expect(cards(page).first()).toBeVisible();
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
  await card.getByRole("button", { name: "Change New Task (Windows), Now N" }).click();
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
const animationsRow = (page: Page) => settingRow(page, "Animations");
const showAnimations = (page: Page) => animationsRow(page).getByRole("switch", { name: "Animations" });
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
    await expect(animationsRow(page)).not.toContainText("Your device is set to reduce motion.");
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
    await page.getByRole("checkbox", { name: "Task Assigned Email" }).click();
    await expect(page.locator(".app-toast")).toContainText("Saved · Task Assigned");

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
    await expect(animationsRow(page).getByRole("alert")).toBeVisible();
    await expect(showAnimations(page)).toBeChecked();
    expect(await page.locator("html").getAttribute("data-motion")).toBeNull();
  });
});

test.describe("Animations with the device set to reduce motion", () => {
  test.use({ playEntrance: true, reducedMotion: "reduce" });

  test("nothing moves with the switch on, and the row says why", async ({ page }) => {
    await watchMotion(page);
    await page.goto("/#/settings");
    await expect(showAnimations(page)).toBeChecked();
    await expect(animationsRow(page)).toContainText("Your device is set to reduce motion.");
    await expect(page.locator("#splash")).toHaveCount(0);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
    await expect(page).toHaveURL(/#\/events/);
    await expect(page.locator("#main-content h1").first()).toBeVisible();
    expect(await motion(page)).toEqual([]);
    await page.goto("/#/settings");
    await page.setViewportSize({ width: 1280, height: 800 });
    await startEditing(page);
    await expect(showAnimations(page)).toBeVisible();
    await expectNoCrowding(animationsRow(page));
    await cancelEditing(page);
  });
});

// A stored layout can lack its table and field box parts (one a migration
// copied), name cards the page no longer has and hold an empty row.
test("Settings with an older stored layout opens with General on top and no empty row, and a row removed or added in edit mode saves", async ({ page }) => {
  const KEY = "settings.notifications";
  const line = (height: number) => ({ height, cols: [10000], merges: [], stacks: [] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await browserDb((db) => db.insert(uiLayout).values({
    pageKey: KEY,
    layout: {
      version: 8,
      grid: { rows: [line(200), line(300), line(200)] },
      blocks: [builtin("email-settings", 0, 1), builtin("sounds", 0, 2)],
    } as unknown as LayoutDoc,
  }));
  const rows = () => browserDb(async (db) => ((await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0].layout as LayoutDoc).grid.rows.length);
  await page.goto("/#/settings");
  await expect(viewBlock(page, KEY, "email-settings")).toBeVisible();
  // Notifications sits right under General, with no gap for the empty row.
  const gap = async () => {
    const general = await boxOf(viewBlock(page, KEY, "general"));
    return (await boxOf(viewBlock(page, KEY, "email-settings"))).y - general.y - general.height;
  };
  expect(await gap()).toBeGreaterThanOrEqual(0);
  expect(await gap()).toBeLessThanOrEqual(24);
  await expect(cards(page)).toHaveText(["General", "My Notifications", "Keyboard Shortcuts"]);

  // The editor shows General's row, the empty one, Notifications' and the shortcuts'.
  await startEditing(page);
  const panel = await openGridPanel(page);
  await expectNoCrowding(page.locator(".editor-top-bar"));
  await expectNoCrowding(panel);
  // The panel's actions are for the row picked in its map.
  await (await gridRow(page, 2)).getByRole("button", { name: "Remove Row 2", exact: true }).click();
  await saveAndExit(page);
  await page.reload();
  await expect(viewBlock(page, KEY, "email-settings")).toBeVisible();
  const kept = await rows();
  expect(kept).toBe(3);
  expect(await gap()).toBeLessThanOrEqual(24);

  // A row added and left empty is kept for the editor and never drawn outside it.
  const before = (await measure(viewGrid(page, KEY))).rows.length;
  await startEditing(page);
  await (await openGridPanel(page)).getByRole("button", { name: "+ Add Row" }).click();
  await saveAndExit(page);
  expect(await rows()).toBe(kept + 1);
  expect((await measure(viewGrid(page, KEY))).rows).toHaveLength(before);
});
