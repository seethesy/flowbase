import { useCallback, useSyncExternalStore } from "react";

// The phone layout's width. At this width and under, lists show
// as cards and the top bar shows a back arrow and the page name; the
// stylesheets use the same 640px (`@media (max-width: 640px)`).
export const PHONE_QUERY = "(max-width: 640px)";

const listFor = (media: string) => (typeof window !== "undefined" && typeof window.matchMedia === "function"
  ? window.matchMedia(media) : null);

// True while the screen matches a media query (a component that steps at
// its own width), and false again once it no longer does.
export function useMediaQuery(media: string): boolean {
  const subscribe = useCallback((change: () => void) => {
    const list = listFor(media);
    list?.addEventListener("change", change);
    return () => list?.removeEventListener("change", change);
  }, [media]);
  return useSyncExternalStore(subscribe, () => listFor(media)?.matches ?? false, () => false);
}

// True on a phone-width screen, and again false once it is widened.
export function usePhone(): boolean {
  return useMediaQuery(PHONE_QUERY);
}
