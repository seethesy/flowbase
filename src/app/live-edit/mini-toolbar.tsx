import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { describeElement, type ElementKind, type ElementContext } from "./element-kinds";
import type { MiniAction } from "./editor-context";

// How long a new mini toolbar lets presses through to what is under it: the
// second click of a double-click (words) lands on the page, never on
// one of its buttons.
export const MINI_TOOLBAR_ARMING_MS = 500;

// Space between the toolbar and the selected element's frame, CSS px.
export const MINI_TOOLBAR_GAP = 4;

type Rect = { left: number; right: number; top: number; bottom: number };
export type MiniToolbarSpot = { place: "above"; lift: number } | { place: "inside" } | { place: "below" };
// The screen space the toolbar may use: under the editor top bar, inside every
// scroller around the element.
export type Room = { top: number; bottom: number };

// Where the toolbar goes, from screen rectangles: above the frame's
// top-left corner, raised over any open row bar it would cover.
// With no room for that, a text (its words fill it: `words`) gets it just
// under its frame, and anything else inside its top-right corner, clear of
// its title. `lift` is how far it is raised, in screen px; `gap` is the space
// between it and the frame, in screen px.
export function miniToolbarSpot(frame: Rect, size: { width: number; height: number }, room: Room, obstacles: Rect[], words = false, gap = MINI_TOOLBAR_GAP): MiniToolbarSpot {
  const left = frame.left;
  const right = left + size.width;
  let top = frame.top - gap - size.height;
  for (const obstacle of [...obstacles].sort((a, b) => b.bottom - a.bottom)) {
    if (obstacle.left < right && obstacle.right > left && obstacle.top < top + size.height && obstacle.bottom > top) top = obstacle.top - gap - size.height;
  }
  if (top >= room.top) return { place: "above", lift: frame.top - gap - size.height - top };
  if (words && frame.bottom + gap + size.height <= room.bottom) return { place: "below" };
  return { place: "inside" };
}

// The room around `element`: under the editor's top bar and inside every
// ancestor that clips or scrolls its content.
function roomAround(element: HTMLElement): Room {
  const room = { top: document.querySelector(".editor-top-bar")?.getBoundingClientRect().bottom ?? 0, bottom: window.innerHeight };
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.overflowY === "visible" && style.overflowX === "visible") continue;
    const box = node.getBoundingClientRect();
    room.top = Math.max(room.top, box.top);
    room.bottom = Math.min(room.bottom, box.bottom);
  }
  return room;
}
// A text on the canvas: its words fill its frame.
const WORDS = ":scope > .layout-box > [data-edit-input], :scope > .layout-block-body > [data-edit-input], :scope > [data-edit-input]";

// Open row bars outside the frame that a toolbar above it could cover.
function rowBars(frame: HTMLElement): Rect[] {
  return [...document.querySelectorAll<HTMLElement>(".layout-row-actions")]
    .filter((bar) => !frame.contains(bar) && getComputedStyle(bar).display !== "none")
    .map((bar) => bar.getBoundingClientRect());
}

// Places the toolbar (data-place, --mini-lift) and keeps it placed while the
// page scrolls, resizes or changes.
function useToolbarPlace(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const bar = ref.current;
    const frame = bar?.parentElement;
    if (!bar || !frame) return;
    let queued = 0;
    const place = () => {
      queued = 0;
      const rect = frame.getBoundingClientRect();
      // The page is drawn at the editor's zoom: CSS px are scaled.
      const scale = frame.offsetHeight ? rect.height / frame.offsetHeight : 1;
      const words = Boolean(frame.querySelector(WORDS));
      const room = roomAround(frame);
      const spot = miniToolbarSpot(rect, { width: bar.offsetWidth * scale, height: bar.offsetHeight * scale }, room, rowBars(frame), words, MINI_TOOLBAR_GAP * scale);
      bar.dataset.place = spot.place;
      bar.style.setProperty("--mini-lift", spot.place === "above" ? `${Math.round(spot.lift / (scale || 1))}px` : "0px");
      // Inside a frame whose top has scrolled under the top bar: at the top of what still shows.
      const hidden = Math.max(0, (room.top - rect.top) / (scale || 1));
      const lowest = Math.max(0, frame.offsetHeight - bar.offsetHeight - 2 * MINI_TOOLBAR_GAP);
      bar.style.setProperty("--mini-drop", spot.place === "inside" ? `${Math.round(Math.min(hidden, lowest))}px` : "0px");
    };
    const queue = () => {
      if (!queued) queued = window.requestAnimationFrame(place);
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
    observer?.observe(frame);
    observer?.observe(bar);
    // A row bar opening or closing (the pointer over a row) moves it too.
    const rows = typeof MutationObserver === "undefined" ? null : new MutationObserver(queue);
    const grid = frame.closest(".page-grid-frame") ?? document.body;
    rows?.observe(grid, { attributes: true, attributeFilter: ["class", "data-active-row"], subtree: true });
    window.addEventListener("scroll", queue, true);
    window.addEventListener("resize", queue);
    document.addEventListener("pointerover", queue, true);
    return () => {
      if (queued) window.cancelAnimationFrame(queued);
      observer?.disconnect();
      rows?.disconnect();
      window.removeEventListener("scroll", queue, true);
      window.removeEventListener("resize", queue);
      document.removeEventListener("pointerover", queue, true);
    };
  }, [ref]);
}

// The selection's mini toolbar: just above the selected element's
// top-left corner, so it never covers the element's title or words,
// raised over the row bar when they would meet; with no room above
// (under the editor top bar or a scroller's edge), under a text's frame or
// inside anything else's top-right corner. Its buttons by kind (a card: Edit,
// Move, Lock, Hide, Delete).
export function MiniToolbar({ name, actions, extra, kind, context }: { name: string; actions: MiniAction[]; extra?: ReactNode; kind?: ElementKind; context?: ElementContext }) {
  const shown = kind ? describeElement(kind, context).actions.flatMap((id) => actions.filter((action) => action.id === id)) : actions;
  const [armed, setArmed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useToolbarPlace(ref);
  useEffect(() => {
    const timer = window.setTimeout(() => setArmed(true), MINI_TOOLBAR_ARMING_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div
      ref={ref}
      className={`layout-mini-toolbar${armed ? "" : " is-arming"}`}
      role="toolbar"
      aria-label={`${name} tools`}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {shown.map((action) => (
        <button
          key={action.id}
          type="button"
          className={`layout-mini-button${action.danger ? " is-danger" : ""}`}
          aria-label={action.name}
          aria-pressed={action.pressed === undefined ? undefined : action.pressed}
          title={action.disabled ?? action.label}
          disabled={Boolean(action.disabled)}
          onPointerDown={action.onPointerDown}
          onClick={(event) => action.onClick?.(event)}
        >
          {action.icon}
          <span>{action.label}</span>
        </button>
      ))}
      {(!kind || describeElement(kind, context).actions.includes("delete")) && extra}
    </div>
  );
}
