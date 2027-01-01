import { test, expect, mockBrowserAuth } from "../auth-fixture";
import type { Page } from "@playwright/test";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Help & resources and Page not found, no
// prototype-era text, and the one-line time tracking notice that is
// dismissed once per person.
const demoWords = /\b(demo|prototype|v0\.1|simulated|sample data)\b/i;
const notice = (page: Page) => page.getByRole("complementary", { name: "Time Tracking" });
const lines = async (page: Page) =>
  notice(page).locator("p").evaluate((p) => Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)));

test("Help & resources and Page not found, with no demo wording, at 1280 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/help");
  await expect(page.getByRole("heading", { name: "Help & Resources", level: 1 })).toBeVisible();
  // Each How do I… line opens its help guide.
  await expect(page.getByRole("link", { name: /Add a lead and send a proposal/ })).toHaveAttribute("href", /^#\/help\/guides\/[0-9a-f-]+$/);
  // Section cards have no landmark name: find them by their headings.
  await expect(page.getByRole("heading", { name: "Who to Contact" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Shortcuts" })).toBeVisible();
  await expect(page.locator("#main-content .shortcut-table")).toContainText("Ctrl+K");
  await expect(page.locator("#main-content")).not.toContainText(demoWords);
  await expect(page.getByRole("heading", { name: "Room to grow" })).toHaveCount(0);
  // Ctrl+K, as Help lists, opens Search anything.
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Search Your Workspace" })).toBeVisible();
  await page.keyboard.press("Escape");
  await startEditing(page);
  await expectNoCrowding(page.locator(".help-links"));
  await expectNoCrowding(page.locator("#main-content .shortcut-table"));
  await cancelEditing(page);

  await page.goto("/#/no-such-page");
  await expect(page).toHaveURL(/#\/no-such-page$/);
  await expect(page.getByRole("heading", { name: "Page Not Found", level: 1 })).toBeVisible();
  await expect(page.locator(".not-found")).toContainText("Nothing lives at /no-such-page.");
  await expect(page.locator("#main-content")).not.toContainText(demoWords);
  await startEditing(page);
  await expectNoCrowding(page.locator(".not-found"));
  await cancelEditing(page);
  await page.getByRole("link", { name: "Back to Dashboard" }).click();
  await expect(page).toHaveURL(/#\/$/);
});

test("the offline page has the app's type sizes, its saved BEOs and Reload", async ({ page }) => {
  await page.goto("/#/offline");
  const heading = page.getByRole("heading", { name: "BEOs available offline", level: 1 });
  await expect(heading).toBeVisible();
  expect(await heading.evaluate((h) => getComputedStyle(h).fontSize)).toBe("24px");
  expect(await page.locator("body").evaluate((b) => getComputedStyle(b).fontFamily)).toMatch(/Inter/);
  await expect(page.getByText("No BEOs are saved on this device.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
});

test("drawers say nothing about simulated changes and the footer nothing about sample data", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/pricing");
  await expect(page.locator(".app-footer")).toBeVisible();
  await expect(page.locator(".app-footer")).not.toContainText(/sample data/i);
  await page.getByRole("button", { name: "New Price" }).first().click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByLabel("Name *")).toBeVisible();
  await expect(drawer).not.toContainText(/simulated/i);
  await expectNoCrowding(drawer.locator(".drawer-head"));
  await drawer.getByRole("button", { name: "Close Dialog" }).click();

  await page.goto("/#/company-settings/staff");
  await expect(page.locator("#main-content")).not.toContainText(/FLOW-\d/);
});

test("the notice is one line, Got it is remembered for the person, and Time Tracking keeps the full text", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/");
  // One line at 1280, with More for the full text.
  await expect(notice(page)).toContainText("Time tracking and click counts are on. Typing is never kept.");
  expect(await lines(page)).toBe(1);
  await notice(page).getByRole("button", { name: "More" }).click();
  await expect(notice(page)).toContainText("time stops when this tab is hidden");
  // What usage analytics counts, how people appear and what it never collects.
  await expect(notice(page)).toContainText("counts clicks on its buttons, workflow steps and errors");
  await expect(notice(page)).toContainText("numbered codes");
  await expect(notice(page)).toContainText("never collects what you type, your notes or audio");
  await notice(page).getByRole("button", { name: "Less" }).click();
  await startEditing(page);
  await expectNoCrowding(notice(page));
  await cancelEditing(page);

  // At most two lines on a phone, below the page's heading rather than above the
  // tabs. The top bar names the page, so the heading holds its buttons.
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await phoneContext.newPage();
  await mockBrowserAuth(phone);
  await phone.goto("/#/");
  await expect(notice(phone)).toBeVisible();
  expect(await lines(phone)).toBeLessThanOrEqual(2);
  const headingBottom = await phone.locator(".page-heading").first().evaluate((heading) => heading.getBoundingClientRect().bottom);
  const noticeTop = await notice(phone).evaluate((n) => n.getBoundingClientRect().top);
  expect(noticeTop).toBeGreaterThanOrEqual(headingBottom);
  await phoneContext.close();

  // Got it, then a new browser signed in as the same person shows no notice.
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/tracking-notice/dismiss") && response.ok());
  await notice(page).getByRole("button", { name: "Got It" }).click();
  await saved;
  await expect(notice(page)).toHaveCount(0);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await mockBrowserAuth(other);
  const read = other.waitForResponse((response) => response.url().endsWith("/api/auth/tracking-notice") && response.ok());
  await other.goto("/#/");
  await read;
  await expect(other.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(notice(other)).toHaveCount(0);
  await otherContext.close();

  // The Time Tracking page still explains it in full, under its report.
  await page.goto("/#/sales/time-tracking");
  await expect(page.locator("#main-content")).toContainText("Only time inside Flowbase counts: time stops when this tab is hidden");
  // So does the Help page, with what usage analytics counts.
  await page.goto("/#/help");
  await expect(page.locator("#main-content")).toContainText("Those counts show people as numbered codes, not names");
});
