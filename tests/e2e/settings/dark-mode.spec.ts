import type { Locator } from "@playwright/test";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { pageLoaded } from "../loading";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper } from "../fixtures";
import { proposals } from "../../../worker/db/schema";
import type { BlockStyle } from "../../../shared/layout";
import { contrastRatio, MIN_CONTRAST } from "../../../shared/contrast";
import { darkBand } from "../../../shared/dark-colors";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { generalCard } from "./general-card";

// Dark mode (Settings' Appearance row) on the real Worker and database.

const theme = (page: Page) => page.locator("html").getAttribute("data-theme");

async function choose(page: Page, name: "Light" | "Dark" | "Match My Device") {
  await page.goto("/#/settings");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/appearance") && response.request().method() === "PUT" && response.ok());
  await generalCard(page).getByRole("radio", { name }).click();
  await saved;
}

// "rgb(1, 2, 3)" as #010203.
const toHex = (rgb: string) => `#${(rgb.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
const style = (locator: Locator, property: "color" | "backgroundColor") =>
  locator.evaluate((element, name) => getComputedStyle(element)[name], property).then(toHex);

test("a new person starts on Match my device; Dark switches at once and follows them to another browser", async ({ page, browser }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/#/settings");
  const card = generalCard(page);
  await expect(card.getByRole("radio", { name: "Match My Device" })).toHaveAttribute("aria-checked", "true");
  // The choices and their order.
  await expect(card.getByRole("radio")).toHaveText(["Light", "Dark", "Match My Device"]);
  expect(await theme(page)).toBeNull();

  await card.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => style(page.locator("body"), "backgroundColor")).toBe("#101214");
  await expect(card.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");

  // Another browser: nothing remembered there, so it opens in Dark once signed in.
  const other = await browser.newContext({ colorScheme: "light" });
  try {
    const second = await other.newPage();
    await mockBrowserAuth(second);
    await second.goto("/#/");
    await expect(second.locator("html")).toHaveAttribute("data-theme", "dark");
    // And it opens straight in Dark on the next load, before anything is fetched.
    await second.reload();
    await expect(second.locator("html")).toHaveAttribute("data-theme", "dark");
  } finally {
    await other.close();
  }
});

test("on a dark device a new person sees Dark with no choice made, and the app follows the device without a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  // What the browser kept while Light was where everyone started is no choice.
  await page.addInitScript(() => localStorage.setItem("flowbase.appearance", "light"));
  await page.goto("/#/settings");
  const card = generalCard(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(card.getByRole("radio", { name: "Match My Device" })).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => style(page.locator("body"), "backgroundColor")).toBe("#101214");

  // The device switches to light and back: the app follows, on the same page.
  await page.evaluate(() => { (window as Window & { stayed?: boolean }).stayed = true; });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await expect.poll(() => style(page.locator("body"), "backgroundColor")).toBe("#f7faf6");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => (window as Window & { stayed?: boolean }).stayed)).toBe(true);
  await expect(card.getByRole("radio", { name: "Match My Device" })).toHaveAttribute("aria-checked", "true");

  // A reload paints Dark before the app loads: nothing was fetched yet.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await startEditing(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(generalCard(page).getByRole("radio", { name: "Match My Device" })).toHaveAttribute("aria-checked", "true");
  await expectNoCrowding(generalCard(page));
});

test("a browser that remembers nothing shows the sign-in page in the device's mode", async ({ browser }) => {
  for (const colorScheme of ["dark", "light"] as const) {
    const context = await browser.newContext({ colorScheme });
    try {
      const visitor = await context.newPage();
      await mockBrowserAuth(visitor, { signedIn: false });
      // The root address is the public home page; the sign-in page has its own.
      await visitor.goto("/#/sign-in");
      await expect(visitor.getByRole("heading", { name: "Sign in to Flowbase" })).toBeVisible();
      await expect(visitor.locator(colorScheme === "dark" ? "html[data-theme='dark']" : "html:not([data-theme='dark'])")).toHaveCount(1);
      await expect.poll(() => style(visitor.locator("body"), "backgroundColor")).toBe(colorScheme === "dark" ? "#101214" : "#f7faf6");
      await expect.poll(() => style(visitor.locator(".auth-card"), "backgroundColor")).toBe(colorScheme === "dark" ? "#1a1d20" : "#ffffff");
    } finally {
      await context.close();
    }
  }
});

test("Light picked on a dark device stays Light there and on every other device", async ({ page, browser }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#/settings");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await choose(page, "Light");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await expect(generalCard(page).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  // It stays through a reload and a change of the device's setting.
  await page.reload();
  await expect(generalCard(page).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");

  // Another dark device, which still remembers Dark from before: Light once signed in, and on the next load.
  const other = await browser.newContext({ colorScheme: "dark" });
  try {
    const second = await other.newPage();
    await mockBrowserAuth(second);
    await second.addInitScript(() => localStorage.setItem("flowbase.appearance", "dark"));
    await second.goto("/#/settings");
    await expect(generalCard(second).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    await expect(second.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await second.reload();
    await expect(generalCard(second).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    await expect(second.locator("html")).not.toHaveAttribute("data-theme", "dark");
  } finally {
    await other.close();
  }
});

test("Match my device follows the device and changes when the device switches", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await choose(page, "Match My Device");
  expect(await theme(page)).toBeNull();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
});

test("an Oreo organizer with a custom accent keeps its band in that hue with readable words in Dark", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const accent = "#7c3aed";
  const doc = rowsDoc([row([10000], 3000)], [builtin("event-notes", 0, 0, 1, 1, { style: { preset: "oreo", accent } as BlockStyle })]);
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await putLayout(page, "events.detail", doc)).status).toBe(200);
  await choose(page, "Dark");
  await page.goto(`/#/events/${fallGala().id}`);
  const heading = viewBlock(page, "events.detail", "event-notes").locator(":is(.section-heading, .panel-heading, .block-heading)").first();
  await expect(heading).toBeVisible();
  const band = await style(heading, "backgroundColor");
  expect(band).toBe(darkBand(accent));
  const title = (await heading.locator("h2, h3").count()) ? heading.locator("h2, h3").first() : heading;
  const words = await style(title, "color");
  expect(contrastRatio(words, band)).toBeGreaterThanOrEqual(MIN_CONTRAST);
});

test("a proposal's client preview looks the same in Dark as in Light", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const proposal = "f0000000-0000-4000-8000-000000000816";
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  const preview = async () => {
    await page.goto(`/#/proposals/${proposal}/edit?new=template`);
    await page.getByRole("button", { name: "Client Preview" }).click();
    const sheet = page.locator("svg.document-preview-page").first();
    await expect(sheet).toBeVisible();
    // App chrome follows the theme and can lie over the sheet: the preview's
    // sticky bar across its top once the sheet scrolls into view, and the
    // action bar floating at the bottom of the page. Both are masked, so only
    // the paper is compared.
    const chrome = [page.locator(".structured-preview-bar"), page.locator(".action-bar-host")];
    await expect(chrome[1]).toBeVisible();
    return sheet.screenshot({ animations: "disabled", mask: chrome, maskColor: "#ff00ff" });
  };
  const light = await preview();
  await choose(page, "Dark");
  const dark = await preview();
  // In Dark the paper opts back into light form controls and scrollbars.
  await expect(page.locator(".document-preview-pages")).toHaveCSS("color-scheme", "light");
  expect(await theme(page)).toBe("dark");
  expect(dark.equals(light)).toBe(true);
});

// Every visible piece of text on the main pages reads at 4.5:1 (3:1 when
// large) against what is drawn behind it.
async function lowContrast(page: Page, root = "#main-content") {
  return page.evaluate((root) => {
    const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
    const channel = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const luminance = ([r, g, b]: number[]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const backdrop = (element: Element | null): number[] | null => {
      for (let at = element; at; at = at.parentElement) {
        const css = getComputedStyle(at);
        if (css.backgroundImage !== "none") return null;
        const [r, g, b, a = 1] = parse(css.backgroundColor);
        if (a >= 1) return [r, g, b];
        if (a > 0) return null;
      }
      return [255, 255, 255];
    };
    const low: string[] = [];
    const walker = document.createTreeWalker(document.querySelector(root) ?? document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      if (!element || !node.textContent?.trim() || element.closest("[aria-hidden='true'], .sr-only, :disabled, [aria-disabled='true'], .theme-light")) continue;
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      let faded = false;
      for (let at: Element | null = element; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < 1) faded = true;
      if (faded) continue;
      const css = getComputedStyle(element);
      const [r, g, b, a = 1] = parse(css.color);
      const behind = backdrop(element);
      if (a < 1 || !behind) continue;
      const [x, y] = [luminance([r, g, b]), luminance(behind)].sort((p, q) => q - p);
      const ratio = (x + 0.05) / (y + 0.05);
      const size = parseFloat(css.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(css.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) low.push(`${node.textContent.trim().slice(0, 40)}: ${ratio.toFixed(2)} (${css.color} on rgb(${behind.join(", ")}))`);
    }
    return low;
  }, root);
}

test("text on Dashboard, Leads and an event page meets AA contrast in Dark", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await choose(page, "Dark");
  for (const path of ["/#/", "/#/leads", `/#/events/${fallGala().id}`]) {
    await page.goto(path);
    await expect(page.locator("#main-content h1").first()).toBeVisible();
    await pageLoaded(page);
    expect(await lowContrast(page), path).toEqual([]);
  }
});

// In Light the field labels of every form are a lighter gray than AA asks: --field-label.
const lightFieldLabel = "rgb(122, 135, 127)";
test("Company Settings › Defaults meets AA contrast in Dark, and in Light but for its field labels, its readiness chips and icons too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const name of ["Light", "Dark"] as const) {
    await choose(page, name);
    await page.goto("/#/company-settings/company?tab=defaults");
    await expect(page.locator("[data-readiness-kind]")).toHaveCount(5);
    expect(await theme(page)).toBe(name === "Dark" ? "dark" : null);
    const low = await lowContrast(page, ".settings-cards");
    expect(name === "Light" ? low.filter((text) => !text.includes(`(${lightFieldLabel} on `)) : low, name).toEqual([]);
    for (const icon of await page.locator(".settings-cards .section-icon").all())
      expect(contrastRatio(await style(icon, "color"), await style(icon, "backgroundColor")), name).toBeGreaterThanOrEqual(MIN_CONTRAST);
  }
});

// Dark's page is neutral graphite and its sidebar a deep green. Green marks
// the sidebar and the main button only, so record links are grey; each status
// has its own colours.
test("an event page in Dark has a deep green sidebar apart from a graphite page, grey record links and its status colours", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await choose(page, "Dark");
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator("#main-content h1").first()).toBeVisible();

  const sidebar = await style(page.locator("aside.sidebar"), "backgroundColor");
  const background = await style(page.locator("body"), "backgroundColor");
  expect(sidebar).toBe("#113127");
  expect(background).toBe("#101214");
  // Green, and clearly not the page's shade.
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(sidebar.slice(at, at + 2), 16));
  expect(green).toBeGreaterThan(red * 2);
  expect(green).toBeGreaterThan(blue);
  expect(contrastRatio(sidebar, background)).toBeGreaterThan(1.25);
  expect(await style(page.locator(".primary-nav a").first(), "color")).toBe("#c6d8ce");

  // A record link: grey words on a grey bubble with a grey edge.
  const link = page.locator('#main-content .record-bubble[data-record-kind="client"]').first();
  await expect(link).toBeVisible();
  expect(await style(link, "color")).toBe("#dbe2ea");
  expect(await style(link, "backgroundColor")).toBe("#262b31");
  expect(await link.evaluate((element) => getComputedStyle(element).borderTopColor).then(toHex)).toBe("#414a54");

  // The status pill and the main button keep their colours.
  const pill = page.locator("#main-content .status-pill--preparation").first();
  await expect(pill).toBeVisible();
  expect(await style(pill, "backgroundColor")).toBe("#3f2623");
  expect(await style(pill, "color")).toBe("#f5b3aa");
  expect(await style(page.locator("#main-content .btn-primary").first(), "backgroundColor")).toBe("#2f7d5d");

  // Cards and the page's text are graphite, with nothing of the old green cast.
  expect(await style(page.locator("#main-content section.panel").first(), "backgroundColor")).toBe("#1a1d20");
  expect(await style(page.locator("#main-content h1").first(), "color")).toBe("#e6e9ec");

  await startEditing(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const heading = page.locator("#main-content .record-page-heading").first();
  await expect(heading).toBeVisible();
  await expectNoCrowding(heading);
});

test("Light looks as it did: the pale green page, white cards, the dark sidebar and green record links", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator("#main-content h1").first()).toBeVisible();
  expect(await theme(page)).toBeNull();
  expect(await style(page.locator("body"), "backgroundColor")).toBe("#f7faf6");
  expect(await style(page.locator("aside.sidebar"), "backgroundColor")).toBe("#202c27");
  expect(await style(page.locator(".primary-nav a").first(), "color")).toBe("#bfcac3");
  expect(await style(page.locator("#main-content section.panel").first(), "backgroundColor")).toBe("#ffffff");
  expect(await style(page.locator("#main-content h1").first(), "color")).toBe("#202c27");
  const link = page.locator('#main-content .record-bubble[data-record-kind="client"]').first();
  await expect(link).toBeVisible();
  expect(await style(link, "backgroundColor")).toBe("#eef6f0");
  expect(await style(page.locator("#main-content .btn-primary").first(), "backgroundColor")).toBe("#327459");
  const pill = page.locator("#main-content .status-pill--preparation").first();
  expect(await style(pill, "backgroundColor")).toBe("#f3d9d5");
  expect(await style(pill, "color")).toBe("#8c3a31");
});

test("Settings fits at 1280×800 in Dark with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await choose(page, "Dark");
  await startEditing(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const card = generalCard(page);
  await expect(card.getByRole("radio", { name: "Match My Device" })).toBeVisible();
  await expectNoCrowding(card);
});
