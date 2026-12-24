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
import { GripVertical } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { usePageLayoutContext } from "../../app/live-edit/layout-context";
import "./reorder-list.css";

// A list whose rows are put in order by a handle at their left edge: dragged by
// mouse or touch, or moved one place by the arrow keys on the focused handle.
// The dragged row lifts and follows the pointer, a line shows where it lands,
// and dropping it outside the list puts it back. The new order shows at once
// and is saved by `onReorder`; a refused save puts the old one back.

// The ids with `id` moved to the gap `gap`: 0 is before the first row, the
// number of rows after the last one.
export function movedTo(ids: readonly string[], id: string, gap: number): string[] {
  const from = ids.indexOf(id);
  const rest = ids.filter((each) => each !== id);
  rest.splice(gap > from ? gap - 1 : gap, 0, id);
  return rest;
}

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

export type ReorderRow = { id: string; name: string };

export function ReorderList<R extends ReorderRow>({ rows, label, className = "", onReorder, children, footer }: {
  rows: readonly R[];
  // The list's name.
  label: string;
  className?: string;
  // Saves the new order of ids; false when it was refused.
  onReorder: (ids: string[]) => Promise<boolean>;
  // A row's content, with its handle to put at the left edge.
  children: (row: R, handle: ReactNode) => ReactNode;
  // Rows after the ordered ones, which stay where they are.
  footer?: ReactNode;
}) {
  const editing = Boolean(usePageLayoutContext()?.editing);
  // The order just chosen, shown until its save is back.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<{ id: string; gap: number | null } | null>(null);
  const [moved, setMoved] = useState<{ name: string; position: number; count: number } | null>(null);
  const saving = useRef(false);
  const next = useRef<string[] | null>(null);
  const focus = useRef<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const shown = chosen
    ? [...chosen.flatMap((id) => rows.find((row) => row.id === id) ?? []), ...rows.filter((row) => !chosen.includes(row.id))]
    : rows;
  const ids = shown.map((row) => row.id);

  // One save at a time, in order: a move made meanwhile is saved after it.
  const save = async (order: string[]) => {
    setChosen(order);
    next.current = order;
    if (saving.current) return;
    saving.current = true;
    try {
      while (next.current) {
        const wanted = next.current;
        next.current = null;
        if (!await onReorder(wanted)) next.current = null;
      }
    } finally {
      saving.current = false;
      setChosen(null);
    }
  };
  const move = (id: string, gap: number) => {
    const order = movedTo(ids, id, gap);
    if (order.every((each, index) => each === ids[index])) return;
    setMoved({ name: shown.find((row) => row.id === id)!.name, position: order.indexOf(id) + 1, count: order.length });
    void save(order);
  };
  const onKeyDown = (id: string) => (event: KeyboardEvent) => {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!step || editing) return;
    event.preventDefault();
    const from = ids.indexOf(id);
    if (from + step < 0 || from + step >= ids.length) return;
    focus.current = id;
    move(id, step < 0 ? from - 1 : from + 2);
  };
  // A row moved with the keyboard keeps focus on its handle, also when a
  // refused save puts it back.
  useLayoutEffect(() => {
    if (!focus.current || (document.activeElement && document.activeElement !== document.body)) return;
    list.current?.querySelector<HTMLElement>(`[data-reorder-handle="${focus.current}"]`)?.focus();
  }, [chosen]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const collide: CollisionDetection = ({ pointerCoordinates, droppableRects }) => {
    const rects = ids.flatMap((id) => droppableRects.get(id) ?? []);
    const gap = pointerCoordinates && rects.length === ids.length ? gapAt(rects, pointerCoordinates) : null;
    return gap === null ? [] : [{ id: ids[Math.min(gap, ids.length - 1)], data: { gap } }];
  };
  const gapOf = (collisions: Collision[] | null) => (collisions?.[0]?.data as { gap: number } | undefined)?.gap ?? null;
  const follow = ({ active, collisions }: DragMoveEvent) => setDrag({ id: String(active.id), gap: gapOf(collisions) });
  const from = drag ? ids.indexOf(drag.id) : -1;
  // No line where the row already is.
  const landing = drag && drag.gap !== null && drag.gap !== from && drag.gap !== from + 1 ? drag.gap : null;
  return (
    <>
      <DndContext sensors={sensors} collisionDetection={collide} accessibility={{ announcements: quiet }}
        onDragStart={({ active }) => { focus.current = null; setDrag({ id: String(active.id), gap: null }); }}
        onDragMove={follow} onDragOver={follow}
        onDragCancel={() => setDrag(null)}
        onDragEnd={({ active, collisions }) => {
          setDrag(null);
          const gap = gapOf(collisions);
          if (gap !== null) move(String(active.id), gap);
        }}>
        <ul ref={list} className={`reorder-list ${className}`} aria-label={label}>
          {shown.map((row, index) => (
            <Row key={row.id} row={row} onKeyDown={onKeyDown(row.id)}
              landing={landing === index ? "before" : landing === shown.length && index === shown.length - 1 ? "after" : undefined}>
              {(handle) => children(row, handle)}
            </Row>
          ))}
          {footer}
        </ul>
      </DndContext>
      <p className="sr-only" aria-live="assertive">
        {moved && <T id="shared.reorder.moved" values={moved}>{"{name} is now {position} of {count}."}</T>}
      </p>
    </>
  );
}

function Row({ row, landing, onKeyDown, children }: {
  row: ReorderRow;
  landing?: "before" | "after";
  onKeyDown: (event: KeyboardEvent) => void;
  children: (handle: ReactNode) => ReactNode;
}) {
  const { listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } = useDraggable({ id: row.id });
  const { setNodeRef: setDropRef } = useDroppable({ id: row.id });
  const element = useRef<HTMLLIElement>(null);
  useEffect(() => {
    setNodeRef(element.current);
    setDropRef(element.current);
  }, [setNodeRef, setDropRef]);
  const label = useCopy("shared.reorder.handle", "Reorder {name}. Drag, or press the arrow keys.", { name: row.name });
  return (
    <li ref={element} className={`reorder-list__row${isDragging ? " is-lifted" : ""}`} data-landing={landing}
      style={transform ? { transform: `translate3d(0, ${transform.y}px, 0)` } : undefined}>
      {children(
        <button ref={setActivatorNodeRef} type="button" className="reorder-list__handle" data-reorder-handle={row.id} data-own-sound=""
          aria-label={label} title={label} {...listeners} onKeyDown={onKeyDown}>
          <GripVertical size={18} aria-hidden="true" />
        </button>,
      )}
    </li>
  );
}
