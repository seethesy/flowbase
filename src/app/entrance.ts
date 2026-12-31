import { reduceMotion } from "./motion";
import "./entrance.css";

// The first-load entrance. index.html paints a dark screen with the logo and
// "Ace CRM" before any script runs, so the app loads and fetches under it.
// On every full page load (first visit, refresh, new tab), once the app shell
// has rendered and the saved screen wording has loaded: the dark screen
// crossfades away, the sidebar draws down from the top and its links fade in
// after it, and the page area fades in, about 3.5 s in all from the dark
// screen starting to fade. If the app is ready later than the dark screen
// would start to fade, the dark screen stays until it is, then the sequence
// carries on. Waiting for the wording means the sidebar never shows a default
// name before the business's own; a wording request that fails or takes
// longer than WORDING_WAIT_MS doesn't hold the app back. Moving between pages
// never plays it. With motion off (the
// device's reduce motion, or the Animations switch), and on print and offline pages, the
// dark screen only covers the loading and goes at once. Signed out, it
// crossfades into the public home page or the sign-in page.

// When the dark screen starts to fade and the sidebar starts to draw, in ms
// from the page starting to load.
export const ENTRANCE_FADE_AT = 810;
// Each step, in ms from the dark screen starting to fade.
export const ENTRANCE_TIMINGS = {
  splashFade: 1600,
  sidebarDraw: 2000,
  linksAt: 1300,
  linksFade: 1000,
  pageAt: 1600,
  pageFade: 1900,
} as const;
// From the dark screen starting to fade to the end of the page's fade-in.
export const ENTRANCE_LENGTH = ENTRANCE_TIMINGS.pageAt + ENTRANCE_TIMINGS.pageFade;
// The longest the entrance waits for the saved wording once the shell is ready.
export const WORDING_WAIT_MS = 2000;

// Playwright specs that aren't about the entrance set this before any script
// runs (tests/e2e/security-fixture.ts), so none waits on it.
const SWITCH_OFF = "__flowbaseNoEntrance";

type Ready = "shell" | "sign-in" | "plain";
// What the dark screen fades into.
export type EntranceScreen = Exclude<Ready, "plain">;

const switchedOff = () => Boolean((window as unknown as Record<string, unknown>)[SWITCH_OFF]);

// Whether the entrance plays: on every load, unless motion is off or the
// page renders outside the app shell (print, offline).
export function entrancePlays(reduced: boolean, plain: boolean): boolean {
  return !reduced && !plain;
}

// Called the moment the dark screen starts to fade (first-load-sound.ts).
const fadeListeners = new Set<(screen: EntranceScreen) => void>();
export function onEntranceFade(listener: (screen: EntranceScreen) => void): () => void {
  fadeListeners.add(listener);
  return () => fadeListeners.delete(listener);
}

let done = false;
let waiting = false;
let wordingIn = false;
let onWording: (() => void) | null = null;
const splash = () => document.getElementById("splash");

// Removes the dark screen at once (an error screen, a page with no entrance).
export function dismissSplash() {
  done = true;
  splash()?.remove();
}

// The saved screen wording has loaded, or its request failed (copy.tsx).
export function wordingLoaded() {
  wordingIn = true;
  const go = onWording;
  onWording = null;
  go?.();
}

function play(element: HTMLElement, what: EntranceScreen) {
  done = true;
  const root = document.documentElement;
  const delay = Math.max(0, Math.round(ENTRANCE_FADE_AT - performance.now()));
  root.style.setProperty("--entrance-delay", `${delay}ms`);
  for (const [step, ms] of Object.entries(ENTRANCE_TIMINGS))
    root.style.setProperty(`--entrance-${step.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, `${ms}ms`);
  // The dark screen stops catching clicks now; it fades from `delay` on.
  element.classList.add("splash--out");
  if (what === "shell") root.classList.add("entrance");
  window.setTimeout(() => fadeListeners.forEach((listener) => listener(what)), delay);
  window.setTimeout(() => {
    element.remove();
    root.classList.remove("entrance");
    for (const name of Array.from(root.style)) if (name.startsWith("--entrance-")) root.style.removeProperty(name);
  }, delay + Math.max(ENTRANCE_LENGTH, ENTRANCE_TIMINGS.splashFade) + 100);
}

// The app has rendered `what`: the app shell, the sign-in page, or a page
// outside the shell (print, offline). Only the first call counts.
export function entranceReady(what: Ready) {
  if (done || waiting) return;
  const element = splash();
  if (!element) {
    done = true;
    return;
  }
  if (what === "plain" || switchedOff() || !entrancePlays(reduceMotion(), false)) return dismissSplash();
  if (what !== "shell" || wordingIn) return play(element, what);
  // The shell is ready before the wording: the dark screen stays until the
  // wording is in, or WORDING_WAIT_MS at most.
  waiting = true;
  const go = () => {
    window.clearTimeout(timer);
    onWording = null;
    waiting = false;
    if (!done) play(element, what);
  };
  const timer = window.setTimeout(go, WORDING_WAIT_MS);
  onWording = go;
}

// Print and offline BEO pages render outside the app shell and never play it.
export const plainPath = (pathname: string) => /^\/(print|offline)(\/|$)/.test(pathname);
