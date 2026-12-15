import { useLayoutEffect, useRef, useState } from "react";

// In edit mode, a card stretched to its row's tallest card
// labels the extra space under its content "Stretched to match row", so the
// cause of empty space is visible on every page. "Fill the whole space" off
// (the Layout tab) makes it only as tall as its content. Edit chrome: its
// wording isn't wrapped in <T>.

// Extra space under the content at least this tall gets the label.
export const STRETCH_MIN = 32;

// What the frame shows: the selected organizer's inner grid while
// it is open, otherwise the card's body.
function shownSurface(frame: HTMLElement): HTMLElement | null {
  return (
    frame.querySelector<HTMLElement>(".layout-block-body > .layout-organizer-canvas") ??
    frame.querySelector<HTMLElement>(".layout-block-body :is(.panel, .dashboard-card, section)") ??
    frame.querySelector<HTMLElement>(".layout-block-body")
  );
}

// The lowest bottom edge of what `surface` shows, in screen px: an open inner
// grid's toolbar and rows (its own frame may stretch with the row), else the
// surface's shown children. Null when it shows nothing.
function contentBottom(surface: HTMLElement): number | null {
  const parts = surface.classList.contains("layout-organizer-canvas")
    ? [...surface.querySelectorAll<HTMLElement>(".layout-card-grid-toolbar, [data-grid-key] > .grid-row")]
    : ([...surface.children] as HTMLElement[]).filter((child) => !child.hidden);
  const bottoms = parts.map((part) => part.getBoundingClientRect()).filter((rect) => rect.height > 0).map((rect) => rect.bottom);
  return bottoms.length ? Math.max(...bottoms) : null;
}

// How much of `frame` is empty space below its content, in CSS px, and where
// that space starts (from the frame's top).
export function stretchedSpace(frame: HTMLElement): number {
  return stretchedBand(frame).space;
}
export function stretchedBand(frame: HTMLElement): { top: number; space: number } {
  const surface = shownSurface(frame);
  if (!surface) return { top: 0, space: 0 };
  const content = contentBottom(surface);
  if (content === null) return { top: 0, space: 0 };
  const box = frame.getBoundingClientRect();
  const scale = frame.offsetHeight ? box.height / frame.offsetHeight : 1;
  // An open inner grid may end above the card's foot: the body's foot counts.
  const foot = surface.classList.contains("layout-organizer-canvas") ? (surface.parentElement ?? surface) : surface;
  const bottom = foot.getBoundingClientRect().bottom;
  const padding = Number.parseFloat(getComputedStyle(foot).paddingBottom || "0") || 0;
  const space = Math.max(0, (bottom - content) / scale - padding);
  return { top: (content - box.top) / scale, space };
}

// Measured again whenever the frame, what it shows or the selection
// changes (a field added, the inner grid opened), so the band only ever fills
// the empty space under the content and never sits over it.
export function StretchNote({ filling }: { filling: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [band, setBand] = useState({ top: 0, space: 0 });
  useLayoutEffect(() => {
    const frame = ref.current?.parentElement;
    if (!frame || !filling) {
      setBand({ top: 0, space: 0 });
      return;
    }
    let queued = 0;
    const check = () => {
      queued = 0;
      const next = stretchedBand(frame);
      setBand((current) => (Math.abs(current.top - next.top) < 0.5 && Math.abs(current.space - next.space) < 0.5 ? current : next));
    };
    const queue = () => {
      if (!queued) queued = window.requestAnimationFrame(check);
    };
    check();
    const body = frame.querySelector(".layout-block-body");
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
    resized?.observe(frame);
    if (body) resized?.observe(body);
    // What the body shows changes without the frame changing size: the inner
    // grid opening on selection, a field box added or removed.
    const changed = typeof MutationObserver === "undefined" || !body ? null : new MutationObserver(queue);
    changed?.observe(body!, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden"] });
    frame.addEventListener("transitionend", queue);
    return () => {
      if (queued) window.cancelAnimationFrame(queued);
      resized?.disconnect();
      changed?.disconnect();
      frame.removeEventListener("transitionend", queue);
    };
  }, [filling]);
  // The band starts under the content (with a small gap) and ends at the frame's padding.
  const shown = band.space >= STRETCH_MIN;
  return (
    <span ref={ref} className="layout-stretch-note" hidden={!shown} style={shown ? { top: band.top + 4 } : undefined}>
      Stretched to match row
    </span>
  );
}
