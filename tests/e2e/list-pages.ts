import type { Locator, Route } from "@playwright/test";

// A stand-in for a list that answers a page at a time, as the Worker does it: at
// most `size` rows, and the header that asks for the next ones; `counted` adds
// how many the whole list has.
export function servePage(route: Route, rows: readonly unknown[], size = 100, counted = false) {
  const from = Number(new URL(route.request().url()).searchParams.get("cursor") ?? 0);
  const end = from + size;
  const more = end < rows.length;
  return route.fulfill({ json: rows.slice(from, end), headers: { "X-Has-More": String(more), ...(more && { "X-Next-Cursor": String(end) }), ...(counted && { "X-Total-Count": String(rows.length) }) } });
}

// Which page a request asks for: 1 for the first.
export const pageAsked = (url: string, size = 100) => Number(new URL(url).searchParams.get("cursor") ?? 0) / size + 1;

// The list and its Load More button, for a check that they keep clear of each other.
export const aroundLoadMore = (button: Locator) => button.locator("xpath=../..");

// Holds what waits for it until it is let go.
export function held() {
  let release = () => {};
  const free = new Promise<void>((done) => { release = done; });
  return { free, release };
}
