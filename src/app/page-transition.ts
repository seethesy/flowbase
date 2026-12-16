import type { createHashRouter, To } from "react-router-dom";

// Page changes crossfade the page area (the CSS is in entrance.css). Every
// Link, NavLink and navigate() call goes through the router's navigate, so
// this one wrapper turns the browser's view transition on for those that
// change the path; React Router then crossfades Back and Forward between the
// same pages too. A change of only a tab, filter or other query value, a
// drawer or a dialog stays on the same path and doesn't crossfade. Browsers
// without view transitions, and reduce motion, change pages with no animation.

type Router = ReturnType<typeof createHashRouter>;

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
  typeof document !== "undefined" && "startViewTransition" in document &&
  !(typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

export function crossfadePageChanges(router: Router): Router {
  const navigate = router.navigate;
  router.navigate = ((to: To | number | null, options?: Record<string, unknown>) => {
    if (typeof to === "number") return navigate(to);
    const crossfade = canCrossfade() && startsPageTransition(router.state.location.pathname, to);
    return navigate(to, crossfade ? { ...options, viewTransition: true } : options);
  }) as Router["navigate"];
  // The app runs each crossfade itself, Back and Forward included: the
  // browser shows the old page until its next frame, then the new page
  // renders in one synchronous pass inside the transition. A navigation
  // that arrives before that frame wins, so the crossfade never puts back a
  // page the app has already left.
  const subscribe = router.subscribe;
  router.subscribe = ((listener: Parameters<Router["subscribe"]>[0]) => {
    let latest: unknown;
    return subscribe((state, options) => {
      latest = state;
      const { viewTransitionOpts, ...rest } = options;
      if (!viewTransitionOpts || typeof document === "undefined" || typeof document.startViewTransition !== "function") {
        listener(state, options);
        return;
      }
      document.startViewTransition(() => {
        if (latest === state) listener(state, { ...rest, flushSync: true });
      });
    });
  }) as Router["subscribe"];
  return router;
}
