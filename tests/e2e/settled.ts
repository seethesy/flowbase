import { expect, type Locator, type Page, type Request } from "@playwright/test";

// The element and what is in it have stopped moving: no transition or
// animation that ends is still running (one that repeats for ever, like a
// spinner, doesn't count).
export const motionEnded = (target: Locator) =>
  expect
    .poll(() =>
      target.evaluate(
        (element) =>
          element.getAnimations({ subtree: true }).filter((one) => one.playState !== "finished" && one.effect?.getComputedTiming().endTime !== Infinity).length,
      ),
    )
    .toBe(0);

// The page has caught up with what was just set going: the timers that were due
// have run and it has drawn twice. For a check that something did not happen,
// after the press or the answer that would have caused it.
export const caughtUp = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done())), 0);
      }),
  );

// A request the test held back or slowed has come back to the page, or the
// page gave it up. Start it before the request is made.
export function requestEnded(page: Page, matches: (request: Request) => boolean) {
  const ended = Promise.race([page.waitForEvent("requestfinished", matches), page.waitForEvent("requestfailed", matches)]);
  // Nobody may be waiting any more when a failed test closes the page.
  ended.catch(() => {});
  return ended;
}

// How many matching requests are still on their way. For a request that a quick
// next step may keep from being made at all. Start it before the first of them.
export function openRequests(page: Page, matches: (request: Request) => boolean) {
  const open = new Set<Request>();
  page.on("request", (request) => { if (matches(request)) open.add(request); });
  page.on("requestfinished", (request) => open.delete(request));
  page.on("requestfailed", (request) => open.delete(request));
  return () => open.size;
}
