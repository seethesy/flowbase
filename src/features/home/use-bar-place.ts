import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { keepFocus } from "./action-bar-button";
import { cornerOf, EDGE, labelShift, opening, placeAt, storedPlace, storePlace, type Area, type BarPlace, type Corner } from "./action-bar-place";
import { bottomBarRects, liftAbove, watchBottomBars } from "./bottom-bars";

// Moves the action bar (action-bar.tsx): by its handle or its closed icon, with
// the pointer or the arrow keys, anywhere in the page area.

// How far a press travels before it is a drag; a finger wobbles more.
const DRAG_FROM = { mouse: 4, touch: 8 };
const STEP = 16;
const BIG_STEP = 64;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
// The menus' and the transcript panel's widths (action-bar.css).
const MENU_WIDTH = 280;
const PANEL_WIDTH = 380;

// Beside the sidebar and under the top bar. The top bar scrolls away with the
// page; its room stays free so the bar doesn't move as the page scrolls.
function pageArea(): Area {
  const main = document.querySelector(".app-main");
  const header = main?.querySelector(".top-header")?.getBoundingClientRect();
  return {
    left: Math.max(0, main?.getBoundingClientRect().left ?? 0) + EDGE,
    top: Math.max(0, header ? header.bottom + window.scrollY : 0) + EDGE,
    right: document.documentElement.clientWidth - EDGE,
    bottom: window.innerHeight - EDGE,
  };
}

type Spot = Corner & {
  height: number;
  down: boolean;
  room: number;
  // Clears the page's bottom bars from the bottom of the screen (a phone's transcript panel).
  lift: number;
  taskifyEnd: boolean;
  pinEnd: boolean;
  panel?: "start" | "end";
};
const sameSpot = (a: Spot | null, b: Spot | null) =>
  a === b || Boolean(a && b && (Object.keys({ ...a, ...b }) as (keyof Spot)[]).every((key) => a[key] === b[key]));

function spotFor(bar: HTMLElement, place: BarPlace, dragging: boolean): Spot {
  const area = pageArea();
  // The layout size: the entrance animation doesn't change it.
  const size = { width: bar.offsetWidth, height: bar.offsetHeight };
  // Under the pointer while dragged; it clears a bottom bar once let go.
  const corner = cornerOf(area, size, place, dragging ? [] : bottomBarRects());
  // A menu opens from its own button's left edge, unless it would end past the
  // page area; then from the button's right edge.
  const barLeft = bar.getBoundingClientRect().left;
  const pastEnd = (slot: string) => {
    const wrap = bar.querySelector(slot);
    return Boolean(wrap) && corner.left + wrap!.getBoundingClientRect().left - barLeft + MENU_WIDTH > area.right;
  };
  const middle = corner.left + size.width / 2;
  return {
    left: Math.round(corner.left),
    top: Math.round(corner.top),
    height: size.height,
    ...opening(area, size, corner),
    lift: liftAbove(),
    taskifyEnd: pastEnd(".taskify"),
    pinEnd: pastEnd(".pinned-record"),
    panel: middle - PANEL_WIDTH / 2 < area.left ? "start" : middle + PANEL_WIDTH / 2 > area.right ? "end" : undefined,
  };
}

// Each label is centred on its button; one that would be cut off at a side of
// the page area moves in. Its text can change at any time, so this also runs
// when a button is about to show it.
export function fitLabels(host: HTMLElement | null) {
  const area = pageArea();
  for (const label of host?.querySelectorAll<HTMLElement>(".action-bar__label") ?? []) {
    label.style.translate = "";
    const shift = labelShift(area, label.getBoundingClientRect());
    if (shift) label.style.translate = `${shift}px`;
  }
}

// The click the browser sends after a drag's release isn't a press.
function dropClick() {
  const stop = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", stop, true), 50);
}

// `closed`: the bar is its icon, another element of another size.
export function useBarPlace(userId: string, host: RefObject<HTMLElement | null>, closed: boolean) {
  const [place, setPlace] = useState(() => storedPlace(userId));
  const [dragging, setDragging] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const press = useRef<{ id: number; x: number; y: number; corner: Corner; before: BarPlace | null; to: BarPlace | null } | null>(null);
  const bar = () => host.current?.firstElementChild as HTMLElement | null | undefined;

  const measure = () => {
    const element = bar();
    const next = place && element ? spotFor(element, place, dragging) : null;
    setSpot((current) => (sameSpot(current, next) ? current : next));
  };
  const latest = useRef(measure);
  latest.current = measure;
  // Before the browser paints, so the bar never shows anywhere else first.
  useLayoutEffect(() => latest.current(), [place, dragging, closed]);
  // Once the bar is drawn at its new spot.
  useLayoutEffect(() => fitLabels(host.current), [host, spot, closed]);
  const moved = place !== null;
  useEffect(() => {
    if (!moved) return;
    const read = () => latest.current();
    const stop = watchBottomBars(read);
    // The sidebar opening or folding, and the bar growing with a pinned name.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    const main = document.querySelector(".app-main");
    const element = bar();
    if (main) observer?.observe(main);
    if (element) observer?.observe(element);
    return () => {
      stop();
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `closed` draws another element to watch
  }, [moved, closed]);

  // The bar turned into its icon, or back, under a press: there is nothing left to drag.
  useEffect(() => () => {
    press.current = null;
    setDragging(false);
  }, [closed]);

  const moveTo = (element: HTMLElement, corner: Corner) => {
    const next = placeAt(pageArea(), { width: element.offsetWidth, height: element.offsetHeight }, corner);
    setPlace(next);
    return next;
  };
  const release = (event: PointerEvent, keep: boolean) => {
    const from = press.current;
    if (!from || from.id !== event.pointerId) return;
    press.current = null;
    if (!from.to) return;
    setDragging(false);
    if (keep) {
      storePlace(userId, from.to);
      dropClick();
    } else setPlace(from.before);
  };
  const grab = {
    onMouseDown: keepFocus,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      keepFocus(event);
      const element = bar();
      // Ctrl and a press is a Mac's right click.
      if (!element || press.current?.to || event.button !== 0 || event.ctrlKey) return;
      const { left, top } = element.getBoundingClientRect();
      press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, corner: { left, top }, before: place, to: null };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = press.current;
      const element = bar();
      if (!from || !element || from.id !== event.pointerId) return;
      // The release went somewhere else, such as a context menu.
      if (!event.buttons) return release(event, false);
      const x = event.clientX - from.x;
      const y = event.clientY - from.y;
      if (!from.to && Math.hypot(x, y) < (event.pointerType === "touch" ? DRAG_FROM.touch : DRAG_FROM.mouse)) return;
      setDragging(true);
      from.to = moveTo(element, { left: from.corner.left + x, top: from.corner.top + y });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => release(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => release(event, false),
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => release(event, false),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const element = bar();
      if (!element || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Home") {
        event.preventDefault();
        setPlace(null);
        storePlace(userId, null);
        return;
      }
      const arrow = ARROWS[event.key];
      if (!arrow) return;
      event.preventDefault();
      const step = event.shiftKey ? BIG_STEP : STEP;
      const { left, top } = element.getBoundingClientRect();
      storePlace(userId, moveTo(element, { left: left + arrow[0] * step, top: top + arrow[1] * step }));
    },
  };
  return { spot: place ? spot : null, dragging, grab };
}
