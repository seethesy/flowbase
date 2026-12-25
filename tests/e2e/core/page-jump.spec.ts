import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { boxOf } from "../box";
import { startEditing } from "../live-edit";

// Back to top and Jump to bottom: round buttons at the bottom right on a page
// taller than two screens, each shown while that end is more than a screen
// away; hidden under a dialog or drawer, in print and in the live editor.

const backToTop = (page: Page) => page.getByRole("button", { name: "Back to Top" });
const jumpToBottom = (page: Page) => page.getByRole("button", { name: "Jump to Bottom" });

// Makes the page about `screens` screens tall with a plain block at its end.
async function pageOf(page: Page, screens: number) {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.evaluate((screens) => {
    const main = document.getElementById("main-content")!;
    const room = screens * window.innerHeight - document.documentElement.scrollHeight;
    const block = document.createElement("div");
    block.id = "long-page-filler";
    block.style.height = `${Math.max(0, room)}px`;
    main.append(block);
  }, screens);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight / window.innerHeight)).toBeGreaterThan(screens - 0.2);
}
const scrollTo = (page: Page, screens: number) => page.evaluate((screens) => window.scrollTo(0, screens * window.innerHeight), screens);
const scrollToEnd = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
const atTop = (page: Page) => page.evaluate(() => window.scrollY);
const fromEnd = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY);

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: "no-preference" });

test("on a page four screens tall, Jump to bottom shows at the top, both part way, Back to top at the end", async ({ page }) => {
  await pageOf(page, 4);
  await expect(jumpToBottom(page)).toBeVisible();
  await expect(backToTop(page)).toBeHidden();
  await scrollTo(page, 1.5);
  await expect(backToTop(page)).toBeVisible();
  await expect(jumpToBottom(page)).toBeVisible();
  await scrollToEnd(page);
  await expect(backToTop(page)).toBeVisible();
  await expect(jumpToBottom(page)).toBeHidden();
  // Icons only, each with its name and a native title.
  await expect(backToTop(page)).toHaveAttribute("title", "Back to Top");
  await expect(backToTop(page)).toHaveText("");
  // The fade, not a pop.
  await expect(backToTop(page)).toHaveCSS("transition-duration", /0\.15s/);
});

test("Back to top scrolls smoothly to the top and Jump to bottom to the end, keeping focus on the buttons", async ({ page }) => {
  await pageOf(page, 4);
  await scrollToEnd(page);
  await expect(backToTop(page)).toBeVisible();
  // Record every scroll position after the press: a smooth scroll passes
  // through the middle rather than jumping.
  await page.evaluate(() => {
    const seen: number[] = [];
    (window as unknown as { seenScroll: number[] }).seenScroll = seen;
    window.addEventListener("scroll", () => seen.push(window.scrollY), { passive: true });
  });
  await backToTop(page).click();
  await expect.poll(() => atTop(page)).toBe(0);
  const end = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  const seen = await page.evaluate(() => (window as unknown as { seenScroll: number[] }).seenScroll);
  expect(seen.some((y) => y > 10 && y < end - 10)).toBe(true);
  await expect(backToTop(page)).toBeHidden();
  // Focus moved to the other button, not to the page.
  await expect(jumpToBottom(page)).toBeFocused();

  await jumpToBottom(page).click();
  await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
  await expect(jumpToBottom(page)).toBeHidden();
  await expect(backToTop(page)).toBeFocused();
});

test("a page shorter than two screens shows neither button", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // Keep the page short whatever the dashboard holds.
  await page.addStyleTag({ content: "#main-content .page-zoom { max-height: 200px; overflow: hidden; }" });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight < 2 * window.innerHeight)).toBe(true);
  await expect(backToTop(page)).toBeHidden();
  await expect(jumpToBottom(page)).toBeHidden();
});

test("with a drawer open the buttons are hidden", async ({ page }) => {
  await pageOf(page, 4);
  await scrollTo(page, 1.5);
  await expect(backToTop(page)).toBeVisible();
  // The shortcut, not the header button: clicking the header would scroll
  // the page back up to reach it.
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator(".page-jump-host")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Closing hands focus back, which may scroll; come back down to check.
  await scrollTo(page, 1.5);
  await expect(backToTop(page)).toBeVisible();
});

test("neither button shows in print or while the live editor is open", async ({ page }) => {
  await pageOf(page, 4);
  await expect(jumpToBottom(page)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".page-jump-host")).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(jumpToBottom(page)).toBeVisible();
  // 1280×800 with the editor open: no buttons over the canvas.
  await startEditing(page);
  await expect(page.locator(".page-jump-host")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the buttons are 44px, 16px from the edge and above the action bar", async ({ page }) => {
    await pageOf(page, 4);
    await scrollTo(page, 1.5);
    await expect(backToTop(page)).toBeVisible();
    const top = (await backToTop(page).boundingBox())!;
    const bottom = (await jumpToBottom(page).boundingBox())!;
    expect(top.width).toBe(44);
    expect(bottom.height).toBe(44);
    expect(Math.round(390 - (bottom.x + bottom.width))).toBe(16);
    const bar = await boxOf(page.locator(".action-bar, .action-bar-icon").first());
    expect(bottom.y + bottom.height).toBeLessThanOrEqual(bar.y);
  });
});
