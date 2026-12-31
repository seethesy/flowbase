import { expect, type Page } from "@playwright/test";

// What the app draws while something in the page area is loading: a
// placeholder or spinner, a table or card loading again, a page still being
// fetched, and the bar across the top.
const LOADING = "#main-content :is([aria-busy='true'], [data-loading], [data-route-loading]), [data-loading-bar]";

// Nothing in the page area is loading any more, and the pictures it shows
// are in (one that waits to be scrolled to doesn't count). After something the
// page shows once it has started: an empty page isn't loading either.
export async function pageLoaded(page: Page) {
  await expect(page.locator(LOADING)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => [...document.images].every((image) => image.loading === "lazy" || image.complete))).toBe(true);
}

// The page changed to has faded in. Until then a press doesn't reach it, and
// Playwright scrolls the page while it tries again.
export async function pageArrived(page: Page) {
  await expect(page.locator("html:is(.page-waiting, .page-arriving)")).toHaveCount(0);
}

// Starts a spec's own watch for loading states once nothing on the page is
// loading any more, so the watch never sees the end of the load before it.
export async function watchOnceLoaded<T>(page: Page, start: (page: Page) => Promise<T> | T): Promise<T> {
  await expect(page.locator(LOADING)).toHaveCount(0);
  return start(page);
}
