import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

// Back returns to a list as it was: its filters, sort, page and
// scroll position. Each is kept per browser history entry (React Router's
// `history.state.key`, which Back and Forward bring back), in sessionStorage,
// so opening a row and pressing Back restores the list, while reaching the
// list by a link or the menu starts it fresh.

const PREFIX = "flowbase.back.";
// React Router's key for an entry it did not make (a typed address, or the
// first page of a tab), which every such entry shares: nothing is kept for it.
const NO_KEY = "default";
export const entryKey = () => {
  const state = typeof window === "undefined" ? null : (window.history.state as { key?: unknown } | null);
  return typeof state?.key === "string" ? state.key : NO_KEY;
};

// Gives the entry the app opened on its own key before the router starts, so a
// reload brings its list back but a new visit in the same tab starts fresh.
export function keyHistoryEntry() {
  const state = window.history.state as { key?: unknown; idx?: unknown } | null;
  if (typeof state?.key === "string") return;
  const key = Math.random().toString(36).slice(2, 10);
  window.history.replaceState({ usr: null, idx: 0, ...state, key }, "");
}
export const backStateKey = (entry: string, name: string) => `${PREFIX}${entry}.${name}`;
// What a history entry keeps under a name, for code that isn't one component's
// state (useBackState).
export const readBackState = <T,>(entry: string, name: string) => (entry === NO_KEY ? undefined : read<T>(backStateKey(entry, name)));
export const writeBackState = (entry: string, name: string, value: unknown) => { if (entry !== NO_KEY) write(backStateKey(entry, name), value); };
// Gives an entry what another keeps under names that start with one of `names`,
// except where it keeps something of its own.
export function copyBackState(from: string, to: string, names: readonly string[]) {
  const start = backStateKey(from, "");
  let kept: string[] = [];
  try { kept = Object.keys(sessionStorage).filter((key) => key.startsWith(start)); } catch { /* storage blocked */ }
  for (const name of kept.map((key) => key.slice(start.length))) {
    if (names.some((each) => name.startsWith(each)) && readBackState(to, name) === undefined) writeBackState(to, name, readBackState(from, name));
  }
}

function read<T>(key: string): T | undefined {
  try {
    const stored = sessionStorage.getItem(key);
    return stored === null ? undefined : (JSON.parse(stored) as T);
  } catch {
    return undefined;
  }
}
function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: Back starts the list fresh.
  }
}

// useState that Back restores. `name` is unique on the page (e.g.
// "beo-list.owner"); null keeps it as plain state.
export function useBackState<T>(name: string | null, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    if (!name || entryKey() === NO_KEY) return initial;
    const stored = read<T>(backStateKey(entryKey(), name));
    return stored === undefined ? initial : stored;
  });
  // Written under the entry shown now: a replace (a filter kept in the
  // address) gives the entry a new key, so every render checks it.
  const written = useRef("");
  useEffect(() => {
    if (!name || entryKey() === NO_KEY) return;
    const key = backStateKey(entryKey(), name);
    const json = JSON.stringify(value);
    if (written.current === `${key}\n${json}`) return;
    written.current = `${key}\n${json}`;
    write(key, value);
  });
  return [value, setValue];
}

const SCROLL = `${PREFIX}scroll`;
// How long a page is held at its place while what is on it loads.
const HOLD_MS = 4000;

// Puts the page at a place and keeps it there while it loads: `place` runs on
// every frame, because cards and rows arriving above or below it move the page.
// The person scrolling, typing or pressing first wins. Returns the way to stop.
export function holdScroll(place: () => void): () => void {
  const until = Date.now() + HOLD_MS;
  let frame = 0;
  const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const name of events) window.removeEventListener(name, stop);
  };
  for (const name of events) window.addEventListener(name, stop, { passive: true });
  const attempt = () => {
    place();
    if (Date.now() < until) frame = requestAnimationFrame(attempt);
    else stop();
  };
  attempt();
  return stop;
}

// The window's scroll position per history entry: saved while scrolling, and
// put back when Back or Forward returns to the entry (once the page is tall
// enough, as its rows load), or the app's own back link does on a phone to a
// page with card carousels (`returnTo`, the entry it left). Any other
// navigation leaves the window's scroll alone.
export function useBackScroll() {
  const location = useLocation();
  const navigation = useNavigationType();
  const key = useRef(location.key);
  key.current = location.key;
  useEffect(() => {
    let frame = 0;
    const save = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (key.current === NO_KEY) return;
        const positions = read<Record<string, number>>(SCROLL) ?? {};
        positions[key.current] = window.scrollY;
        write(SCROLL, positions);
      });
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => {
      window.removeEventListener("scroll", save);
      cancelAnimationFrame(frame);
    };
  }, []);
  const returned = navigation === "PUSH" ? (location.state as { returnTo?: string } | null)?.returnTo : undefined;
  const from = navigation === "POP" ? location.key : returned;
  useLayoutEffect(() => {
    if (!from) return;
    const target = read<Record<string, number>>(SCROLL)?.[from];
    if (!target) {
      // Left at the top. The browser sees to that for Back, not for a link.
      if (returned && window.scrollY) window.scrollTo(0, 0);
      return;
    }
    // Held for the whole time: the page can shrink while the list reloads
    // (clamping the scroll) and grow again once its rows arrive.
    return holdScroll(() => {
      if (Math.abs(window.scrollY - target) > 1) window.scrollTo(0, target);
    });
  }, [location.key, from, returned]);
}
