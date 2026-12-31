import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Collision,
  type CollisionDetection,
  type DragMoveEvent,
} from "@dnd-kit/core";
import { clsx } from "clsx";
import { GripVertical } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { usePageLayoutContext } from "../../app/live-edit/layout-context";
import "./reorder-list.css";

// A list whose rows are put in order by a handle at their left edge: dragged by
// mouse or touch, or moved one place by the arrow keys on the focused handle.
// The dragged row lifts and follows the pointer, a line shows where it lands,
// and dropping it outside the list puts it back. The new order shows at once
// and is saved by `onReorder`; a refused save puts the old one back.
//
// Rows can stand under headings: a heading row carries the rows under it, up to
// the next heading, and only lands beside another heading's rows; any other row
// goes under the heading it is put below, and above the first heading under none.

// The ids with `id`, and the rows it carries (`count` with itself), moved to the
// gap `gap`: 0 is before the first row, the number of rows after the last one.
export function movedTo(ids: readonly string[], id: string, gap: number, count = 1): string[] {
  const from = ids.indexOf(id);
  const rest = [...ids];
  const block = rest.splice(from, count);
  rest.splice(gap >= from + count ? gap - count : Math.min(gap, from), 0, ...block);
  return rest;
}

// The gaps a heading can go to, which are before each heading and after the last
// row, and the one of them nearest to `gap`.
const headingGaps = (rows: readonly ReorderRow[]) => [...rows.flatMap((row, index) => (row.heading ? [index] : [])), rows.length];
export const nearestHeadingGap = (rows: readonly ReorderRow[], gap: number) =>
  headingGaps(rows).reduce((best, each) => (Math.abs(each - gap) < Math.abs(best - gap) ? each : best));

// The gap a pointer is over, or null outside the list: the half of the row it
// is on decides whether that is before or after the row.
export const LIST_MARGIN = 12;
export function gapAt(rows: readonly { top: number; bottom: number; left: number; right: number }[], pointer: { x: number; y: number }): number | null {
  if (!rows.length) return null;
  const { x, y } = pointer;
  if (y < rows[0].top - LIST_MARGIN || y > rows[rows.length - 1].bottom + LIST_MARGIN) return null;
  if (x < rows[0].left - LIST_MARGIN || x > rows[0].right + LIST_MARGIN) return null;
  const after = rows.findIndex((row) => y < (row.top + row.bottom) / 2);
  return after < 0 ? rows.length : after;
}

// The list says where a row went itself, so the drag library stays quiet.
const quiet = { onDragStart: () => undefined, onDragOver: () => undefined, onDragEnd: () => undefined, onDragCancel: () => undefined };

export type ReorderRow = { id: string; name: string; heading?: boolean };
type Moved = { name: string; position: number; count: number; heading?: string };

// Where a moved row is, counted among the headings, or among the rows under its heading.
function placeOf(rows: readonly ReorderRow[], id: string): Moved {
  const at = rows.findIndex((row) => row.id === id);
  const row = rows[at];
  const under = (index: number) => rows.slice(0, index + 1).reverse().find((each) => each.heading);
  const peers = rows.filter((each, index) => (row.heading ? each.heading : !each.heading && under(index) === under(at)));
  return { name: row.name, position: peers.indexOf(row) + 1, count: peers.length, heading: row.heading ? undefined : under(at)?.name };
}

export function ReorderList<R extends ReorderRow>({ rows, label, className = "", onReorder, children, footer, fixed = false, rowProps }: {
  rows: readonly R[];
  // The list's name.
  label: string;
  className?: string;
  // Saves the new order of ids, in which the row `id` moved; false when it was refused.
  onReorder: (ids: string[], id: string) => Promise<boolean>;
  // A row's content, with its handle to put at the left edge.
  children: (row: R, handle: ReactNode) => ReactNode;
  // The order can't be changed (for someone who only reads it, or while only
  // some rows show): the rows have no handle.
  fixed?: boolean;
  // A row's own class and data attributes.
  rowProps?: (row: R) => { className?: string } & Partial<Record<`data-${string}`, string | boolean>>;
  // Rows after the ordered ones, which stay where they are.
  footer?: ReactNode;
}) {
  const editing = Boolean(usePageLayoutContext()?.editing);
  // The order just chosen, shown until its save is back.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<{ id: string; gap: number | null; y: number } | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);
  const saving = useRef(false);
  const waiting = useRef<{ id: string; order: string[] }[]>([]);
  const focus = useRef<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const shown = chosen
    ? [...chosen.flatMap((id) => rows.find((row) => row.id === id) ?? []), ...rows.filter((row) => !chosen.includes(row.id))]
    : rows;
  const ids = shown.map((row) => row.id);
  // How many rows move with a row, itself included.
  const carried = (id: string) => {
    const from = ids.indexOf(id);
    if (!shown[from]?.heading) return 1;
    const next = shown.findIndex((row, index) => index > from && row.heading);
    return (next < 0 ? ids.length : next) - from;
  };

  // One save at a time, in order: a move made meanwhile is saved after it. Moves
  // of one row waiting together are one.
  const save = async (id: string, order: string[]) => {
    setChosen(order);
    if (waiting.current.at(-1)?.id === id) waiting.current.pop();
    waiting.current.push({ id, order });
    if (saving.current) return;
    saving.current = true;
    try {
      for (let next = waiting.current.shift(); next; next = waiting.current.shift())
        if (!await onReorder(next.order, next.id)) waiting.current = [];
    } finally {
      saving.current = false;
      waiting.current = [];
      setChosen(null);
    }
  };
  const move = (id: string, gap: number) => {
    const order = movedTo(ids, id, gap, carried(id));
    if (order.every((each, index) => each === ids[index])) return;
    setMoved(placeOf(order.map((each) => shown.find((row) => row.id === each)!), id));
    void save(id, order);
  };
  const onKeyDown = (id: string) => (event: KeyboardEvent) => {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!step || editing) return;
    event.preventDefault();
    const from = ids.indexOf(id);
    // A row goes past the next row, a heading past the next heading and its rows.
    const stops = shown[from].heading ? headingGaps(shown) : [...ids.keys(), ids.length];
    const gap = stops[stops.indexOf(from) + (step < 0 ? -1 : 2)];
    if (gap === undefined) return;
    focus.current = id;
    move(id, gap);
  };
  // A row moved with the keyboard keeps focus on its handle, also when a
  // refused save puts it back.
  useLayoutEffect(() => {
    if (!focus.current || (document.activeElement && document.activeElement !== document.body)) return;
    list.current?.querySelector<HTMLElement>(`[data-reorder-handle="${focus.current}"]`)?.focus();
  }, [chosen, rows]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const collide: CollisionDetection = ({ active, pointerCoordinates, droppableRects }) => {
    const rects = ids.flatMap((id) => droppableRects.get(id) ?? []);
    const over = pointerCoordinates && rects.length === ids.length ? gapAt(rects, pointerCoordinates) : null;
    if (over === null) return [];
    const gap = shown[ids.indexOf(String(active.id))]?.heading ? nearestHeadingGap(shown, over) : over;
    return [{ id: ids[Math.min(gap, ids.length - 1)], data: { gap } }];
  };
  const gapOf = (collisions: Collision[] | null) => (collisions?.[0]?.data as { gap: number } | undefined)?.gap ?? null;
  const follow = ({ active, collisions, delta }: DragMoveEvent) => setDrag({ id: String(active.id), gap: gapOf(collisions), y: delta.y });
  const from = drag ? ids.indexOf(drag.id) : -1;
  const end = drag ? from + carried(drag.id) : -1;
  // No line where the row already is.
  const landing = drag && drag.gap !== null && (drag.gap < from || drag.gap > end) ? drag.gap : null;
  return (
    <>
      <DndContext sensors={sensors} collisionDetection={collide} accessibility={{ announcements: quiet }}
        onDragStart={({ active }) => { focus.current = null; setDrag({ id: String(active.id), gap: null, y: 0 }); }}
        onDragMove={follow} onDragOver={follow}
        onDragCancel={() => setDrag(null)}
        onDragEnd={({ active, collisions }) => {
          setDrag(null);
          const gap = gapOf(collisions);
          if (gap !== null) move(String(active.id), gap);
        }}>
        <ul ref={list} className={`reorder-list ${className}`} aria-label={label}>
          {shown.map((row, index) => (
            <Row key={row.id} row={row} own={rowProps?.(row)} fixed={fixed} onKeyDown={onKeyDown(row.id)}
              follows={drag && index > from && index < end ? drag.y : undefined}
              landing={landing === index ? "before" : landing === shown.length && index === shown.length - 1 ? "after" : undefined}>
              {(handle) => children(row, handle)}
            </Row>
          ))}
          {footer}
        </ul>
      </DndContext>
      <p className="sr-only" aria-live="assertive">
        {moved && (moved.heading === undefined
          ? <T id="shared.reorder.moved" values={moved}>{"{name} is now {position} of {count}."}</T>
          : <T id="shared.reorder.moved-under" values={{ ...moved, heading: moved.heading }}>{"{name} is now {position} of {count} in {heading}."}</T>)}
      </p>
    </>
  );
}

function Row({ row, own, fixed, landing, follows, onKeyDown, children }: {
  row: ReorderRow;
  own?: { className?: string };
  fixed: boolean;
  landing?: "before" | "after";
  // How far the heading that carries this row has been dragged.
  follows?: number;
  onKeyDown: (event: KeyboardEvent) => void;
  children: (handle: ReactNode) => ReactNode;
}) {
  const { listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } = useDraggable({ id: row.id, disabled: fixed });
  const { setNodeRef: setDropRef } = useDroppable({ id: row.id, disabled: fixed });
  const element = useRef<HTMLLIElement>(null);
  useEffect(() => {
    setNodeRef(element.current);
    setDropRef(element.current);
  }, [setNodeRef, setDropRef]);
  const label = useCopy("shared.reorder.handle", "Reorder {name}. Drag, or press the arrow keys.", { name: row.name });
  const offset = transform ? transform.y : follows;
  return (
    <li {...own} ref={element} className={clsx("reorder-list__row", own?.className, (isDragging || follows !== undefined) && "is-lifted")} data-landing={landing}
      style={offset === undefined ? undefined : { transform: `translate3d(0, ${offset}px, 0)` }}>
      {children(fixed ? null : (
        <button ref={setActivatorNodeRef} type="button" className="reorder-list__handle" data-reorder-handle={row.id} data-own-sound=""
          aria-label={label} title={label} {...listeners} onKeyDown={onKeyDown}>
          <GripVertical size={18} aria-hidden="true" />
        </button>
      ))}
    </li>
  );
}
