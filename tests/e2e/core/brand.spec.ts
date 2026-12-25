import { test, expect } from "../auth-fixture";

// The sidebar shows the business logo then the app name, expanded and
// collapsed (only the logo), with no CoreOps workspace box, and still collapses.
test("the sidebar shows the logo expanded and collapsed, and the favicon is linked", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones open the sidebar as a drawer instead.");
  await page.goto("/#/");
  const sidebar = page.locator("aside.sidebar");
  const logo = sidebar.getByRole("img", { name: "Events by DMV Cater" });
  await expect(logo).toBeVisible();
  // Its width and height give it a box before the file arrives, so wait for
  // the picture itself: a missing or broken file never gets a natural width.
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(sidebar.locator(".logo-text")).toBeVisible();
  await expect(sidebar.getByText("CoreOps")).toHaveCount(0);
  await expect(page.locator('link[rel="icon"][href="/favicon.ico"]')).toHaveCount(1);
  expect((await page.request.get("/favicon.ico")).ok()).toBe(true);

  await page.getByRole("button", { name: "Collapse Sidebar" }).click();
  await expect(sidebar).toHaveClass(/collapsed/);
  await expect(logo).toBeVisible();
  await expect(sidebar.locator(".logo-text")).toBeHidden();
  await page.getByRole("button", { name: "Expand Sidebar" }).click();
  await expect(sidebar).not.toHaveClass(/collapsed/);
  await expect(sidebar.locator(".logo-text")).toBeVisible();
});

// Planted for one CI run, then removed.
test("planted: pressing a button that is not there", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/#/");
  await page.getByRole("button", { name: "A button that is not there" }).click();
  await expect(page.getByRole("button", { name: "A button that is not there" })).toBeVisible();
});
