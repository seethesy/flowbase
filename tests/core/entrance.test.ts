import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENTRANCE_PLAYED_KEY, entrancePlays, entranceReady, plainPath } from "../../src/app/entrance";
import { crossfadePageChanges, startsPageTransition } from "../../src/app/page-transition";

// The first-load entrance plays once per browser tab, never with reduce
// motion; page changes crossfade only when the path changes.

const storage = (played: boolean) => ({ getItem: (key: string) => (played && key === ENTRANCE_PLAYED_KEY ? "1" : null) });

describe("whether the entrance plays", () => {
  it("plays in a tab that hasn't played it, and not again in the same tab", () => {
    expect(entrancePlays(storage(false), false)).toBe(true);
    expect(entrancePlays(storage(true), false)).toBe(false);
  });

  it("never plays with reduce motion, or when the tab's storage can't be read", () => {
    expect(entrancePlays(storage(false), true)).toBe(false);
    expect(entrancePlays({ getItem: () => { throw new Error("blocked"); } }, false)).toBe(false);
  });

  it("skips print and offline pages", () => {
    expect(plainPath("/print/events/1/beo")).toBe(true);
    expect(plainPath("/offline")).toBe(true);
    expect(plainPath("/offline/events/1")).toBe(true);
    expect(plainPath("/events/1")).toBe(false);
    expect(plainPath("/printers")).toBe(false);
  });
});

describe("the dark screen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    document.body.innerHTML = '<div id="splash"></div>';
  });
  afterEach(() => vi.useRealTimers());

  it("is in index.html before any script, and fades out of the way of clicks", () => {
    const html = readFileSync("index.html", "utf8");
    expect(html.indexOf('<div id="splash"')).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
    expect(html).toMatch(/#splash\.splash--out\{pointer-events:none;/);
  });

  it("plays once the shell is ready, marks the tab, and leaves no trace", () => {
    entranceReady("shell");
    expect(document.getElementById("splash")!.className).toBe("splash--out");
    expect(document.documentElement.classList.contains("entrance")).toBe(true);
    expect(sessionStorage.getItem(ENTRANCE_PLAYED_KEY)).toBe("1");
    vi.advanceTimersByTime(3000);
    expect(document.getElementById("splash")).toBeNull();
    expect(document.documentElement.classList.contains("entrance")).toBe(false);
  });
});

describe("page transitions", () => {
  it("start when the path changes", () => {
    expect(startsPageTransition("/tasks", "/events")).toBe(true);
    expect(startsPageTransition("/events", "/events/12")).toBe(true);
    expect(startsPageTransition("/events/12", { pathname: "/clients/3" })).toBe(true);
    expect(startsPageTransition("/proposals/1", "edit")).toBe(true);
  });

  it("don't start for a query, a tab or a step through history", () => {
    expect(startsPageTransition("/settings", "/settings?view=notifications")).toBe(false);
    expect(startsPageTransition("/settings", "?view=templates")).toBe(false);
    expect(startsPageTransition("/tasks", { search: "?manager=1" })).toBe(false);
    expect(startsPageTransition("/tasks/", "/tasks")).toBe(false);
    expect(startsPageTransition("/tasks", -1)).toBe(false);
    expect(startsPageTransition("/tasks", null)).toBe(false);
  });

  it("crossfades a page change in one synchronous render, and a later navigation wins", () => {
    let listener: ((state: unknown, options: Record<string, unknown>) => void) | undefined;
    const router = {
      state: { location: { pathname: "/tasks" } },
      navigate: vi.fn(),
      subscribe: (fn: typeof listener) => { listener = fn; return () => {}; },
    };
    const swaps: (() => void)[] = [];
    vi.stubGlobal("document", { startViewTransition: (swap: () => void) => { swaps.push(swap); } });
    try {
      crossfadePageChanges(router as unknown as Parameters<typeof crossfadePageChanges>[0]);
      const seen: [unknown, Record<string, unknown>][] = [];
      router.subscribe((state, options) => seen.push([state, options]));
      const opts = { currentLocation: {}, nextLocation: {} };
      const recipe = { page: "recipe" }, event = { page: "event" }, tasks = { page: "tasks" };

      // A crossfade renders the new page synchronously inside the transition.
      listener!(recipe, { viewTransitionOpts: opts, deletedFetchers: [] });
      expect(seen).toHaveLength(0);
      swaps.shift()!();
      expect(seen[0]).toEqual([recipe, { deletedFetchers: [], flushSync: true }]);

      // A navigation that lands before the crossfade's frame wins.
      listener!(tasks, { viewTransitionOpts: opts, deletedFetchers: [] });
      listener!(event, { deletedFetchers: [] });
      swaps.shift()!();
      expect(seen.map(([state]) => state)).toEqual([recipe, event]);
      expect(seen[1][1]).not.toHaveProperty("flushSync");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
