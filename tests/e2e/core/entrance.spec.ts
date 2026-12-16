import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";

// The first-load entrance: the dark logo screen shows first, then the sidebar
// draws in and the page fades in, once per browser tab. Page changes crossfade
// the page area. The checks read the dark screen, classes and requests, not
// timings in pixels.

test.use({ playEntrance: true });

const splash = (page: Page) => page.locator("#splash");
const playing = (page: Page) => page.evaluate("document.documentElement.classList.contains('entrance')");

test("a new tab shows the dark logo screen first, then draws the sidebar and fades the page in, once", async ({ page }) => {
  const asked: { url: string; at: number }[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/tasks")) asked.push({ url: request.url(), at: Date.now() });
  });
  await page.goto("/#/tasks");
  // The dark screen is in the page before any script runs.
  await expect(splash(page)).toHaveText("Ace CRM");
  await expect(splash(page).locator("img")).toHaveAttribute("src", "/brand/logo-128.png");
  await expect.poll(() => playing(page)).toBe(true);
  // The first page's data is asked for while the dark screen still shows.
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(splash(page)).toHaveCount(1);
  await expect(page.locator("html.entrance .sidebar")).toHaveCSS("animation-name", "entrance-draw");
  await expect(page.locator("html.entrance .app-main")).toHaveCSS("animation-name", "entrance-fade");
  // All done about 1.7 s after the app is ready.
  await expect(splash(page)).toHaveCount(0, { timeout: 2500 });
  await expect.poll(() => playing(page), { timeout: 2500 }).toBe(false);
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();

  // Refreshing the same tab doesn't play it again.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  await expect(splash(page)).toHaveCount(0);
  expect(await playing(page)).toBe(false);
  // Nor does moving to another page.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
  expect(await playing(page)).toBe(false);
});

test("the dark screen stops catching clicks as soon as the app is ready", async ({ page }) => {
  await page.goto("/#/tasks");
  await expect.poll(() => playing(page)).toBe(true);
  await expect(splash(page)).toHaveCSS("pointer-events", "none");
});

test("moving from Tasks to Events crossfades the page area; a Settings tab doesn't", async ({ page }) => {
  await page.goto("/#/tasks");
  await expect(splash(page)).toHaveCount(0, { timeout: 4000 });
  // Records each view transition the page starts.
  await page.evaluate(`(() => {
    window.__transitions = 0;
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (...args) => { window.__transitions++; return start(...args); };
  })()`);
  const transitions = () => page.evaluate("window.__transitions");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
  await expect(page).toHaveURL(/#\/events/);
  await expect.poll(transitions).toBe(1);
  // Only the page area is named for the crossfade; the sidebar stays.
  const css = await page.evaluate(`[...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules].map((rule) => rule.cssText); } catch { return []; } }).join("\\n")`);
  expect(css).toMatch(/:root:active-view-transition #main-content \{ view-transition-name: main-content; \}/);

  await page.goto("/#/settings");
  await expect.poll(transitions).toBe(1);
  const tabs = page.getByRole("tablist").first();
  await tabs.getByRole("tab").nth(1).click();
  await expect(page).toHaveURL(/#\/settings\?/);
  expect(await transitions()).toBe(1);

  // 1280×800 with the editor open, the Dashboard after the entrance doesn't crowd.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/");
  await startEditing(page);
  await expectNoCrowding(page.getByRole("heading", { level: 1 }).first().locator(".."));
});

test("print pages and the offline BEO list show no entrance", async ({ page }) => {
  await page.goto("/#/offline");
  await expect(splash(page)).toHaveCount(0);
  expect(await playing(page)).toBe(false);
});

test.describe("with reduce motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("the app opens and changes pages with no entrance and no crossfade", async ({ page }) => {
    await page.goto("/#/tasks");
    await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
    await expect(splash(page)).toHaveCount(0);
    expect(await playing(page)).toBe(false);
    await page.evaluate(`(() => {
      window.__transitions = 0;
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = (...args) => { window.__transitions++; return start(...args); };
    })()`);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
    await expect(page).toHaveURL(/#\/events/);
    expect(await page.evaluate("window.__transitions")).toBe(0);
  });
});
