import { useEffect, type RefObject } from "react";
import { usePhone } from "./use-phone";
import "./tab-strip.css";

// The width of the fade at an edge with more tabs (tab-strip.css).
const FADE = 40;

type Strip = Pick<HTMLElement, "scrollLeft" | "clientWidth" | "scrollWidth">;

// The sides of a row of tabs that have more tabs out of view.
export function moreTabs({ scrollLeft, clientWidth, scrollWidth }: Strip): "start" | "end" | "both" | undefined {
  const start = scrollLeft > 1;
  const end = scrollWidth - clientWidth - scrollLeft > 1;
  return start && end ? "both" : start ? "start" : end ? "end" : undefined;
}

// Where the row scrolls to show a tab in full, clear of the fades: as little as
// it takes. `left` and `right` are the tab's edges from the row's first tab.
export function scrollToTab({ scrollLeft, clientWidth, scrollWidth }: Strip, tab: { left: number; right: number }): number {
  const most = Math.max(0, tab.left - FADE);
  const least = tab.right + FADE - clientWidth;
  const wanted = scrollLeft > most ? most : scrollLeft < least ? Math.min(least, most) : scrollLeft;
  return Math.max(0, Math.min(wanted, scrollWidth - clientWidth));
}

// A row of tabs on a phone scrolls sideways: the open tab (aria-current="page"
// or aria-selected="true") is brought into view when the page opens and when
// another opens, and the edge with more tabs fades. `open` names the open tab,
// "" while there is no row. A wider screen is left as it is.
export function useTabStrip(ref: RefObject<HTMLElement | null>, open: string) {
  const phone = usePhone();
  useEffect(() => {
    const strip = ref.current;
    if (!phone || !strip || !open) return;
    // The names' widths change once the font loads: the tab is kept in view
    // until the person scrolls the row.
    let held = true;
    let placed = strip.scrollLeft;
    const mark = () => {
      const more = moreTabs(strip);
      if (more) strip.dataset.moreTabs = more;
      else delete strip.dataset.moreTabs;
    };
    const place = () => {
      const tab = strip.querySelector<HTMLElement>('[aria-current="page"], [role="tab"][aria-selected="true"]');
      if (held && tab) {
        const from = strip.getBoundingClientRect().left - strip.scrollLeft;
        const { left, right } = tab.getBoundingClientRect();
        strip.scrollLeft = scrollToTab(strip, { left: left - from, right: right - from });
        placed = strip.scrollLeft;
      }
      mark();
    };
    const scrolled = () => {
      if (Math.abs(strip.scrollLeft - placed) > 1) held = false;
      mark();
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    for (const element of [strip, ...strip.children]) observer?.observe(element);
    strip.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      observer?.disconnect();
      strip.removeEventListener("scroll", scrolled);
      delete strip.dataset.moreTabs;
    };
  }, [ref, phone, open]);
}
