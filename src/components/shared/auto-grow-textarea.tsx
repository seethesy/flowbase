import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";
import "./auto-grow-textarea.css";

// A text box that grows with its text instead of scrolling, and
// shrinks back when text is removed. With `fillRow`, inside a table cell it is
// also never shorter than the cell's row, so a Notes box fills its row. Used by
// the staffing sheet's Notes and event name; the event's Staffing card uses it
// too.

// The height the box takes: its text's, or the row's room when that is taller.
export function autoGrowHeight(content: number, room: number) {
  return Math.ceil(Math.max(content, room));
}

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & { fillRow?: boolean };

export const AutoGrowTextarea = forwardRef<HTMLTextAreaElement, Props>(function AutoGrowTextarea(
  { fillRow = false, className, rows = 1, ...props },
  ref,
) {
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => box.current!, []);
  const fit = useCallback(() => {
    const field = box.current;
    if (!field) return;
    const style = getComputedStyle(field);
    const edges = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    // Collapse first, so the text's own height (and the row's height without
    // this box) can be read.
    field.style.height = "auto";
    const content = field.scrollHeight + edges;
    let room = 0;
    const cell = fillRow ? field.closest("td") : null;
    // Phone width stacks a row's cells into a card: nothing to fill then.
    if (cell && getComputedStyle(cell).display === "table-cell") {
      const padding = parseFloat(getComputedStyle(cell).paddingTop) + parseFloat(getComputedStyle(cell).paddingBottom);
      const above = field.getBoundingClientRect().top - cell.getBoundingClientRect().top - parseFloat(getComputedStyle(cell).paddingTop);
      const row = cell.parentElement?.getBoundingClientRect().height ?? 0;
      room = row - padding - Math.max(0, above);
    }
    field.style.height = `${autoGrowHeight(content, room)}px`;
  }, [fillRow]);
  useLayoutEffect(fit, [fit, props.value]);
  // The row grows or shrinks when its other cells change (a role added) or the
  // window is resized.
  useEffect(() => {
    const field = box.current;
    if (!field || typeof ResizeObserver === "undefined") return;
    const row = fillRow ? field.closest("tr") : null;
    let last = "";
    const observer = new ResizeObserver(() => {
      const size = `${row?.getBoundingClientRect().height ?? 0}x${field.getBoundingClientRect().width}`;
      if (size === last) return;
      last = size;
      fit();
    });
    observer.observe(field);
    if (row) for (const cell of Array.from(row.children)) if (!cell.contains(field)) observer.observe(cell);
    return () => observer.disconnect();
  }, [fit, fillRow]);
  return (
    <textarea {...props} ref={box} rows={rows} className={className ? `auto-grow ${className}` : "auto-grow"}
      onInput={(event) => { fit(); props.onInput?.(event); }} />
  );
});
