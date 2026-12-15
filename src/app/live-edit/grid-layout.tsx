import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import {
  coveredSpans,
  gridTemplate,
  linePixels,
  slotOf,
  sameSlot,
  slotKey,
  type FreeRect,
  type GridItem,
  type GridLine,
  type LineRef,
  type PageGridSpec,
  type Slot,
} from "../../../shared/page-grid";

// Draws a version 5 grid (FLOW-454) the same way in view and edit mode
// (FLOW-461): the rows one under another, each its own CSS grid with its own
// columns; a stack is a column of sub-rows, each again its own grid. A row is
// its height in px at least (FLOW-528) and grows to fit; every cell's
// element stretches to the row's height (FLOW-461), so a row that grows
// stretches every element in it, and a stack's sub-rows share the extra
// space (on a record page a card in a column keeps its own height instead,
// FLOW-850: see record-columns.ts). The caller renders each element (and, in edit mode, each empty cell
// and each line's guides). A cell of free elements (FLOW-462) is a positioned
// area holding them at their % places, in stacking order.
//
// FLOW-590: a cell merged down sits in its top row, placed over the rows it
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
  // A line whose elements are all folded (FLOW-422) drops its set height.
  collapsed?: (ref: LineRef) => boolean;
  // A partly folded line keeps the height it had while all its cards were open.
  reservedHeight?: (ref: LineRef) => number;
  // Edit mode: guides drawn over a line (absolutely placed in it).
  lineChrome?: (ref: LineRef, line: GridLine) => ReactNode;
  // Edit mode: the grid's key on each cell of free elements, for drops.
  gridKey?: string;
};

const column = (slot: Slot): CSSProperties => ({ gridColumn: `${slot.x + 1} / span ${slot.w}` });
const downKey = (y: number, x: number) => `${y}:${x}`;
// FLOW-590: a merged-down cell's place over the rows it spans.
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
  lineChrome,
  gridKey,
}: Props<I>) {
  const downs = useDownHeights(grid);
  const setRoot = useCallback(
    (element: HTMLDivElement | null) => {
      downs.root.current = element;
      if (typeof rootRef === "function") rootRef(element);
      else if (rootRef) (rootRef as { current: HTMLDivElement | null }).current = element;
    },
    // The ref objects are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rootRef],
  );
  // A line's cells left to right; a row's stacks where they sit, so the
  // reading order (and Tab order) follows the page.
  const cells = <H extends { x: number; w: number }>(line: GridLine, ref: LineRef, hosts: H[], renderHost?: (host: H) => ReactNode) => {
    const out: ReactNode[] = [];
    const topRow = ref.at === undefined;
    // FLOW-590: cells a merged-down cell above covers stay empty space.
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
      const here = items.filter((i) => sameSlot(slotOf(i), slot));
      if (here.some((i) => i.free)) {
        // FLOW-462: a cell of free elements, each at its % place, back to front.
        out.push(
          <div
            key={`free-${slotKey(slot)}`}
            className="grid-free-area"
            data-free-area={slotKey(slot)}
            data-grid-key={gridKey}
            data-slot-key={gridKey ? slotKey(slot) : undefined}
            data-down={down ? down.h : undefined}
            style={place(column(slot))}
          >
            {[...here]
              .sort((a, b) => (a.free?.z ?? 0) - (b.free?.z ?? 0))
              .map((item) => renderItem(item, { slot, style: freeStyle(item.free ?? { x: 0, y: 0, w: 10000, h: 10000, z: 0 }) }))}
          </div>,
        );
      } else if (here[0]) out.push(renderItem(here[0], { slot, style: place(column(slot)) }));
      else if (renderEmpty) out.push(renderEmpty(slot, place(column(slot))));
      x = slot.x + slot.w;
    }
    return out;
  };
  const lineStyle = (line: GridLine, ref: LineRef): CSSProperties => ({
    gridTemplateColumns: gridTemplate(line.cols),
    columnGap: colGap,
    minHeight: collapsed?.(ref) ? undefined : Math.max(linePixels(line), reservedHeight?.(ref) ?? 0),
  });
  return (
    <div ref={setRoot} className={className} style={{ rowGap }} data-merged-down={downs.any ? "true" : undefined} {...rootProps}>
      {grid.rows.map((row, y) => {
        const ref: LineRef = { y };
        return (
          <div key={`row-${y}`} className="grid-line grid-row" data-row={y} style={lineStyle(row, ref)}>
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
                      return collapsed?.(subRef) ? "auto" : `minmax(${Math.max(linePixels(line), reservedHeight?.(subRef) ?? 0)}px, auto)`;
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

// How a placed element sizes in its cell (FLOW-461): it stretches to fill it,
// unless "Fill the whole space" is off (then its line's set height at least,
// FLOW-389) or it is folded (just its header; the rest of the cell stays empty).
// `fillDefault` is what an element without its own setting does: Settings
// pages' cards don't fill (FLOW-534 Q2), nor do a record page's cards in a
// column (FLOW-850, blockFillDefault); every other page's do.
export function fillStyle(item: { fill?: boolean; free?: FreeRect }, grid: PageGridSpec, slot: LineRef, folded: boolean, fillDefault = true) {
  // A free element (FLOW-462) keeps its own place and size.
  if (item.free) return {};
  if (folded) return { alignSelf: "start" } as const;
  if (item.fill ?? fillDefault) return { alignSelf: "stretch" } as const;
  const row = grid.rows[slot.y];
  const line = slot.at !== undefined && slot.sub !== undefined ? row?.stacks.find((s) => s.x === slot.at)?.rows[slot.sub] : row;
  return { alignSelf: "start", minHeight: line ? linePixels(line) : undefined } as const;
}

// A free element's place in its cell (FLOW-462): percentages of the cell's
// width and height, so it keeps them at every screen width; its stacking
// order among the cell's free elements.
export const freeStyle = (rect: FreeRect): CSSProperties => ({
  position: "absolute",
  left: `${rect.x / 100}%`,
  top: `${rect.y / 100}%`,
  width: `${rect.w / 100}%`,
  height: `${rect.h / 100}%`,
  zIndex: rect.z + 1,
});

// FLOW-534 Q2: a Settings page's cards default to "Fill the whole space" off,
// so a short card is only as tall as its content; elsewhere they fill (FLOW-461).
export const pageFillDefault = (pageKey: string) => !pageKey.startsWith("settings.");
