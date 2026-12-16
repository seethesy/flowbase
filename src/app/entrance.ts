import "./entrance.css";

// The first-load entrance. index.html paints a dark screen with the logo and
// "Ace CRM" before any script runs, so the app loads and fetches under it.
// Once the app shell has rendered, the first time in a browser tab: the dark
// screen crossfades away (gone at about 1.25 s), the sidebar draws down from
// the top and its links fade in after it, and the page area fades in, ending
// at about 1.7 s. If the app is ready later than the dark screen would start
// to fade, the dark screen stays until it is, then the sequence carries on.
// Refreshing or moving between pages in the same tab doesn't play it again;
// then, with reduce motion, and on print and offline pages, the dark screen
// only covers the loading and goes at once. Signed out, it crossfades into
// the sign-in page and the entrance plays once the app opens after signing in.

// Remembered for the browser tab (sessionStorage), so a new tab plays it.
export const ENTRANCE_PLAYED_KEY = "flowbase.entrance-played";
// When the dark screen starts to fade and the sidebar starts to draw, in ms
// from the page starting to load.
export const ENTRANCE_FADE_AT = 810;
// From then to the end of the page's fade-in.
export const ENTRANCE_LENGTH = 880;

type Ready = "shell" | "sign-in" | "plain";

const reduceMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Whether the entrance plays: not yet played in this tab, and motion allowed.
export function entrancePlays(storage: Pick<Storage, "getItem"> | null, reduced: boolean): boolean {
  if (reduced) return false;
  try {
    return storage?.getItem(ENTRANCE_PLAYED_KEY) !== "1";
  } catch {
    return false;
  }
}

const tabStorage = () => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

let done = false;
const splash = () => document.getElementById("splash");

// Removes the dark screen at once (an error screen, a page with no entrance).
export function dismissSplash() {
  done = true;
  splash()?.remove();
}

// The app has rendered `what`: the app shell, the sign-in page, or a page
// outside the shell (print, offline). Only the first call counts.
export function entranceReady(what: Ready) {
  if (done) return;
  const element = splash();
  if (!element) {
    done = true;
    return;
  }
  const storage = tabStorage();
  if (what === "plain" || !entrancePlays(storage, reduceMotion())) return dismissSplash();
  done = true;
  const root = document.documentElement;
  const delay = Math.max(0, Math.round(ENTRANCE_FADE_AT - performance.now()));
  root.style.setProperty("--entrance-delay", `${delay}ms`);
  // The dark screen stops catching clicks now; it fades from `delay` on.
  element.classList.add("splash--out");
  if (what === "shell") {
    try {
      storage?.setItem(ENTRANCE_PLAYED_KEY, "1");
    } catch {
      // Private mode without storage: it plays again on refresh.
    }
    root.classList.add("entrance");
  }
  window.setTimeout(() => {
    element.remove();
    root.classList.remove("entrance");
    root.style.removeProperty("--entrance-delay");
  }, delay + ENTRANCE_LENGTH + 100);
}

// Print and offline BEO pages render outside the app shell and never play it.
export const plainPath = (pathname: string) => /^\/(print|offline)(\/|$)/.test(pathname);
