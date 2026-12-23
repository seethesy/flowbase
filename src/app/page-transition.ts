import { lazy, type ComponentType } from "react";
import type { createHashRouter, To } from "react-router-dom";
import { reduceMotion } from "./motion";
import { loadsForView } from "./background-data";
import { queryClient } from "./queryClient";

// Page changes crossfade the page area (the CSS is in entrance.css). Every
// Link, NavLink and navigate() call goes through the router's navigate, so
// this one wrapper turns the browser's view transition on for those that
// change the path; React Router then crossfades Back and Forward between the
// same pages too. A change of only a tab, filter or other query value, a
// drawer or a dialog stays on the same path and doesn't crossfade. Browsers
// without view transitions, and motion turned off (motion.ts), change pages with no animation
// (onPlainPageChange announces those, for the page-change sound).
//
// The old page starts fading out at once. The new page stays hidden (the page
// background shows) until it is ready, then fades in: its code has loaded and
// none of the data it asked for is still on its first load. Data already
// cached makes it ready at once, so a quick back-and-forth is one crossfade.
// After PAGE_WAIT_MS it fades in whatever it shows, its loading state
// included, so a slow network never leaves a blank page. Loading that isn't a
// page change (a card refreshing, a filter, a drawer) shows as usual.

type Router = ReturnType<typeof createHashRouter>;

// The longest a page change keeps the new page hidden while it loads.
export const PAGE_WAIT_MS = 1500;
// How often, and how many checks in a row, the new page must look ready:
// a page whose code just arrived starts its data requests a moment later.
export const PAGE_CHECK_MS = 25;
export const PAGE_READY_CHECKS = 2;

// Called the moment a page-change crossfade starts (a page-change sound).
const crossfadeListeners = new Set<() => void>();
export function onPageCrossfade(listener: () => void): () => void {
  crossfadeListeners.add(listener);
  return () => crossfadeListeners.delete(listener);
}
// Called when the page changes with no crossfade (motion turned off, a browser
// without view transitions, Back or Forward to a page not reached by a
// crossfade). A redirect, which replaces the address, doesn't count.
const plainChangeListeners = new Set<() => void>();
export function onPlainPageChange(listener: () => void): () => void {
  plainChangeListeners.add(listener);
  return () => plainChangeListeners.delete(listener);
}

// Page code still loading: routes' lazy pages count while their chunk loads.
let chunksLoading = 0;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound React.lazy uses
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let loaded: { default: T } | undefined;
  const fetchCode = async () => (loaded = await load());
  const page = lazy(() => {
    // Code that is here already renders at once, with no fallback in between.
    if (loaded) return { then: (render: (code: { default: T }) => void) => render(loaded!) } as unknown as Promise<{ default: T }>;
    chunksLoading += 1;
    return fetchCode().finally(() => {
      chunksLoading -= 1;
    });
  });
  // Fetches the page's code ahead of opening it.
  return Object.assign(page, { preload: fetchCode });
}

// Whether the page on screen has what it needs to draw its first screen: its
// code has loaded and rendered (the shell's route fallback, marked
// data-route-loading, is gone) and none of its data is on its first load.
export const pageReady = () =>
  chunksLoading === 0 &&
  !(typeof document !== "undefined" && document.querySelector("#main-content [data-route-loading]")) &&
  // A query that already answered with an error has had its first load.
  queryClient.isFetching({ predicate: (query) => query.state.data === undefined && query.state.status === "pending" && loadsForView(query) }) === 0;

// Calls `reveal` once `ready` holds for PAGE_READY_CHECKS checks in a row,
// or after `longest` at most. Returns a cancel function.
export function revealWhenReady(ready: () => boolean, reveal: () => void, longest = PAGE_WAIT_MS): () => void {
  let streak = 0;
  let timer: ReturnType<typeof setTimeout>;
  const started = Date.now();
  const check = () => {
    streak = ready() ? streak + 1 : 0;
    if (streak >= PAGE_READY_CHECKS || Date.now() - started >= longest) reveal();
    else timer = setTimeout(check, PAGE_CHECK_MS);
  };
  timer = setTimeout(check, 0);
  return () => clearTimeout(timer);
}

// The path a navigation goes to, resolved against the current one.
function targetPath(from: string, to: To): string {
  if (typeof to !== "string") return to.pathname ?? from;
  if (!to || to.startsWith("?") || to.startsWith("#")) return from;
  return new URL(to, `http://app${from.endsWith("/") ? from : `${from}/`}`).pathname;
}

// Whether a navigation from `from` to `to` changes the path. A number is a
// step through history: React Router handles those itself.
export function startsPageTransition(from: string, to: To | number | null): boolean {
  if (to === null || typeof to === "number") return false;
  const path = (value: string) => (value.length > 1 ? value.replace(/\/+$/, "") : value);
  return path(targetPath(from, to)) !== path(from);
}

const canCrossfade = () =>
  typeof document !== "undefined" && "startViewTransition" in document && !reduceMotion();

// The new page is hidden while <html> has .page-waiting and fades in while it
// has .page-arriving (entrance.css).
let cancelWait = () => {};
let announced: unknown;
let arrived: ReturnType<typeof setTimeout> | undefined;
function holdNewPage() {
  cancelWait();
  clearTimeout(arrived);
  const root = document.documentElement;
  root.classList.remove("page-arriving");
  root.classList.add("page-waiting");
  cancelWait = revealWhenReady(pageReady, () => {
    root.classList.remove("page-waiting");
    root.classList.add("page-arriving");
    arrived = setTimeout(() => root.classList.remove("page-arriving"), 400);
  });
}

export function crossfadePageChanges(router: Router): Router {
  const navigate = router.navigate;
  router.navigate = ((to: To | number | null, options?: Record<string, unknown>) => {
    if (typeof to === "number") return navigate(to);
    const crossfade = canCrossfade() && startsPageTransition(router.state.location.pathname, to);
    return navigate(to, crossfade ? { ...options, viewTransition: true } : options);
  }) as Router["navigate"];
  // The app runs each crossfade itself, Back and Forward included: the
  // browser shows the old page until its next frame, then the new page
  // renders in one synchronous pass inside the transition, hidden until it
  // is ready. A navigation that arrives before that frame wins, so the
  // crossfade never puts back a page the app has already left.
  const subscribe = router.subscribe;
  // The path on screen, for page changes with no crossfade.
  let shownPath = router.state?.location?.pathname;
  router.subscribe = ((listener: Parameters<Router["subscribe"]>[0]) => {
    let latest: unknown;
    return subscribe((state, options) => {
      latest = state;
      const { viewTransitionOpts, ...rest } = options;
      const fresh = announced !== state;
      announced = state;
      const path = state.location?.pathname;
      const moved = fresh && path !== shownPath;
      if (fresh) shownPath = path;
      // Motion turned off since the page was opened: Back and Forward to it
      // don't crossfade either.
      if (!viewTransitionOpts || !canCrossfade()) {
        if (moved && state.historyAction !== "REPLACE") plainChangeListeners.forEach((each) => each());
        listener(state, options);
        return;
      }
      if (fresh) crossfadeListeners.forEach((each) => each());
      document.startViewTransition(() => {
        if (latest !== state) return;
        holdNewPage();
        listener(state, { ...rest, flushSync: true });
      });
    });
  }) as Router["subscribe"];
  return router;
}
