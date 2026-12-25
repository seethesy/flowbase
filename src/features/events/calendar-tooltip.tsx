import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EventDisplayInfo, MountInfo } from "@fullcalendar/react";
import { entryTooltip } from "./calendar-entries";

// Hovering or tabbing to a calendar entry shows its full name and time
// in a styled tooltip above the page, so a cell's overflow never
// clips it. Every layer's entries and those in the "+N more" popover get it.
// A touch shows none: a tap opens the side panel as before.

const SHOW_DELAY = 150;
const TOOLTIP_ID = "calendar-entry-tooltip";
const EDGE = 8;

type Tip = { text: string; x: number; y: number; below: boolean };

export function useEntryTooltip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const current = useRef<HTMLElement | null>(null);
  const cleanups = useRef(new WeakMap<HTMLElement, () => void>());

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    current.current?.removeAttribute("aria-describedby");
    current.current = null;
    setTip(null);
  }, []);

  const show = useCallback((el: HTMLElement, text: () => string, delay: number) => {
    window.clearTimeout(timer.current);
    if (current.current && current.current !== el) current.current.removeAttribute("aria-describedby");
    current.current = el;
    timer.current = window.setTimeout(() => {
      if (current.current !== el || !el.isConnected) return;
      const rect = el.getBoundingClientRect();
      const below = rect.top < 56;
      el.setAttribute("aria-describedby", TOOLTIP_ID);
      setTip({ text: text(), x: rect.left + rect.width / 2, y: below ? rect.bottom + 6 : rect.top - 6, below });
    }, delay);
  }, []);

  // A scroll moves the entry away from a fixed tooltip.
  useEffect(() => {
    if (!tip) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [tip, hide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const didMount = useCallback(
    (arg: MountInfo<EventDisplayInfo>) => {
      const el = arg.el;
      const text = () => entryTooltip(arg.event);
      // A focus that a press caused (a click or a tap) shows nothing; Tab does.
      let pressed = false;
      const enter = (event: PointerEvent) => {
        if (event.pointerType !== "touch") show(el, text, SHOW_DELAY);
      };
      const down = () => {
        pressed = true;
      };
      const focus = () => {
        if (!pressed) show(el, text, 0);
        pressed = false;
      };
      const leave = () => {
        if (current.current === el) hide();
      };
      const key = (event: KeyboardEvent) => {
        if (event.key === "Escape") leave();
      };
      el.addEventListener("pointerenter", enter);
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerleave", leave);
      el.addEventListener("focus", focus);
      el.addEventListener("blur", leave);
      el.addEventListener("click", leave);
      el.addEventListener("keydown", key);
      cleanups.current.set(el, () => {
        el.removeEventListener("pointerenter", enter);
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointerleave", leave);
        el.removeEventListener("focus", focus);
        el.removeEventListener("blur", leave);
        el.removeEventListener("click", leave);
        el.removeEventListener("keydown", key);
        leave();
      });
    },
    [show, hide],
  );

  const willUnmount = useCallback((arg: MountInfo<EventDisplayInfo>) => {
    cleanups.current.get(arg.el)?.();
    cleanups.current.delete(arg.el);
  }, []);

  const element =
    tip &&
    createPortal(
      <div
        id={TOOLTIP_ID}
        role="tooltip"
        className={`calendar-tooltip${tip.below ? " calendar-tooltip--below" : ""}`}
        style={{ left: Math.min(Math.max(tip.x, EDGE + 140), window.innerWidth - EDGE - 140), top: tip.y }}
      >
        {tip.text}
      </div>,
      document.body,
    );

  return { didMount, willUnmount, element };
}
