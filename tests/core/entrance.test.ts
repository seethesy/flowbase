import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENTRANCE_FADE_AT, ENTRANCE_LENGTH, ENTRANCE_TIMINGS, WORDING_WAIT_MS, entrancePlays, plainPath } from "../../src/app/entrance";
import { crossfadePageChanges, onPageCrossfade, onPlainPageChange, PAGE_WAIT_MS, revealWhenReady, startsPageTransition } from "../../src/app/page-transition";

// The first-load entrance plays on every load, never with reduce motion, and
// waits for the saved wording; page changes crossfade only when the path
// changes and show the new page once it is ready.

describe("whether the entrance plays", () => {
  it("plays on every load, but never with reduce motion or on a page outside the shell", () => {
    expect(entrancePlays(false, false)).toBe(true);
    expect(entrancePlays(true, false)).toBe(false);
    expect(entrancePlays(false, true)).toBe(false);
  });

  it("runs about 3.5 s from the dark screen fading to the page's fade-in ending", () => {
    expect(ENTRANCE_LENGTH).toBeGreaterThanOrEqual(3200);
    expect(ENTRANCE_LENGTH).toBeLessThanOrEqual(3800);
    // Same order: the dark screen fades, the sidebar draws, its links and then the page fade in.
    expect(ENTRANCE_TIMINGS.linksAt).toBeLessThan(ENTRANCE_TIMINGS.sidebarDraw);
    expect(ENTRANCE_TIMINGS.pageAt).toBeGreaterThanOrEqual(ENTRANCE_TIMINGS.linksAt);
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
  // A fresh copy of the module for each page load.
  const load = async () => {
    vi.resetModules();
    return import("../../src/app/entrance");
  };
  const playing = () => document.documentElement.classList.contains("entrance");
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockReturnValue(ENTRANCE_FADE_AT);
    document.body.innerHTML = '<div id="splash"></div>';
    document.documentElement.className = "";
    document.documentElement.removeAttribute("style");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__flowbaseNoEntrance;
  });

  it("is in index.html before any script, and fades out of the way of clicks", () => {
    const html = readFileSync("index.html", "utf8");
    expect(html.indexOf('<div id="splash"')).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
    expect(html).toMatch(/#splash\.splash--out\{pointer-events:none;/);
  });

  it("plays once the shell and the wording are ready, tells listeners as it fades, and leaves no trace", async () => {
    const { entranceReady, onEntranceFade, wordingLoaded } = await load();
    const faded = vi.fn();
    onEntranceFade(faded);
    wordingLoaded();
    entranceReady("shell");
    expect(document.getElementById("splash")!.className).toBe("splash--out");
    expect(playing()).toBe(true);
    expect(document.documentElement.style.getPropertyValue("--entrance-page-fade")).toBe(`${ENTRANCE_TIMINGS.pageFade}ms`);
    vi.advanceTimersByTime(0);
    expect(faded).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(ENTRANCE_LENGTH + 200);
    expect(document.getElementById("splash")).toBeNull();
    expect(playing()).toBe(false);
    expect(document.documentElement.getAttribute("style") ?? "").not.toContain("--entrance-");
  });

  it("keeps the dark screen until the wording has loaded", async () => {
    const { entranceReady, wordingLoaded } = await load();
    entranceReady("shell");
    vi.advanceTimersByTime(WORDING_WAIT_MS - 100);
    expect(document.getElementById("splash")!.className).toBe("");
    expect(playing()).toBe(false);
    wordingLoaded();
    expect(playing()).toBe(true);
  });

  it("doesn't wait longer than WORDING_WAIT_MS for the wording", async () => {
    const { entranceReady } = await load();
    entranceReady("shell");
    vi.advanceTimersByTime(WORDING_WAIT_MS);
    expect(playing()).toBe(true);
  });

  it("crossfades into the sign-in page without waiting for wording", async () => {
    const { entranceReady } = await load();
    entranceReady("sign-in");
    expect(document.getElementById("splash")!.className).toBe("splash--out");
    expect(playing()).toBe(false);
  });

  it("goes at once on plain pages and when switched off", async () => {
    const first = await load();
    first.entranceReady("plain");
    expect(document.getElementById("splash")).toBeNull();

    document.body.innerHTML = '<div id="splash"></div>';
    (window as unknown as Record<string, unknown>).__flowbaseNoEntrance = true;
    const second = await load();
    second.entranceReady("shell");
    expect(document.getElementById("splash")).toBeNull();
  });
});

describe("the new page after a page change", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows as soon as it looks ready on consecutive checks", () => {
    const reveal = vi.fn();
    revealWhenReady(() => true, reveal);
    vi.advanceTimersByTime(30);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("waits while its data loads, then shows once it has arrived", () => {
    let ready = false;
    const reveal = vi.fn();
    revealWhenReady(() => ready, reveal);
    vi.advanceTimersByTime(800);
    expect(reveal).not.toHaveBeenCalled();
    ready = true;
    vi.advanceTimersByTime(60);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("shows with its loading state after PAGE_WAIT_MS at most", () => {
    const reveal = vi.fn();
    revealWhenReady(() => false, reveal);
    vi.advanceTimersByTime(PAGE_WAIT_MS - 50);
    expect(reveal).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("never shows once a later page change cancels it", () => {
    const reveal = vi.fn();
    const cancel = revealWhenReady(() => true, reveal);
    cancel();
    vi.advanceTimersByTime(PAGE_WAIT_MS * 2);
    expect(reveal).not.toHaveBeenCalled();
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
    expect(startsPageTransition("/leads", "/leads?view=board")).toBe(false);
    expect(startsPageTransition("/company-settings/events", "?tab=automatic-tasks")).toBe(false);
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
    const root = document.documentElement;
    vi.stubGlobal("document", { documentElement: root, startViewTransition: (swap: () => void) => { swaps.push(swap); } });
    const started = vi.fn();
    const stop = onPageCrossfade(started);
    try {
      crossfadePageChanges(router as unknown as Parameters<typeof crossfadePageChanges>[0]);
      const seen: [unknown, Record<string, unknown>][] = [];
      router.subscribe((state, options) => seen.push([state, options]));
      const opts = { currentLocation: {}, nextLocation: {} };
      const recipe = { page: "recipe" }, event = { page: "event" }, tasks = { page: "tasks" };

      // A crossfade renders the new page synchronously inside the transition.
      listener!(recipe, { viewTransitionOpts: opts, deletedFetchers: [] });
      expect(seen).toHaveLength(0);
      // The crossfade (and its sound) starts at once, before the frame.
      expect(started).toHaveBeenCalledTimes(1);
      swaps.shift()!();
      // The new page stays hidden until it is ready.
      expect(root.classList.contains("page-waiting")).toBe(true);
      expect(seen[0]).toEqual([recipe, { deletedFetchers: [], flushSync: true }]);

      // A navigation that lands before the crossfade's frame wins.
      listener!(tasks, { viewTransitionOpts: opts, deletedFetchers: [] });
      listener!(event, { deletedFetchers: [] });
      swaps.shift()!();
      expect(seen.map(([state]) => state)).toEqual([recipe, event]);
      expect(seen[1][1]).not.toHaveProperty("flushSync");
    } finally {
      stop();
      root.classList.remove("page-waiting", "page-arriving");
      vi.unstubAllGlobals();
    }
  });

  it("announces a page change with no crossfade once, but not a redirect or a same-page update", () => {
    let listener: ((state: unknown, options: Record<string, unknown>) => void) | undefined;
    const router = {
      state: { location: { pathname: "/tasks" } },
      navigate: vi.fn(),
      subscribe: (fn: typeof listener) => { listener = fn; return () => {}; },
    };
    const changed = vi.fn();
    const crossfaded = vi.fn();
    const stops = [onPlainPageChange(changed), onPageCrossfade(crossfaded)];
    try {
      crossfadePageChanges(router as unknown as Parameters<typeof crossfadePageChanges>[0]);
      router.subscribe(() => {});
      const at = (pathname: string, historyAction = "PUSH") => ({ location: { pathname }, historyAction });
      listener!(at("/tasks"), {});
      expect(changed).not.toHaveBeenCalled();
      listener!(at("/events"), {});
      expect(changed).toHaveBeenCalledTimes(1);
      listener!(at("/home", "REPLACE"), {});
      listener!(at("/home"), {});
      expect(changed).toHaveBeenCalledTimes(1);
      expect(crossfaded).not.toHaveBeenCalled();
    } finally {
      stops.forEach((stop) => stop());
    }
  });
});
