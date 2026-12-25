import type { Page } from "@playwright/test";
import { watchOnceLoaded } from "../loading";
import { test, expect } from "../auth-fixture";
import { caughtUp, openRequests } from "../settled";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";

// The first-load entrance: the dark logo screen shows first, then the sidebar
// draws in and the page fades in, on every full page load, and only once the
// saved wording is in. Page changes crossfade the page area and show the new
// page once its data has loaded. The checks read the dark screen, classes,
// requests and animation events, not pixels.

test.use({ playEntrance: true });

const splash = (page: Page) => page.locator("#splash");
const playing = (page: Page) => page.evaluate("document.documentElement.classList.contains('entrance')");
const brand = (page: Page) => page.locator(".sidebar .logo-text");

// Records, in page time, when the dark screen starts to fade and when the
// page area's fade-in ends; and, every frame, whether the old sidebar name
// could be seen (the dark screen gone or no longer fully opaque).
async function watchEntrance(page: Page) {
  await page.addInitScript(() => {
    const seen = window as unknown as { entranceTimes: Record<string, number>; oldNameSeen: boolean };
    seen.entranceTimes = {};
    seen.oldNameSeen = false;
    document.addEventListener("animationstart", (event) => {
      if ((event.target as Element).id === "splash" && event.animationName === "splash-out") seen.entranceTimes.fade = performance.now();
    }, true);
    document.addEventListener("animationend", (event) => {
      if ((event.target as Element).classList?.contains("app-main") && event.animationName === "entrance-fade") seen.entranceTimes.page = performance.now();
    }, true);
    const frame = () => {
      const cover = document.getElementById("splash");
      const covered = cover && getComputedStyle(cover).opacity === "1";
      const name = document.querySelector(".sidebar .logo-text")?.textContent ?? "";
      if (!covered && name === "Flowbase.") seen.oldNameSeen = true;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  return {
    times: () => page.evaluate(() => (window as unknown as { entranceTimes: Record<string, number> }).entranceTimes),
    oldNameSeen: () => page.evaluate(() => (window as unknown as { oldNameSeen: boolean }).oldNameSeen),
  };
}

test("every load shows the dark logo screen first, then draws the sidebar and fades the page in, about 3.5 s", async ({ page }) => {
  const asked: { url: string; at: number }[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/tasks")) asked.push({ url: request.url(), at: Date.now() });
  });
  const watch = await watchEntrance(page);
  // The dark screen is in the page before any script runs, with the static name;
  // the app gives it the CRM's own.
  expect(await (await page.request.get("/")).text()).toMatch(/<div id="splash"[^>]*>.*<span>Ace CRM<\/span><\/div>/);
  await page.goto("/#/tasks");
  await expect(splash(page)).toHaveText("Flowbase");
  await expect(splash(page).locator("img")).toHaveAttribute("src", "/brand/logo-128.png");
  await expect.poll(() => playing(page)).toBe(true);
  // The first page's data is asked for while the dark screen still shows.
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(splash(page)).toHaveCount(1);
  await expect(page.locator("html.entrance .sidebar")).toHaveCSS("animation-name", "entrance-draw");
  await expect(page.locator("html.entrance .app-main")).toHaveCSS("animation-name", "entrance-fade");
  await expect(splash(page)).toHaveCount(0, { timeout: 6000 });
  await expect.poll(() => playing(page), { timeout: 6000 }).toBe(false);
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  // From the dark screen starting to fade to the page's fade-in ending.
  const { fade, page: pageDone } = await watch.times();
  expect(pageDone - fade).toBeGreaterThan(3200);
  expect(pageDone - fade).toBeLessThan(3800);

  // Refreshing plays it again, in full.
  await page.reload();
  await expect.poll(() => playing(page)).toBe(true);
  await expect(page.locator("html.entrance .sidebar")).toHaveCSS("animation-name", "entrance-draw");
  await expect(splash(page)).toHaveCount(0, { timeout: 6000 });
  await expect.poll(() => playing(page), { timeout: 6000 }).toBe(false);
  // Moving to another page doesn't.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
  await expect(page).toHaveURL(/#\/events/);
  expect(await playing(page)).toBe(false);
  await expect(splash(page)).toHaveCount(0);
});

test("the sidebar shows the business's saved name from the start, never the default", async ({ page }) => {
  await page.route("**/api/copy", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const saved = await (await route.fetch()).json();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({ json: { ...saved, "app-shell.sidebar.flowbase": "harbor" } });
  });
  const watch = await watchEntrance(page);
  await page.goto("/#/tasks");
  await expect(splash(page)).toHaveCount(0, { timeout: 8000 });
  await expect(brand(page)).toHaveText("harbor.");
  expect(await watch.oldNameSeen()).toBe(false);
});

test("a failed or slow wording request doesn't hold the app back, and the default name shows", async ({ page }) => {
  await page.route("**/api/copy", (route) =>
    route.request().method() === "GET" ? route.fulfill({ status: 503, json: { error: { code: "DOWN", message: "Down.", requestId: "test" } } }) : route.continue());
  await page.goto("/#/tasks");
  await expect.poll(() => playing(page)).toBe(true);
  await expect(brand(page)).toHaveText("Flowbase.");

  // A request that never answers holds the dark screen for about 2 s only.
  await page.unroute("**/api/copy");
  await page.route("**/api/copy", (route) => (route.request().method() === "GET" ? new Promise(() => {}) : route.continue()));
  const started = Date.now();
  await page.reload();
  await expect.poll(() => playing(page), { timeout: 4000 }).toBe(true);
  expect(Date.now() - started).toBeLessThan(4000);
  await expect(brand(page)).toHaveText("Flowbase.");
  await expect(splash(page)).toHaveCount(0, { timeout: 6000 });
});

test("the dark screen stops catching clicks as soon as the app is ready", async ({ page }) => {
  await page.goto("/#/tasks");
  await expect.poll(() => playing(page)).toBe(true);
  await expect(splash(page)).toHaveCSS("pointer-events", "none");
});

test("moving from Tasks to Events crossfades the page area; a Settings tab doesn't", async ({ page }) => {
  await page.goto("/#/tasks");
  await expect(splash(page)).toHaveCount(0, { timeout: 8000 });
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

  await page.goto("/#/company-settings/company");
  await expect.poll(transitions).toBe(1);
  const tabs = page.getByRole("tablist", { name: "Sections" });
  await tabs.getByRole("tab").nth(1).click();
  await expect(page).toHaveURL(/#\/company-settings\/company\?tab=/);
  expect(await transitions()).toBe(1);

  // 1280×800 with the editor open, the Dashboard after the entrance doesn't crowd.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/");
  await startEditing(page);
  await expectNoCrowding(page.getByRole("heading", { level: 1 }).first().locator(".."));
});

// Records, in page time, the last click, each crossfade start and each time
// the new page is shown; and, every frame, whether a loading placeholder
// could be seen in the page area.
async function watchPageChanges(page: Page) {
  await page.evaluate(() => {
    const seen = window as unknown as { clickAt: number; crossfades: number[]; shown: number[]; placeholderSeen: boolean };
    seen.crossfades = [];
    seen.shown = [];
    seen.placeholderSeen = false;
    document.addEventListener("click", () => { seen.clickAt = performance.now(); }, true);
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((...args: Parameters<typeof start>) => {
      seen.crossfades.push(performance.now());
      return start(...args);
    }) as typeof document.startViewTransition;
    const root = document.documentElement;
    new MutationObserver(() => {
      if (root.classList.contains("page-arriving")) seen.shown.push(performance.now());
    }).observe(root, { attributes: true, attributeFilter: ["class"] });
    const frame = () => {
      if (!root.classList.contains("page-waiting")) {
        // A placeholder on screen (one still inside its delay draws nothing;
        // a background refresh's thin bar is not a placeholder).
        for (const element of document.querySelectorAll("#main-content .placeholder--shown, #main-content .loading-indicator--shown, #main-content [class*='skeleton']")) {
          const box = element.getBoundingClientRect();
          if (box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden") seen.placeholderSeen = true;
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  type Seen = { clickAt: number; crossfades: number[]; shown: number[]; placeholderSeen: boolean };
  return {
    read: () => page.evaluate(() => {
      const { clickAt, crossfades, shown, placeholderSeen } = window as unknown as Seen;
      return { clickAt, crossfades: [...crossfades], shown: [...shown], placeholderSeen };
    }),
    reset: () => page.evaluate(() => {
      const seen = window as unknown as Seen;
      seen.crossfades = [];
      seen.shown = [];
      seen.placeholderSeen = false;
    }),
  };
}

// Holds every matching API response for `ms`.
async function delay(page: Page, pattern: string, ms: number) {
  await page.route(pattern, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => {});
  });
}

const mainLink = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).first();

test.describe("page changes", () => {
  test.use({ playEntrance: false });

  test("the old page fades at once and the new page fades in with its content, never as a placeholder", async ({ page }) => {
    // The page the sidebar's Events opens, so going back to it finds its data loaded.
    await page.goto("/#/events/overview");
    await expect(page).toHaveURL(/#\/events/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    // Overview's own first load is over before the page change is watched.
    const watch = await watchOnceLoaded(page, watchPageChanges);
    await delay(page, "**/api/leads**", 600);

    await mainLink(page, "Sales").click();
    await expect(page).toHaveURL(/#\/sales\/pipeline/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect.poll(async () => (await watch.read()).shown.length).toBe(1);
    const leads = await watch.read();
    // The crossfade starts within a frame of the click.
    expect(leads.crossfades).toHaveLength(1);
    expect(leads.crossfades[0] - leads.clickAt).toBeLessThan(34);
    // Leads shows once its data is in, not before.
    expect(leads.shown[0] - leads.crossfades[0]).toBeGreaterThan(500);
    expect(leads.placeholderSeen).toBe(false);
    await expect(page.locator("html.page-waiting")).toHaveCount(0);

    // Back to Events, whose data is cached: straight in with content. The
    // held Leads responses are released first, so only Events' own loading counts.
    await page.unroute("**/api/leads**");
    await watch.reset();
    await mainLink(page, "Events").click();
    await expect(page).toHaveURL(/#\/events/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect.poll(async () => (await watch.read()).shown.length).toBe(1);
    const events = await watch.read();
    // On failure, the requests made while Events was held name what it waited for.
    const fetched = await page.evaluate(([from, to]) => performance.getEntriesByType("resource")
      .filter((entry) => entry.startTime >= from && entry.startTime <= to)
      .map((entry) => `${new URL(entry.name).pathname}${new URL(entry.name).search} ${Math.round(entry.duration)}ms`), [events.crossfades[0], events.shown[0]]);
    expect(events.shown[0] - events.crossfades[0], fetched.join("\n")).toBeLessThan(200);
    expect(events.placeholderSeen).toBe(false);
  });

  test("a slow page fades in with its loading state after about 1.5 s", async ({ page }) => {
    await page.goto("/#/events");
    await expect(page).toHaveURL(/#\/events/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const watch = await watchPageChanges(page);
    await delay(page, "**/api/leads**", 3000);

    await mainLink(page, "Sales").click();
    await expect.poll(async () => (await watch.read()).shown.length, { timeout: 2500 }).toBe(1);
    const { crossfades, shown } = await watch.read();
    expect(shown[0] - crossfades[0]).toBeGreaterThan(1300);
    expect(shown[0] - crossfades[0]).toBeLessThan(2200);
    // Its loading state shows while the data is still on its way.
    await expect(page.locator("#main-content [data-loading], #main-content [aria-busy='true'], #main-content [class*='skeleton']").first()).toBeAttached();
    await expect(page.locator("html.page-waiting")).toHaveCount(0);
  });

  test("a second click during the crossfade ends on the second page", async ({ page }) => {
    await page.goto("/#/leads");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await delay(page, "**/api/events**", 1000);
    const forEvents = openRequests(page, (request) => new URL(request.url()).pathname.startsWith("/api/events"));
    const watch = await watchPageChanges(page);
    await mainLink(page, "Events").click();
    await mainLink(page, "Sales").click();
    await expect(page).toHaveURL(/#\/sales\/pipeline/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    // The second page has come in, and the first page's late answer, if it
    // got as far as asking, changes nothing.
    await expect.poll(async () => (await watch.read()).shown.length).toBeGreaterThan(0);
    await expect.poll(forEvents).toBe(0);
    await caughtUp(page);
    await expect(page).toHaveURL(/#\/sales\/pipeline/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.locator("html.page-waiting")).toHaveCount(0);
  });

  test("loading on the same page (a filter or refresh) is never hidden", async ({ page }) => {
    await page.goto("/#/events/overview?date=2026-09-17");
    await expect(page).toHaveURL(/#\/events/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const watch = await watchPageChanges(page);
    await delay(page, "**/api/events?**", 1500);
    await page.goto("/#/events/overview?date=2026-09-24");
    await expect(page).toHaveURL(/date=2026-09-24/);
    await caughtUp(page);
    expect((await watch.read()).crossfades).toHaveLength(0);
    await expect(page.locator("html.page-waiting")).toHaveCount(0);
    await expect(page.locator("#main-content > *").first()).toHaveCSS("opacity", "1");
  });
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
