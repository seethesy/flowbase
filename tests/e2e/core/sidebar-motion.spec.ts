import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";

// The sidebar slides between wide and the icon rail when the person collapses
// or expands it, the page's left edge moving with it; on a phone it slides in
// from the left and back out. The first load, a reload and reduce motion show
// it at once.

type Sample = { at: number; width: number; right: number; pageLeft: number; tallest: number };

// Presses the button named `name` and reads the sidebar on every frame for
// `ms`: its width and right edge, the page area's left edge, and the tallest
// label measured in lines (a label that wrapped reads 2 or more).
function pressAndSample(page: Page, name: string, ms = 450): Promise<Sample[]> {
  return page.evaluate(
    ({ name, ms }) =>
      new Promise<Sample[]>((resolve) => {
        const samples: Sample[] = [];
        const read = (start: number) => {
          const sidebar = document.querySelector<HTMLElement>("aside.sidebar")!.getBoundingClientRect();
          const main = document.querySelector<HTMLElement>(".app-main")!.getBoundingClientRect();
          let tallest = 0;
          for (const label of document.querySelectorAll<HTMLElement>("aside.sidebar .primary-nav a > .sidebar-text, aside.sidebar .secondary-nav a > .sidebar-text")) {
            const size = parseFloat(getComputedStyle(label).fontSize);
            tallest = Math.max(tallest, Math.floor(label.scrollHeight / (size * 1.25)));
          }
          samples.push({ at: performance.now() - start, width: sidebar.width, right: sidebar.right, pageLeft: main.left, tallest });
        };
        const button = document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
        const start = performance.now();
        button.click();
        const frame = () => {
          read(start);
          if (performance.now() - start < ms) requestAnimationFrame(frame);
          else resolve(samples);
        };
        requestAnimationFrame(frame);
      }),
    { name, ms },
  );
}

test.describe("on a desktop", () => {
  test.skip(({ isMobile }) => isMobile, "Phones open the sidebar as a drawer instead.");
  test.use({ viewport: { width: 1400, height: 900 }, reducedMotion: "no-preference" });

  test("collapsing slides the sidebar to the icon rail in about 220 ms, labels on one line, the page edge with it", async ({ page }) => {
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar).not.toHaveClass(/collapsed/);
    await expect(sidebar.getByRole("link", { name: "Events" }).first()).toBeVisible();

    const collapsing = await pressAndSample(page, "Collapse sidebar");
    // Part way: between wide and narrow.
    expect(collapsing.some((sample) => sample.width > 80 && sample.width < 230)).toBe(true);
    // Narrow by about 220 ms (with room for a slow frame), not at once.
    const narrow = collapsing.find((sample) => sample.width <= 68.5)!;
    expect(narrow.at).toBeGreaterThan(120);
    expect(narrow.at).toBeLessThan(400);
    for (const sample of collapsing) {
      // The page's left edge moves with the sidebar's right edge.
      expect(Math.abs(sample.pageLeft - sample.right)).toBeLessThanOrEqual(1.5);
      // No label wraps onto a second line.
      expect(sample.tallest).toBeLessThanOrEqual(1);
    }
    await expect(sidebar).toHaveClass(/collapsed/);
    await expect(sidebar.locator(".logo-text")).toBeHidden();
    await expect(sidebar.locator(".nav-label")).toBeHidden();

    // Expanding plays it back, the labels fading in once there is room.
    const expanding = await pressAndSample(page, "Expand sidebar");
    expect(expanding.some((sample) => sample.width > 80 && sample.width < 230)).toBe(true);
    for (const sample of expanding) {
      expect(Math.abs(sample.pageLeft - sample.right)).toBeLessThanOrEqual(1.5);
      expect(sample.tallest).toBeLessThanOrEqual(1);
    }
    expect(expanding.at(-1)!.width).toBe(240);
    await expect(sidebar.locator(".logo-text")).toBeVisible();
    await expect(sidebar.getByText("WORKSPACE")).toBeVisible();
  });

  test("reloading with the sidebar collapsed shows it collapsed without sliding", async ({ page }) => {
    await page.goto("/#/");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect.poll(() => page.locator("aside.sidebar").evaluate((element) => element.getBoundingClientRect().width)).toBe(68);
    await page.reload();
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar).toHaveClass(/collapsed/);
    // No slide is armed until the person toggles it.
    await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-motion/);
    await expect(sidebar).toHaveCSS("transition-duration", "0s");
    await expect(page.locator(".app-main")).toHaveCSS("transition-duration", "0s");
    expect(await sidebar.evaluate((element) => element.getBoundingClientRect().width)).toBe(68);
  });

  test("at 1280×800 the sidebar's links don't crowd, collapsed or expanded", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    // 1280 wide opens expanded only when the person chose it; start from either.
    const collapsed = /collapsed/.test((await sidebar.getAttribute("class")) ?? "");
    await page.getByRole("button", { name: collapsed ? "Expand sidebar" : "Collapse sidebar" }).click();
    await page.waitForTimeout(300);
    await expectNoCrowding(sidebar);
    await page.getByRole("button", { name: collapsed ? "Collapse sidebar" : "Expand sidebar" }).click();
    await page.waitForTimeout(300);
    await expectNoCrowding(sidebar);
  });
});

test.describe("with reduce motion", () => {
  test.skip(({ isMobile }) => isMobile, "Phones open the sidebar as a drawer instead.");
  test.use({ viewport: { width: 1400, height: 900 }, reducedMotion: "reduce" });

  test("collapsing is instant", async ({ page }) => {
    await page.goto("/#/");
    await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
    const samples = await pressAndSample(page, "Collapse sidebar", 120);
    // Every frame after the press reads either wide or narrow, never between.
    expect(samples.every((sample) => sample.width === 240 || sample.width === 68)).toBe(true);
    expect(samples.at(-1)!.width).toBe(68);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "no-preference" });

  test("opening the menu slides the sidebar in from the left; closing slides it out", async ({ page }) => {
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
    const slide = (name: string) =>
      page.evaluate(
        (name) =>
          new Promise<{ left: number }[]>((resolve) => {
            const samples: { left: number }[] = [];
            const start = performance.now();
            document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click();
            const frame = () => {
              samples.push({ left: document.querySelector("aside.sidebar")!.getBoundingClientRect().left });
              if (performance.now() - start < 450) requestAnimationFrame(frame);
              else resolve(samples);
            };
            requestAnimationFrame(frame);
          }),
        name,
      );

    const opening = await slide("Open navigation");
    expect(opening.some((sample) => sample.left < -10 && sample.left > -230)).toBe(true);
    expect(opening.at(-1)!.left).toBe(0);
    await expect(sidebar).toHaveClass(/mobile-open/);
    await expect(sidebar.getByRole("link", { name: "Events" }).first()).toBeVisible();

    const closing = await slide("Close mobile navigation");
    expect(closing.some((sample) => sample.left < -10 && sample.left > -230)).toBe(true);
    expect(closing.at(-1)!.left).toBeLessThanOrEqual(-240);
    await expect(sidebar).not.toHaveClass(/mobile-open/);
  });
});

test.describe("in a short window", () => {
  test.skip(({ isMobile }) => isMobile, "Phones open the sidebar as a drawer instead.");

  test("WORKSPACE keeps its height, the sidebar scrolls to every link, and the icon rail hides the label", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    const label = sidebar.locator(".nav-label");
    await expect(sidebar.getByRole("link", { name: "Events" }).first()).toBeVisible();
    const tall = (await label.boundingBox())!.height;
    expect(tall).toBeGreaterThan(8);
    await page.setViewportSize({ width: 1280, height: 620 });
    await expect.poll(async () => (await label.boundingBox())!.height).toBe(tall);
    // Nothing of its words is cut off.
    expect(await label.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 1280, height: 500 });
    await expect.poll(async () => (await label.boundingBox())!.height).toBe(tall);
    const links = sidebar.locator(".primary-nav a, .secondary-nav a");
    expect(await links.count()).toBeGreaterThan(5);
    for (const link of await links.all()) {
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport({ ratio: 1 });
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(42);
    }

    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toHaveClass(/collapsed/);
    await expect(label).toBeHidden();
    await expect.poll(async () => (await label.boundingBox())?.height ?? 0).toBeLessThanOrEqual(1);
  });
});
