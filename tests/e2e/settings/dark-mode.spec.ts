import type { Locator } from "@playwright/test";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper } from "../fixtures";
import { proposals } from "../../../worker/db/schema";
import type { BlockStyle } from "../../../shared/layout";
import { contrastRatio, MIN_CONTRAST } from "../../../shared/contrast";
import { darkBand } from "../../../shared/dark-colors";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Dark mode (My settings › Appearance) on the real Worker and database.

const appearanceCard = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Appearance" }) });
const theme = (page: Page) => page.locator("html").getAttribute("data-theme");

async function choose(page: Page, name: "Light" | "Dark" | "Match my device") {
  await page.goto("/#/settings?view=notifications");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/appearance") && response.request().method() === "PUT" && response.ok());
  await appearanceCard(page).getByRole("radio", { name }).click();
  await saved;
}

// "rgb(1, 2, 3)" as #010203.
const toHex = (rgb: string) => `#${(rgb.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
const style = (locator: Locator, property: "color" | "backgroundColor") =>
  locator.evaluate((element, name) => getComputedStyle(element)[name], property).then(toHex);

test("a new person starts in Light; Dark switches at once and follows them to another browser", async ({ page, browser }) => {
  await page.goto("/#/settings?view=notifications");
  const card = appearanceCard(page);
  await expect(card.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  expect(await theme(page)).toBeNull();

  await card.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => style(page.locator("body"), "backgroundColor")).toBe("#111814");
  await expect(card.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");

  // Another browser: nothing remembered there, so it opens in Dark once signed in.
  const other = await browser.newContext();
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

test("Match my device follows the device and changes when the device switches", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await choose(page, "Match my device");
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
    await db.insert(proposals).values({ id: proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  const preview = async (dark: boolean) => {
    await page.goto(`/#/proposals/${proposal}/edit?new=template`);
    await page.getByRole("button", { name: "Client preview" }).click();
    const sheet = page.locator("svg.document-preview-page").first();
    await expect(sheet).toBeVisible();
    // In Dark the paper opts back into light form controls and scrollbars.
    if (dark) await expect(page.locator(".document-preview-pages")).toHaveCSS("color-scheme", "light");
    // The preview's sticky bar (app chrome, themed) can cover the sheet's top
    // once the sheet scrolls into view: masked, so only the paper is compared.
    return sheet.screenshot({ animations: "disabled", mask: [page.locator(".structured-preview-bar")], maskColor: "#ff00ff" });
  };
  const light = await preview(false);
  await choose(page, "Dark");
  const dark = await preview(true);
  expect(await theme(page)).toBe("dark");
  expect(dark.equals(light)).toBe(true);
});

// Every visible piece of text on the main pages reads at 4.5:1 (3:1 when
// large) against what is drawn behind it.
async function lowContrast(page: Page) {
  return page.evaluate(() => {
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
    const walker = document.createTreeWalker(document.getElementById("main-content") ?? document.body, NodeFilter.SHOW_TEXT);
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
  });
}

test("text on Dashboard, Leads and an event page meets AA contrast in Dark", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await choose(page, "Dark");
  for (const path of ["/#/", "/#/leads", `/#/events/${fallGala().id}`]) {
    await page.goto(path);
    await expect(page.locator("#main-content h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await lowContrast(page), path).toEqual([]);
  }
});

test("My settings fits at 1280×800 in Dark with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await choose(page, "Dark");
  await startEditing(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const card = appearanceCard(page);
  await expect(card.getByRole("radio", { name: "Match my device" })).toBeVisible();
  await expectNoCrowding(card);
});
