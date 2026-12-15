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
const entryKey = () => {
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
// "beo-list.status"); null keeps it as plain state.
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
// How long Back keeps trying to reach the saved position while the list loads.
const RESTORE_MS = 4000;

// The window's scroll position per history entry: saved while scrolling, and
// put back when Back or Forward returns to the entry (once the page is tall
// enough, as its rows load). Other navigations keep today's behaviour.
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
  useLayoutEffect(() => {
    if (navigation !== "POP") return;
    const target = read<Record<string, number>>(SCROLL)?.[location.key];
    if (!target) return;
    const until = Date.now() + RESTORE_MS;
    let frame = 0;
    let stopped = false;
    const stop = () => { stopped = true; };
    // The person scrolling first wins.
    window.addEventListener("wheel", stop, { passive: true, once: true });
    window.addEventListener("touchstart", stop, { passive: true, once: true });
    window.addEventListener("keydown", stop, { once: true });
    window.addEventListener("pointerdown", stop, { once: true });
    // Keep the position for the whole window: the page can shrink while the
    // list reloads (clamping the scroll) and grow again once its rows arrive.
    const attempt = () => {
      if (stopped) return;
      if (Math.abs(window.scrollY - target) > 1) window.scrollTo(0, target);
      if (Date.now() < until) frame = requestAnimationFrame(attempt);
    };
    attempt();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
      window.removeEventListener("pointerdown", stop);
    };
  }, [location.key, navigation]);
}
