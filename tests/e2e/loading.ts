import { expect, type Page } from "@playwright/test";

// What the app draws while something in the page area is loading: a
// placeholder or spinner, a table or card loading again, a page still being
// fetched, and the bar across the top.
const LOADING = "#main-content :is([aria-busy='true'], [data-loading], [data-route-loading]), [data-loading-bar]";

// Starts a spec's own watch for loading states once nothing on the page is
// loading any more, so the watch never sees the end of the load before it.
export async function watchOnceLoaded<T>(page: Page, start: (page: Page) => Promise<T> | T): Promise<T> {
  await expect(page.locator(LOADING)).toHaveCount(0);
  return start(page);
}
