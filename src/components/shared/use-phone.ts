import { useSyncExternalStore } from "react";

// The phone layout's width. At this width and under, lists show
// as cards and the top bar shows a back arrow and the page name; the
// stylesheets use the same 640px (`@media (max-width: 640px)`).
export const PHONE_QUERY = "(max-width: 640px)";

const query = () => (typeof window !== "undefined" && typeof window.matchMedia === "function"
  ? window.matchMedia(PHONE_QUERY) : null);
const subscribe = (change: () => void) => {
  const list = query();
  list?.addEventListener("change", change);
  return () => list?.removeEventListener("change", change);
};
const isPhone = () => query()?.matches ?? false;

// True on a phone-width screen, and again false once it is widened.
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, isPhone, () => false);
}
