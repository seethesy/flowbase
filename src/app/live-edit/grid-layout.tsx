import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import {
  coveredSpans,
  gridTemplate,
  lineFixed,
  linePixels,
  slotOf,
  sameSlot,
  type GridItem,
  type GridLine,
  type LineRef,
  type PageGridSpec,
  type Slot,
} from "../../../shared/page-grid";

// Draws a version 5 grid the same way in view and edit mode:
// the rows one under another, each its own CSS grid with its own
// columns; a stack is a column of sub-rows, each again its own grid. A row is
// its height in px at least and grows to fit; every cell's
// element stretches to the row's height, so a row that grows
// stretches every element in it, and a stack's sub-rows share the extra
// space (on a record page a card in a column keeps its own height instead,
// see record-columns.ts). A row an Admin set shorter than its content (its
// `fixed`) is exactly its height instead: its elements are as tall as the row
// and what doesn't fit scrolls inside them (`data-fixed`). The caller renders
// each element (and, in edit mode, each empty cell and each line's guides).
//
// A cell merged down sits in its top row, placed over the rows it
// spans (absolutely, in its grid area, so it never makes its own row taller):
// as tall as from the top of its first row to the bottom of its last,
// measured after each layout. The cells it covers below keep their space empty.

export type CellPlace = { slot: Slot; style: CSSProperties };

type Props<I extends GridItem> = {
  grid: PageGridSpec;
  // The elements placed on the grid, each in its slot.
  items: I[];
  colGap: number;
  rowGap: number;
  className: string;
  rootRef?: Ref<HTMLDivElement>;
  rootProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>;
  renderItem: (item: I, place: CellPlace) => ReactNode;
  // Edit mode: an empty cell or merged area.
  renderEmpty?: (slot: Slot, style: CSSProperties) => ReactNode;
  // A line whose elements are all folded drops its set height.
  collapsed?: (ref: LineRef) => boolean;
  // A partly folded line keeps the height it had while all its cards were open.
  reservedHeight?: (ref: LineRef) => number;
  // The space a stack is stretched by goes to its last sub-row, so the row's
  // columns end level (record-columns.ts).
  levelStacks?: boolean;
  // Edit mode: guides drawn over a line (absolutely placed in it).
  lineChrome?: (ref: LineRef, line: GridLine) => ReactNode;
};

const column = (slot: Slot): CSSProperties => ({ gridColumn: `${slot.x + 1} / span ${slot.w}` });
const downKey = (y: number, x: number) => `${y}:${x}`;
// A merged-down cell's place over the rows it spans.
const spanning = (slot: Slot, height: number): CSSProperties => ({ ...column(slot), position: "absolute", top: 0, left: 0, width: "100%", height });

// The px height of each merged-down cell: from the top of its first row to the
// bottom of its last, measured on screen after each layout and on resize.
function useDownHeights(grid: PageGridSpec) {
  const root = useRef<HTMLDivElement | null>(null);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const downs = grid.rows.flatMap((row, y) => (row.downs ?? []).map((down) => ({ y, x: down.x, h: down.h })));
  const signature = JSON.stringify(downs);
  const measure = useCallback(() => {
    const element = root.current;
    if (!element) return;
    const rows = [...element.querySelectorAll<HTMLElement>(":scope > .grid-row")];
    const next: Record<string, number> = {};
    for (const down of JSON.parse(signature) as { y: number; x: number; h: number }[]) {
      const top = rows[down.y];
      const last = rows[down.y + down.h - 1];
      if (top && last) next[downKey(down.y, down.x)] = last.offsetTop + last.offsetHeight - top.offsetTop;
    }
    setHeights((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  }, [signature]);
  useLayoutEffect(() => {
    if (signature === "[]") return;
    measure();
    const element = root.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const row of element.querySelectorAll(":scope > .grid-row")) observer.observe(row);
    return () => observer.disconnect();
  });
  return { root, heights, any: signature !== "[]" };
}

export function GridLayout<I extends GridItem>({
  grid,
  items,
  colGap,
  rowGap,
  className,
  rootRef,
  rootProps,
  renderItem,
  renderEmpty,
  collapsed,
  reservedHeight,
  levelStacks = false,
  lineChrome,
}: Props<I>) {
  const downs = useDownHeights(grid);
  const setRoot = useCallback(
    (element: HTMLDivElement | null) => {
      downs.root.current = element;
      if (typeof rootRef === "function") rootRef(element);
      else if (rootRef) (rootRef as { current: HTMLDivElement | null }).current = element;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The ref objects are stable.
    [rootRef],
  );
  // A line's cells left to right; a row's stacks where they sit, so the
  // reading order (and Tab order) follows the page.
  const cells = <H extends { x: number; w: number }>(line: GridLine, ref: LineRef, hosts: H[], renderHost?: (host: H) => ReactNode) => {
    const out: ReactNode[] = [];
    const topRow = ref.at === undefined;
    // Cells a merged-down cell above covers stay empty space.
    const covered = topRow ? coveredSpans(grid, ref.y) : [];
    for (let x = 0; x < line.cols.length; ) {
      const hidden = covered.find((span) => x >= span.x && x < span.x + span.w);
      if (hidden) {
        out.push(<div key={`covered-${hidden.x}`} className="grid-covered" data-covered={`${ref.y}:${hidden.x}`} aria-hidden="true" style={column({ ...ref, ...hidden })} />);
        x = hidden.x + hidden.w;
        continue;
      }
      const host = hosts.find((h) => x >= h.x && x < h.x + h.w);
      if (host) {
        out.push(renderHost?.(host));
        x = host.x + host.w;
        continue;
      }
      const merge = line.merges.find((m) => x >= m.x && x < m.x + m.w);
      const slot: Slot = { ...ref, x: merge?.x ?? x, w: merge?.w ?? 1 };
      const down = topRow ? grid.rows[ref.y].downs?.find((d) => d.x === slot.x && d.w === slot.w) : undefined;
      const fallback = down ? grid.rows.slice(ref.y, ref.y + down.h).reduce((total, row) => total + linePixels(row), 0) + rowGap * (down.h - 1) : 0;
      const place = (style: CSSProperties) => (down ? { ...style, ...spanning(slot, downs.heights[downKey(ref.y, slot.x)] ?? fallback) } : style);
      const here = items.find((i) => sameSlot(slotOf(i), slot));
      if (here) out.push(renderItem(here, { slot, style: place(column(slot)) }));
      else if (renderEmpty) out.push(renderEmpty(slot, place(column(slot))));
      x = slot.x + slot.w;
    }
    return out;
  };
  // A fixed row whose elements are all folded shrinks to them like any other.
  const fixedHere = (ref: LineRef) => lineFixed(grid, ref) && !collapsed?.(ref);
  const lineStyle = (line: GridLine, ref: LineRef): CSSProperties => ({
    gridTemplateColumns: gridTemplate(line.cols),
    columnGap: colGap,
    ...(fixedHere(ref)
      ? { height: linePixels(line), gridTemplateRows: "minmax(0, 1fr)" }
      : { minHeight: collapsed?.(ref) ? undefined : Math.max(linePixels(line), reservedHeight?.(ref) ?? 0) }),
  });
  return (
    <div ref={setRoot} className={className} style={{ rowGap, "--page-gap": `${rowGap}px` } as CSSProperties} data-merged-down={downs.any ? "true" : undefined} {...rootProps}>
      {grid.rows.map((row, y) => {
        const ref: LineRef = { y };
        return (
          <div key={`row-${y}`} className="grid-line grid-row" data-row={y} data-fixed={fixedHere(ref) ? "true" : undefined} data-shrunk={collapsed?.(ref) ? "true" : undefined} style={lineStyle(row, ref)}>
            {cells(row, ref, row.stacks, (stack) => (
              <div
                key={`stack-${stack.x}`}
                className="grid-stack"
                data-stack={`${y}.${stack.x}`}
                style={{
                  ...column({ y, x: stack.x, w: stack.w }),
                  rowGap,
                  gridTemplateRows: stack.rows
                    .map((line, sub) => {
                      const subRef = { y, at: stack.x, sub };
                      return collapsed?.(subRef) ? "auto" : `minmax(${Math.max(linePixels(line), reservedHeight?.(subRef) ?? 0)}px, ${levelStacks && sub === stack.rows.length - 1 ? "1fr" : "auto"})`;
                    })
                    .join(" "),
                }}
              >
                {stack.rows.map((line, sub) => {
                  const subRef: LineRef = { y, at: stack.x, sub };
                  return (
                    <div key={`sub-${sub}`} className="grid-line grid-subrow" data-row={y} data-stack={`${y}.${stack.x}`} data-sub={sub} style={{ ...lineStyle(line, subRef), minHeight: undefined }}>
                      {cells(line, subRef, [])}
                      {lineChrome?.(subRef, line)}
                    </div>
                  );
                })}
              </div>
            ))}
            {lineChrome?.(ref, row)}
          </div>
        );
      })}
    </div>
  );
}

// How a placed element sizes in its cell: it stretches to fill it,
// unless "Fill the whole space" is off (then its line's set height at least)
// or it is folded (just its header; the rest of the cell stays empty). In a
// fixed row every open element is exactly the row's height.
// `fillDefault` is what an element without its own setting does: Settings
// pages' cards don't fill, nor do a record page's cards in a
// column (blockFillDefault); every other page's do.
export function fillStyle(item: { fill?: boolean }, grid: PageGridSpec, slot: LineRef, folded: boolean, fillDefault = true) {
  if (folded) return { alignSelf: "start" } as const;
  if ((item.fill ?? fillDefault) || lineFixed(grid, slot)) return { alignSelf: "stretch" } as const;
  const row = grid.rows[slot.y];
  const line = slot.at !== undefined && slot.sub !== undefined ? row?.stacks.find((s) => s.x === slot.at)?.rows[slot.sub] : row;
  return { alignSelf: "start", minHeight: line ? linePixels(line) : undefined } as const;
}

// A Settings page's cards default to "Fill the whole space" off,
// so a short card is only as tall as its content; elsewhere they fill.
export const pageFillDefault = (pageKey: string) => !pageKey.startsWith("settings.");
