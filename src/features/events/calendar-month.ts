import { useCallback, useRef, useState } from "react";
import type { CalendarView } from "./calendar-entries";

// The month grid's 4:3 day cells (square before). The grid
// takes its block's full width and calendar.css makes each day cell three
// quarters as tall as a column is wide; this measures the width to say how
// many entries fit in a cell before "+N more". Week view keeps its taller time
// grid and Day view is unchanged: neither limits entries. Below SMALL_CELL
// month entries collapse to dots and the link to "+N". On a phone a
// cell at least NAMES_CELL wide shows up to two one-line names, then "+N", in
// a taller cell; narrower ones show dots.

// Width : height of a month day cell.
export const MONTH_CELL_RATIO = 4 / 3;
// A day cell's day number, one entry line and the "+N more" line, in pixels.
const DAY_NUMBER = 26;
const ENTRY_LINE = 21;
const MORE_LINE = 18;
export const SMALL_CELL = 64;
export const NAMES_CELL = 48;
// How many names a phone's month cell shows before "+N".
export const PHONE_NAMES = 2;

// How a month cell draws its entries: chips with time and name, short names
// (a phone), or dots. `column` is a day column's width in pixels (0 before it
// is measured).
export type MonthCellLook = "chips" | "names" | "dots";
export function monthCellLook(column: number, phone: boolean): MonthCellLook {
  if (column <= 0) return "chips";
  if (phone) return column >= NAMES_CELL ? "names" : "dots";
  return column < SMALL_CELL ? "dots" : "chips";
}

// A month cell's height for a column `width` pixels wide.
export const monthCellHeight = (width: number) => width / MONTH_CELL_RATIO;

// How many entries a cell `height` pixels tall shows before "+N more" (at
// least one: FullCalendar reads 0 as no limit).
export function entriesThatFit(height: number) {
  return Math.max(1, Math.floor((height - DAY_NUMBER - MORE_LINE) / ENTRY_LINE));
}

// FullCalendar's dayMaxEvents for a view: what fits a month cell; no limit in
// Week and Day.
export function maxEntries(view: CalendarView, width: number): number | boolean {
  if (view !== "month") return false;
  return width > 0 ? entriesThatFit(monthCellHeight(width / 7)) : true;
}

// The look and FullCalendar's dayMaxEvents for a grid `width` pixels wide.
export function monthCells(view: CalendarView, width: number, phone: boolean): { look: MonthCellLook; maxEvents: number | boolean } {
  const look = view === "month" ? monthCellLook(width / 7, phone) : "chips";
  return { look, maxEvents: look === "names" ? PHONE_NAMES : maxEntries(view, width) };
}

export function useMonthCells(view: CalendarView, phone: boolean) {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    // The content box, as the observer reports it.
    const style = getComputedStyle(element);
    setWidth(element.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0"));
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.current.observe(element);
  }, []);
  return { ref, ...monthCells(view, width, phone) };
}
