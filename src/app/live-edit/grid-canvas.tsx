import { elementName } from "./element-kinds";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Plus } from "lucide-react";
import { screenScale } from "../../components/shared/screen-scale";
import {
  blockShown,
  FREE_TOTAL,
  MIN_FREE,
  getLine,
  inStack,
  MAX_ROW,
  MIN_ROW,
  sameLine,
  type GridDoc as AnyGridDoc,
  downAt,
  sameSlot,
  lineFolded,
  slotKey,
  slotOf,
  type FreeRect,
  type GridDoc,
  type GridItem,
  type GridLine,
  type GridRow,
  type GridResult,
  type LineRef,
  type Names,
  type PageGridSpec,
  type Slot,
} from "../../../shared/page-grid";
import {
  addColumn,
  addRow,
  allSlots,
  columnEdge,
  dragLineDivider,
  duplicateRow,
  equalColumns,
  fitLineHeight,
  removeRow,
  lineName,
  dropBlock,
  mergeDown,
  mergeDownProblem,
  unmergeDown,
  nudgeFree,
  occupant,
  placeName,
  resizeLine,
  setColumnShare,
  setFreeRect,
  setLineHeight,
  trackPixels,
} from "../../../shared/page-grid-edit";
import { useEditor, useRegisterGrid, type GridHandle, type OrganizerTools, type PageTools, type Selection } from "./editor-context";
import { fillStyle, GridLayout } from "./grid-layout";
import { actingTarget } from "./edit-guard";
import { notePress, pointerPressing, pressTarget, selectByKeyboard, stepChildren } from "./selection-step";

// The Workspace Builder canvas (FLOW-458): one grid being edited, page or
// card, drawn exactly as view mode draws it (FLOW-461) with the editing guides
// on top. Over each row: its own columns' percentages with draggable dividers
// between them (only that row changes); at its left, "Row 2 · 480": its
// height in px, resized by dragging its lower edge (FLOW-528: 40–2000 px);
// each number is one click from an exact value. The row under the pointer, or
// holding the selection, is tinted and outlined, the others' guides fade, and
// a bar above it has its quick actions (FLOW-528). Empty cells are outlined
// with "+" to put something there. Elements move by dragging them (or their
// Move handle) by the drop rules (FLOW-591, dropBlock): onto an empty cell it
// goes in; onto a filled cell the occupant moves down into a new row below;
// onto the space between rows or under the last a new row holds it, its
// insertion line drawn while dragging. With the keyboard: Enter picks up, the
// arrow keys move, Enter drops, Esc cancels.
// Every edit applies at once; Undo takes it back (FLOW-455), and a refused
// edit says why. "Show grid lines" off hides the guides, not the selection.
// Edit chrome: its wording isn't wrapped in <T>.

export const pct = (share: number) => (share / 100).toFixed(2).replace(/\.?0+$/, "");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// "Row 1 (360 px)", for the breadcrumb.
export const lineCrumb = (ref: LineRef, line: GridLine) =>
  `${capital(inStack(ref) ? `${elementName("stack")} ${elementName("row").toLowerCase()} ${ref.sub! + 1}` : `${elementName("row")} ${ref.y + 1}`)} (${line.height} px)`;

// FLOW-528 Fit content: a row's content height, in layout px. The row is laid
// out for a moment with no set height and nothing stretched, measured, and
// put back, all before the browser paints.
export function contentHeight(row: HTMLElement | null): number {
  if (!row) return 0;
  row.classList.add("is-measuring");
  const height = row.getBoundingClientRect().height / screenScale(row);
  row.classList.remove("is-measuring");
  return Math.round(height);
}

// FLOW-592 Fit content for the whole grid: each row's and stack row's content
// height, measured the same way, and each merged-down cell's (FLOW-590)
// element's own height, laid out for a moment at its content's height.
export function measureGrid(gridKey: string) {
  const rows = new Map<string, number>();
  const spans = new Map<string, number>();
  const root = document.querySelector<HTMLElement>(`[role="group"][data-grid-key="${CSS.escape(gridKey)}"]`);
  for (const row of root?.querySelectorAll<HTMLElement>(":scope > .grid-row") ?? []) {
    const y = row.dataset.row!;
    const scale = screenScale(row);
    row.classList.add("is-measuring");
    rows.set(y, Math.round(row.getBoundingClientRect().height / scale));
    for (const sub of row.querySelectorAll<HTMLElement>(":scope > .grid-stack > .grid-subrow"))
      rows.set(`${y}.${sub.dataset.stack!.split(".")[1]}.${sub.dataset.sub}`, Math.round(sub.getBoundingClientRect().height / scale));
    row.classList.remove("is-measuring");
    for (const cell of row.querySelectorAll<HTMLElement>(":scope > *")) {
      if (cell.style.position !== "absolute") continue;
      const x = Number.parseInt(cell.style.gridColumn, 10) - 1;
      const height = cell.style.height;
      cell.style.height = "auto";
      spans.set(`${y}:${x}`, Math.round(cell.getBoundingClientRect().height / scale));
      cell.style.height = height;
    }
  }
  return {
    content: (ref: LineRef) => rows.get(ref.at !== undefined ? `${ref.y}.${ref.at}.${ref.sub}` : `${ref.y}`) ?? 0,
    spanning: (slot: Slot) => spans.get(`${slot.y}:${slot.x}`) ?? 0,
  };
}

// A grid's row on screen, by the grid's key.
export const rowElement = (gridKey: string, y: number) =>
  document.querySelector<HTMLElement>(`[role="group"][data-grid-key="${CSS.escape(gridKey)}"] > .grid-row[data-row="${y}"]`);

// FLOW-528: a row's quick actions, on the canvas's bar over the active row
// and in the Grid panel. Each is one edit, so one undo step.
// FLOW-590: with a cell of the row picked or selected, Merge down (or
// Unmerge) for it; disabled, with the reason, where it can't merge down.
export type RowAction = { label: string; run: () => GridResult<AnyGridDoc>; disabled?: string };
export function rowActions<D extends AnyGridDoc>(doc: D, y: number, names: Names, measure: () => number, cell?: Slot): RowAction[] {
  const row = doc.grid.rows[y];
  const mine = cell && cell.y === y && !inStack(cell) ? cell : undefined;
  const merge: RowAction[] = !mine
    ? []
    : downAt(doc.grid, mine)
      ? [{ label: "Unmerge down", run: () => unmergeDown(doc, mine, names) }]
      : [{ label: "Merge down", run: () => mergeDown(doc, mine, names), disabled: mergeDownProblem(doc, mine, names) }];
  return [
    ...merge,
    { label: "+ Row above", run: () => addRow(doc, {}, y, y) },
    { label: "+ Row below", run: () => addRow(doc, {}, y + 1, y) },
    { label: "+ Column", run: () => addColumn(doc, { y }, row?.cols.length ?? 0) },
    { label: "Equal columns", run: () => equalColumns(doc, { y }) },
    { label: "Fit content", run: () => fitLineHeight(doc, { y }, measure()) },
    { label: "Duplicate row", run: () => duplicateRow(doc, y) },
    { label: "Delete row", run: () => removeRow(doc, {}, y, names) },
  ];
}
export const cellCrumb = (slot: Slot) => (slot.w > 1 ? `Columns ${slot.x + 1}–${slot.x + slot.w}` : `Column ${slot.x + 1}`);
// The breadcrumb from a grid's owner down to a cell.
export function slotCrumbs(doc: GridDoc, slot: Slot): string[] {
  const row = doc.grid.rows[slot.y];
  if (!row) return [];
  const crumbs = [lineCrumb({ y: slot.y }, row)];
  if (inStack(slot)) {
    const line = getLine(doc.grid, slot);
    crumbs.push(elementName("stack"));
    if (line) crumbs.push(lineCrumb(slot, line));
  }
  crumbs.push(cellCrumb(slot));
  return crumbs;
}

// What an element's frame needs from the canvas.
export type ItemFrame = {
  slot: Slot;
  style: CSSProperties;
  selected: boolean;
  carried: boolean;
  target: boolean;
  frameProps: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>;
  // Move from the mini toolbar: drag from its handle, or pick up with the keyboard.
  startMove: (event: ReactPointerEvent<HTMLElement>) => void;
  pickUp: () => void;
  // FLOW-462: a free element's resize handles and alignment guides, drawn
  // inside its frame.
  freeChrome: ReactNode;
  // FLOW-467: one of several selected elements, and the one that draws the
  // group's mini toolbar (the last picked).
  grouped: boolean;
  groupLead: boolean;
};

// `between`: over the space between rows (or under the last), the new row's index (FLOW-591).
type Carry = { id: string; to: Slot | null; pointer: boolean; between?: number };
// `scale` is the live-edit zoom's screen px per layout px when the drag began
// (FLOW-490), so a drag at 75% moves a divider as far as the pointer went.
type ColumnDrag = { ref: LineRef; index: number; startX: number; pairPx: number; start: number[]; first: number; scale: number };
type EdgeDrag = { ref: LineRef; startY: number; start: number; height: number; scale: number };
type Exact = { ref: LineRef; index: number | "height" };
// FLOW-462: dragging a free element inside its cell, or one of its handles.
type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Guide = { axis: "x" | "y"; at: number };
type FreeDrag = {
  id: string;
  mode: "move" | Handle;
  startX: number;
  startY: number;
  cellW: number;
  cellH: number;
  start: FreeRect;
  rect: FreeRect;
  guides: Guide[];
};
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
// Alignment guides catch within 4px (FLOW-462).
const GUIDE_PX = 4;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
// A drag's rectangle: moved, or one edge or corner pulled, inside the cell and
// at least 5% each way; with `snap`, an edge or centre within 4px of another
// free element's or the cell's lines catches on it.
function dragRect(drag: FreeDrag, dx: number, dy: number, others: FreeRect[], snap: boolean): { rect: FreeRect; guides: Guide[] } {
  const { start } = drag;
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  const mode = drag.mode;
  if (mode === "move") {
    left = clamp(start.x + dx, 0, FREE_TOTAL - start.w);
    top = clamp(start.y + dy, 0, FREE_TOTAL - start.h);
    right = left + start.w;
    bottom = top + start.h;
  } else {
    if (mode.includes("w")) left = clamp(start.x + dx, 0, right - MIN_FREE);
    if (mode.includes("e")) right = clamp(right + dx, left + MIN_FREE, FREE_TOTAL);
    if (mode.includes("n")) top = clamp(start.y + dy, 0, bottom - MIN_FREE);
    if (mode.includes("s")) bottom = clamp(bottom + dy, top + MIN_FREE, FREE_TOTAL);
  }
  const guides: Guide[] = [];
  if (snap) {
    const lines = (axis: "x" | "y") => [
      0,
      FREE_TOTAL / 2,
      FREE_TOTAL,
      ...others.flatMap((r) => (axis === "x" ? [r.x, r.x + r.w / 2, r.x + r.w] : [r.y, r.y + r.h / 2, r.y + r.h])),
    ];
    const catchOn = (axis: "x" | "y", edges: number[], reach: number) => {
      let best: { diff: number; at: number } | null = null;
      for (const at of lines(axis))
        for (const edge of edges) {
          const diff = at - edge;
          if (Math.abs(diff) <= reach && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { diff, at };
        }
      return best;
    };
    const reachX = drag.cellW ? (GUIDE_PX * FREE_TOTAL) / drag.cellW : 0;
    const reachY = drag.cellH ? (GUIDE_PX * FREE_TOTAL) / drag.cellH : 0;
    if (mode === "move") {
      const x = catchOn("x", [left, (left + right) / 2, right], reachX);
      if (x && left + x.diff >= 0 && right + x.diff <= FREE_TOTAL) {
        left += x.diff;
        right += x.diff;
        guides.push({ axis: "x", at: x.at });
      }
      const y = catchOn("y", [top, (top + bottom) / 2, bottom], reachY);
      if (y && top + y.diff >= 0 && bottom + y.diff <= FREE_TOTAL) {
        top += y.diff;
        bottom += y.diff;
        guides.push({ axis: "y", at: y.at });
      }
    } else {
      const pull = (axis: "x" | "y", edge: number, reach: number, set: (value: number) => void) => {
        const hit = catchOn(axis, [edge], reach);
        if (hit) {
          set(hit.at);
          guides.push({ axis, at: hit.at });
        }
      };
      if (mode.includes("w")) pull("x", left, reachX, (v) => (left = Math.min(v, right - MIN_FREE)));
      if (mode.includes("e")) pull("x", right, reachX, (v) => (right = Math.max(v, left + MIN_FREE)));
      if (mode.includes("n")) pull("y", top, reachY, (v) => (top = Math.min(v, bottom - MIN_FREE)));
      if (mode.includes("s")) pull("y", bottom, reachY, (v) => (bottom = Math.max(v, top + MIN_FREE)));
    }
  }
  const round = (value: number) => Math.round(value);
  return { rect: { x: round(left), y: round(top), w: round(right - left), h: round(bottom - top), z: start.z }, guides };
}
const pctOf = (value: number) => `${(value / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

// No divider inside a merged area or a stack: the boundary between columns
// `index` and `index + 1` is covered there, and an element sits across it.
function inside(line: GridLine, ref: LineRef, index: number) {
  const across = (span: { x: number; w: number }) => span.x <= index && span.x + span.w > index + 1;
  return line.merges.some(across) || (!inStack(ref) && "stacks" in line && (line as GridRow).stacks.some(across));
}

// Clicks on these inside an element act on them, not on the element.
const INTERACTIVE = "input, textarea, select, button, a, [contenteditable='true'], [role='button'], [role='separator'], [role='menuitem'], label";
// A native event already handled by an inner grid (a card grid inside a page block).
const handled = new WeakSet<Event>();

export function GridCanvas<I extends GridItem>({
  fillDefault = true,
  gridKey,
  label,
  main,
  doc,
  commit,
  names,
  colGap,
  rowGap,
  className,
  rootRef,
  rootProps,
  crumbs,
  parentSelection = null,
  placing,
  onPick,
  renderAdd,
  selectionFor,
  renderItem,
  onMessage,
  page,
  organizer,
  multiSelect = false,
  folded,
}: {
  // FLOW-534: what an element without its own Fill setting does; FLOW-850:
  // per element on a record page (a card in a column doesn't fill).
  fillDefault?: boolean | ((item: I, slot: Slot, grid: PageGridSpec) => boolean);
  // FLOW-583: elements folded to their header here; a line of only those shrinks to them.
  folded?: ReadonlySet<string>;
  gridKey: string;
  label: string;
  main: boolean;
  doc: GridDoc<I>;
  commit: (doc: GridDoc<I>) => void;
  names: Names;
  colGap: number;
  rowGap: number;
  className: string;
  rootRef?: Ref<HTMLDivElement>;
  rootProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>;
  // The grid's owner in the breadcrumb (empty for a page).
  crumbs: string[];
  parentSelection?: Selection | null;
  // Placing something (Add, Restore): empty cells are picked to put it there.
  placing?: boolean;
  onPick?: (slot: Slot) => void;
  // What "+" in an empty cell offers.
  renderAdd?: (slot: Slot, close: () => void) => ReactNode;
  selectionFor: (item: I, slot: Slot, crumbs: string[]) => Selection;
  renderItem: (item: I, frame: ItemFrame) => ReactNode;
  onMessage?: (text: string, refused: boolean) => void;
  // A page's own grid: its tools for the rail's panels (FLOW-465, FLOW-466).
  page?: PageTools;
  // FLOW-529: an organizer's grid, where the Add panel's content can go.
  organizer?: OrganizerTools;
  // FLOW-467: Shift-click adds or removes an element, Ctrl/Cmd+A selects all.
  multiSelect?: boolean;
}) {
  const editor = useEditor();
  const prefs = editor?.prefs;
  const gridLines = prefs?.gridLines ?? true;
  const own = useRef<HTMLDivElement | null>(null);
  const [carry, setCarry] = useState<Carry | null>(null);
  const [columnDrag, setColumnDrag] = useState<ColumnDrag | null>(null);
  const [edgeDrag, setEdgeDrag] = useState<EdgeDrag | null>(null);
  const [exact, setExact] = useState<Exact | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [freeDrag, setFreeDrag] = useState<FreeDrag | null>(null);
  // Where the pointer last was while carrying, for a free drop (FLOW-462).
  const lastPointer = useRef<{ x: number; y: number; alt: boolean } | null>(null);
  // Snap to grid (FLOW-458), the other way while Alt is held.
  const snapOn = (alt: boolean) => (prefs?.snap ?? true) !== alt;
  const say = useCallback(
    (text: string, refused = false) => {
      editor?.announce(text, refused);
      onMessage?.(text, refused);
    },
    [editor, onMessage],
  );
  const run = useCallback(
    (result: GridResult<GridDoc<I>>) => {
      if (!result.ok) {
        say(result.reason, true);
        return false;
      }
      commit(result.doc);
      say(result.outcome.message);
      return true;
    },
    [commit, say],
  );

  // The Grid panel edits this grid when it is selected, or it is the page's own.
  const handle = useMemo<GridHandle>(
    () => ({
      key: gridKey,
      label,
      main,
      doc: doc as GridDoc,
      names,
      run: run as GridHandle["run"],
      commit: commit as GridHandle["commit"],
      page,
      organizer,
      selectAll: multiSelect
        ? () => editor?.selectGroup(doc.blocks.filter(blockShown).map((item) => selectionFor(item, slotOf(item), [...crumbs, ...slotCrumbs(doc, slotOf(item))])))
        : undefined,
      select: (id, additive) => {
        const item = doc.blocks.find((each) => each.id === id && blockShown(each));
        if (!item) return;
        const selection = selectionFor(item, slotOf(item), [...crumbs, ...slotCrumbs(doc, slotOf(item))]);
        if (additive && multiSelect) editor?.toggleSelect(selection);
        else editor?.select(selection);
      },
      itemKey: (id) => {
        const item = doc.blocks.find((each) => each.id === id);
        return item ? selectionFor(item, slotOf(item), []).key : id;
      },
    }),
    // selectionFor and crumbs are rebuilt each render; doc stands for them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gridKey, label, main, doc, names, run, commit, page, organizer, multiSelect, editor?.selectGroup],
  );
  useRegisterGrid(editor ? handle : null);

  // While a divider or an edge is dragged, the grid draws the draft.
  let view: GridDoc<I> = doc;
  if (columnDrag) view = dragLineDivider(view, columnDrag.ref, columnDrag.index, columnDrag.first);
  if (edgeDrag) view = resizeLine(view, edgeDrag.ref, edgeDrag.height);
  if (freeDrag) view = setFreeRect(view, freeDrag.id, freeDrag.rect);
  const slots = useMemo(() => allSlots(view.grid), [view.grid]);
  const slotByKey = useMemo(() => new Map(slots.map((slot) => [slotKey(slot), slot])), [slots]);

  // ---- Moving ------------------------------------------------------------------
  const target = carry?.to ?? null;
  const dropAt = (c: Carry) => (c.to ? c.to : c.between !== undefined ? { between: c.between } : null);
  // A cell's box on screen: its free area, its empty cell or its element.
  const cellBox = (slot: Slot) => {
    const key = `[data-grid-key="${CSS.escape(gridKey)}"][data-slot-key="${slotKey(slot)}"]`;
    return (document.querySelector<HTMLElement>(`${key}[data-free-area]`) ?? document.querySelector<HTMLElement>(key))?.getBoundingClientRect() ?? null;
  };
  // Snap to grid off (FLOW-462): a drop places the element freely where the
  // pointer is, keeping its size if it was free already (else half the cell).
  const freeDrop = (id: string, slot: Slot) => {
    const pointer = lastPointer.current;
    if (!carry?.pointer || !pointer || snapOn(pointer.alt)) return undefined;
    const item = doc.blocks.find((b) => b.id === id);
    const box = cellBox(slot);
    const w = item?.free?.w ?? FREE_TOTAL / 2;
    const h = item?.free?.h ?? FREE_TOTAL / 2;
    if (!box || !box.width || !box.height) return { x: 0, y: 0, w, h };
    const cx = ((pointer.x - box.left) / box.width) * FREE_TOTAL;
    const cy = ((pointer.y - box.top) / box.height) * FREE_TOTAL;
    return { x: clamp(Math.round(cx - w / 2), 0, FREE_TOTAL - w), y: clamp(Math.round(cy - h / 2), 0, FREE_TOTAL - h), w, h };
  };
  const preview = carry && dropAt(carry) ? dropBlock(doc, carry.id, dropAt(carry)!, names, { free: target ? freeDrop(carry.id, target) : undefined }) : null;
  // FLOW-591: the space between rows (or under the last) under the pointer: the new row's index.
  const betweenUnder = (clientY: number): number | undefined => {
    const root = own.current;
    if (!root) return undefined;
    const rows = [...root.querySelectorAll<HTMLElement>(":scope > .grid-row")].map((row) => row.getBoundingClientRect());
    const box = root.getBoundingClientRect();
    if (!rows.length || clientY < box.top - 24 || clientY > box.bottom + 64) return undefined;
    if (rows.some((rect) => clientY >= rect.top && clientY <= rect.bottom)) return undefined;
    return rows.filter((rect) => rect.bottom < clientY).length;
  };
  const slotUnder = (clientX: number, clientY: number): Slot | null => {
    for (const element of document.elementsFromPoint(clientX, clientY)) {
      const cell = (element as HTMLElement).closest?.<HTMLElement>("[data-slot-key]");
      if (cell?.dataset.gridKey === gridKey) return slotByKey.get(cell.dataset.slotKey!) ?? null;
    }
    return null;
  };
  const begin = (id: string, pointer: boolean) => {
    const item = doc.blocks.find((b) => b.id === id);
    if (!item) return false;
    if (item.locked) {
      say(`${names(id)} is locked. Unlock it to move it.`, true);
      return false;
    }
    setCarry({ id, to: pointer ? null : slotOf(item), pointer });
    say(pointer
      ? `Moving ${names(id)}. Drop it on an empty cell, on a filled one (its occupant moves down a row), or between rows for a new row.`
      : `Picked up ${names(id)}. Arrow keys choose where it goes, Enter drops it, Esc cancels.`);
    return true;
  };
  const drop = () => {
    if (!carry) return;
    if (carry.to) {
      const item = doc.blocks.find((b) => b.id === carry.id);
      const free = freeDrop(carry.id, carry.to);
      if (item && (free || !sameSlot(slotOf(item), carry.to))) run(dropBlock(doc, carry.id, carry.to, names, { free }));
      else say("Dropped where it was. Nothing changed.");
    } else if (carry.between !== undefined) run(dropBlock(doc, carry.id, { between: carry.between }, names));
    setCarry(null);
  };
  // Pointer moves while carrying, and the drag-to-move threshold.
  const pending = useRef<{ id: string; x: number; y: number; area?: HTMLElement | null } | null>(null);
  // A free element's drag or resize, inside its cell (FLOW-462).
  const startFree = (id: string, mode: FreeDrag["mode"], x: number, y: number, area: HTMLElement | null | undefined) => {
    const item = doc.blocks.find((b) => b.id === id);
    if (!item?.free || item.locked) return;
    const box = area?.getBoundingClientRect();
    setFreeDrag({ id, mode, startX: x, startY: y, cellW: box?.width ?? 0, cellH: box?.height ?? 0, start: item.free, rect: item.free, guides: [] });
    say(
      mode === "move"
        ? `Moving ${names(id)} inside its cell: pink guides show where edges line up. Hold Alt to place it freely.`
        : `Resizing ${names(id)}: pink guides show where edges line up. Hold Alt to size it freely.`,
    );
  };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      lastPointer.current = { x: event.clientX, y: event.clientY, alt: event.altKey };
      if (freeDrag) {
        const dx = freeDrag.cellW ? ((event.clientX - freeDrag.startX) * FREE_TOTAL) / freeDrag.cellW : 0;
        const dy = freeDrag.cellH ? ((event.clientY - freeDrag.startY) * FREE_TOTAL) / freeDrag.cellH : 0;
        const item = doc.blocks.find((b) => b.id === freeDrag.id);
        const others = item
          ? doc.blocks.filter((b) => b !== item && b.free && blockShown(b) && sameSlot(slotOf(b), slotOf(item))).map((b) => b.free!)
          : [];
        const next = dragRect(freeDrag, dx, dy, others, snapOn(event.altKey));
        setFreeDrag({ ...freeDrag, ...next });
        return;
      }
      const start = pending.current;
      if (start && !carry && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) {
        pending.current = null;
        if (start.area) startFree(start.id, "move", start.x, start.y, start.area);
        else begin(start.id, true);
        return;
      }
      if (!carry?.pointer) return;
      const slot = slotUnder(event.clientX, event.clientY);
      if (slot) {
        if (!(carry.to && sameSlot(carry.to, slot))) setCarry({ ...carry, to: slot, between: undefined });
        return;
      }
      const between = betweenUnder(event.clientY);
      if (between !== undefined && (carry.to || carry.between !== between)) setCarry({ ...carry, to: null, between });
    };
    const up = () => {
      pending.current = null;
      if (freeDrag) {
        const { rect, start } = freeDrag;
        setFreeDrag(null);
        if (rect.x !== start.x || rect.y !== start.y || rect.w !== start.w || rect.h !== start.h) {
          commit(setFreeRect(doc, freeDrag.id, rect));
          say(
            freeDrag.mode === "move"
              ? `${capital(names(freeDrag.id))} is at ${pctOf(rect.x)} across, ${pctOf(rect.y)} down of its cell.`
              : `${capital(names(freeDrag.id))} is ${pctOf(rect.w)} wide and ${pctOf(rect.h)} tall in its cell.`,
          );
        }
        return;
      }
      if (carry?.pointer) drop();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  });
  // Esc cancels a move or a drag with no change, before Esc selects the parent.
  useEffect(() => {
    if (!carry && !columnDrag && !edgeDrag && !freeDrag) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setCarry(null);
      setColumnDrag(null);
      setEdgeDrag(null);
      setFreeDrag(null);
      say("Cancelled. Nothing changed.");
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [carry, columnDrag, edgeDrag, freeDrag, say]);
  useEffect(() => {
    if (!carry || !preview || (!carry.to && carry.between === undefined)) return;
    // Still over its own cell: "Picked up …" stays.
    const from = doc.blocks.find((block) => block.id === carry.id);
    if (from && carry.to && sameSlot(slotOf(from), carry.to)) return;
    say(preview.ok ? preview.outcome.message : preview.reason, !preview.ok);
    // preview follows carry.to and carry.between.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carry?.to && slotKey(carry.to), carry?.between]);

  // The cell next to `from` in an arrow key's direction, on screen.
  const neighbour = (from: Slot, key: string): Slot | null => {
    const root = own.current;
    if (!root) return null;
    const cells = [...root.querySelectorAll<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"][data-slot-key]`)];
    const here = cells.find((cell) => cell.dataset.slotKey === slotKey(from))?.getBoundingClientRect();
    if (!here) return null;
    const cx = here.left + here.width / 2;
    const cy = here.top + here.height / 2;
    let best: { slot: Slot; score: number } | null = null;
    for (const cell of cells) {
      if (cell.dataset.slotKey === slotKey(from)) continue;
      const r = cell.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const ahead =
        key === "ArrowRight" ? r.left >= here.right - 2 && r.top < here.bottom && r.bottom > here.top
        : key === "ArrowLeft" ? r.right <= here.left + 2 && r.top < here.bottom && r.bottom > here.top
        : key === "ArrowDown" ? r.top >= here.bottom - 2
        : key === "ArrowUp" ? r.bottom <= here.top + 2
        : false;
      if (!ahead) continue;
      const along = key === "ArrowLeft" || key === "ArrowRight" ? Math.abs(x - cx) : Math.abs(y - cy);
      const across = key === "ArrowLeft" || key === "ArrowRight" ? Math.abs(y - cy) : Math.abs(x - cx);
      const score = along + across * 2;
      const slot = slotByKey.get(cell.dataset.slotKey!);
      if (slot && (!best || score < best.score)) best = { slot, score };
    }
    return best?.slot ?? null;
  };

  // ---- Selection -----------------------------------------------------------------
  const selectedKey = editor?.selection?.key;
  // FLOW-528: the row holding the selection (or the picked cell) stays the
  // active row; the pointer makes another one active too (CSS :hover).
  const held = editor?.selection?.gridKey === gridKey ? editor.selection.slot : editor?.pick?.gridKey === gridKey ? editor.pick.slot : undefined;
  const activeRow = held?.y;
  // FLOW-467: several elements of this grid selected at once.
  const group = editor?.group.length && editor.group[0].gridKey === gridKey ? editor.group : [];
  // A Shift-press adds or removes; the focus that follows it mustn't reselect.
  const toggling = useRef(false);
  const pick = editor?.pick?.gridKey === gridKey ? editor.pick.slot : null;
  const selectItem = (item: I, slot: Slot) => editor?.select(selectionFor(item, slot, [...crumbs, ...slotCrumbs(doc, slot)]));
  const cellSelection = (slot: Slot): Selection => ({
    key: `cell:${gridKey}:${slotKey(slot)}`,
    kind: "cell",
    label: `Empty ${slot.w > 1 ? "merged area" : "cell"}`,
    crumbs: [...crumbs, ...slotCrumbs(doc, slot)],
    gridKey,
    slot,
    parent: parentSelection,
  });
  // Click a cell to pick it; Shift and click another in the same row to pick
  // the cells between (Merge in the Grid panel).
  const pickCell = (slot: Slot, extend: boolean) => {
    if (!editor) return;
    if (extend && pick && sameLine(pick, slot)) {
      const x = Math.min(pick.x, slot.x);
      const range = { ...slot, x, w: Math.max(pick.x + pick.w, slot.x + slot.w) - x };
      editor.setPick({ gridKey, slot: range });
      say(`Picked ${placeName(range)}. Merge it in the Grid panel.`);
      return true;
    }
    editor.setPick({ gridKey, slot });
    return false;
  };

  // The selection follows its element when it moves (fresh breadcrumb and cell).
  useEffect(() => {
    if (!editor?.selection || editor.group.length || editor.selection.gridKey !== gridKey || editor.selection.kind === "cell") return;
    const item = doc.blocks.find((b) => blockShown(b) && selectionFor(b, slotOf(b), []).key === editor.selection!.key);
    if (!item) return;
    const fresh = selectionFor(item, slotOf(item), [...crumbs, ...slotCrumbs(doc, slotOf(item))]);
    if (fresh.crumbs.join("|") !== editor.selection.crumbs.join("|")) editor.select(fresh);
    // Only when the grid changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  // A free element's handles (when selected) and, while it is dragged, the
  // pink alignment guides, placed in its frame by the cell's percentages.
  const freeChrome = (item: I, selected: boolean) => {
    const rect = freeDrag?.id === item.id ? freeDrag.rect : item.free!;
    const guides = freeDrag?.id === item.id ? freeDrag.guides : [];
    return (
      <>
        {selected && !item.locked && HANDLES.map((handle) => (
          <span
            key={handle}
            className={`layout-free-handle is-${handle}`}
            data-handle={handle}
            aria-hidden="true"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              handled.add(event.nativeEvent);
              startFree(item.id, handle, event.clientX, event.clientY, event.currentTarget.closest<HTMLElement>("[data-free-area]"));
            }}
          />
        ))}
        {guides.map((guide) => (
          <span
            key={`${guide.axis}-${guide.at}`}
            className={`layout-free-guide is-${guide.axis}`}
            aria-hidden="true"
            style={
              guide.axis === "x"
                ? { left: `${((guide.at - rect.x) / rect.w) * 100}%`, top: `${(-rect.y / rect.h) * 100}%`, height: `${(FREE_TOTAL / rect.h) * 100}%` }
                : { top: `${((guide.at - rect.y) / rect.h) * 100}%`, left: `${(-rect.x / rect.w) * 100}%`, width: `${(FREE_TOTAL / rect.w) * 100}%` }
            }
          />
        ))}
      </>
    );
  };

  const itemFrame = (item: I, slot: Slot, style: CSSProperties): ItemFrame => {
    const ownKey = selectionFor(item, slot, []).key;
    const grouped = group.some((each) => each.key === ownKey);
    // One of a group isn't "selected" alone: no handles, no single mini toolbar.
    const isSelected = selectedKey === ownKey && !group.length;
    const picked = Boolean(pick && sameLine(pick, slot) && slot.x >= pick.x && slot.x + slot.w <= pick.x + pick.w);
    return {
      slot,
      style: { ...style, ...fillStyle(item, view.grid, slot, false, typeof fillDefault === "function" ? fillDefault(item, slot, view.grid) : fillDefault) },
      selected: isSelected,
      carried: carry?.id === item.id,
      target: Boolean(target && sameSlot(target, slot) && carry?.id !== item.id),
      startMove: (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        begin(item.id, true);
      },
      pickUp: () => {
        begin(item.id, false);
        own.current?.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"][data-item-id="${CSS.escape(item.id)}"]`)?.focus();
      },
      freeChrome: item.free ? freeChrome(item, isSelected) : null,
      grouped,
      groupLead: grouped && selectedKey === ownKey,
      frameProps: {
        tabIndex: 0,
        "data-grid-key": gridKey,
        "data-slot-key": slotKey(slot),
        "data-item-id": item.id,
        "data-free": item.free ? "true" : undefined,
        "data-selected": isSelected ? "true" : undefined,
        "data-grouped": grouped ? "true" : undefined,
        "data-picked": picked ? "true" : undefined,
        "data-drop-target": target && sameSlot(target, slot) && carry?.id !== item.id ? (preview?.ok ? "ok" : "refused") : undefined,
        "aria-label": `${names(item.id)}, ${placeName(slot)}: Space picks it up to move`,
        onPointerDown: (event) => {
          // A press in a portal drawn from inside the element (its inspector
          // tabs, a dropdown's list) bubbles here through React, not the page.
          if (!event.currentTarget.contains(event.target as Node)) return;
          if (handled.has(event.nativeEvent)) return;
          notePress();
          // FLOW-578: from the outside in. An organizer around this one that
          // isn't selected takes the press (its own grid's handler, next);
          // an element inside this one takes it once this one is selected.
          const to = pressTarget(event.target as Element);
          if (to && to !== event.currentTarget && !event.currentTarget.contains(to)) return;
          handled.add(event.nativeEvent);
          if (to && to !== event.currentTarget) return;
          // FLOW-467: Shift adds the element to the selection, or takes it out.
          if (multiSelect && event.shiftKey && editor) {
            toggling.current = true;
            window.setTimeout(() => (toggling.current = false), 0);
            editor.toggleSelect(selectionFor(item, slot, [...crumbs, ...slotCrumbs(doc, slot)]));
            return;
          }
          if (event.shiftKey && pickCell(slot, true)) return;
          // A control inside the element (a heading's Style, a fold arrow, a
          // button) acts on its own and doesn't select the element: selecting
          // shows the mini toolbar under the pointer and docks the inspector,
          // which would move the page under the click.
          // FLOW-525: a control of the page itself is inert while editing, so
          // a press on it selects the element like any other press; only the
          // editor's own controls (and a canvas text being typed in) act.
          const control = (event.target as HTMLElement).closest(INTERACTIVE);
          if (control && !actingTarget(event.target) && !control.matches("[data-edit-input]:not([data-editing])")) return;
          if (!isSelected && !grouped) selectItem(item, slot);
          if (!grouped) editor?.setPick({ gridKey, slot });
          // A free element drags inside its cell (FLOW-462); Move takes it to another.
          if (event.button === 0 && !item.locked)
            pending.current = { id: item.id, x: event.clientX, y: event.clientY, area: item.free ? event.currentTarget.closest<HTMLElement>("[data-free-area]") : undefined };
        },
        // A link or picture inside a free element would start the browser's own
        // drag, which cancels the pointer and ends the free drag at once.
        onDragStart: item.free ? (event) => event.preventDefault() : undefined,
        onFocus: (event) => {
          // A press chose what to select (FLOW-578); only keyboard focus selects.
          if (toggling.current || pointerPressing()) return;
          if (event.target === event.currentTarget && !isSelected && !grouped) selectItem(item, slot);
        },
        onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
          if (event.target !== event.currentTarget) return;
          if (carry && carry.id === item.id && !carry.pointer) {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              drop();
              return;
            }
            const next = neighbour(carry.to ?? slot, event.key);
            if (next) {
              event.preventDefault();
              setCarry({ ...carry, to: next });
            }
            return;
          }
          // FLOW-578: Enter steps inside a selected organizer, to its first
          // element; Space picks it up to move (so does Enter, with nothing inside).
          if (event.key === "Enter" && isSelected) {
            const first = stepChildren(event.currentTarget)[0];
            if (first) {
              event.preventDefault();
              selectByKeyboard(first);
              return;
            }
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            begin(item.id, false);
            return;
          }
          // A free element: the arrow keys nudge it by 0.5% of its cell, 5% with Shift.
          const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
          if (item.free && nudge) {
            event.preventDefault();
            const step = event.shiftKey ? 500 : 50;
            run(nudgeFree(doc, item.id, nudge[0] * step, nudge[1] * step, names));
            return;
          }
          const next = neighbour(slot, event.key);
          if (next) {
            event.preventDefault();
            own.current?.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"][data-slot-key="${slotKey(next)}"]`)?.focus();
          }
        },
      },
    };
  };

  // ---- Dividers, edges and exact values ---------------------------------------------
  const lineNoun = (ref: LineRef) => lineName(ref);
  const onColumnDown = (event: ReactPointerEvent<HTMLElement>, ref: LineRef, index: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const line = getLine(doc.grid, ref)!;
    const width = event.currentTarget.parentElement?.parentElement?.clientWidth ?? 0;
    const px = trackPixels(width, line.cols, colGap);
    const scale = screenScale(event.currentTarget);
    setColumnDrag({ ref, index, startX: event.clientX, pairPx: px[index] + px[index + 1], start: line.cols, first: line.cols[index], scale });
  };
  const onColumnMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!columnDrag) return;
    const pair = columnDrag.start[columnDrag.index] + columnDrag.start[columnDrag.index + 1];
    const delta = columnDrag.pairPx ? ((event.clientX - columnDrag.startX) / columnDrag.scale * pair) / columnDrag.pairPx : 0;
    const first = Math.round((columnDrag.start[columnDrag.index] + delta) / 10) * 10;
    if (first !== columnDrag.first) {
      setColumnDrag({ ...columnDrag, first });
      const cols = dragLineDivider(doc, columnDrag.ref, columnDrag.index, first).grid;
      const line = getLine(cols, columnDrag.ref)!;
      say(`${capital(lineNoun(columnDrag.ref))}: column ${columnDrag.index + 1} ${pct(line.cols[columnDrag.index])}%, column ${columnDrag.index + 2} ${pct(line.cols[columnDrag.index + 1])}%.`);
    }
  };
  const onColumnUp = () => {
    if (!columnDrag) return;
    if (columnDrag.first !== columnDrag.start[columnDrag.index]) commit(dragLineDivider(doc, columnDrag.ref, columnDrag.index, columnDrag.first));
    setColumnDrag(null);
  };
  const onColumnKey = (event: KeyboardEvent<HTMLElement>, ref: LineRef, index: number) => {
    const step = event.shiftKey ? 500 : 100;
    const delta = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    if (!delta) return;
    event.preventDefault();
    const line = getLine(doc.grid, ref)!;
    const next = dragLineDivider(doc, ref, index, line.cols[index] + delta);
    commit(next);
    const cols = getLine(next.grid, ref)!.cols;
    say(`${capital(lineNoun(ref))}: column ${index + 1} ${pct(cols[index])}%, column ${index + 2} ${pct(cols[index + 1])}%.`);
  };
  const heightMessage = (ref: LineRef, height: number) => `${capital(lineNoun(ref))} is ${height} px tall; the other rows keep theirs.`;
  const onEdgeDown = (event: ReactPointerEvent<HTMLElement>, ref: LineRef) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const height = getLine(doc.grid, ref)!.height;
    setEdgeDrag({ ref, startY: event.clientY, start: height, height, scale: screenScale(event.currentTarget) });
  };
  const onEdgeMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!edgeDrag) return;
    // Rows are layout px (FLOW-528), so the drag counts layout px at any zoom (FLOW-490).
    const height = edgeDrag.start + (event.clientY - edgeDrag.startY) / edgeDrag.scale;
    const next = getLine(resizeLine(doc, edgeDrag.ref, height).grid, edgeDrag.ref)!.height;
    if (next !== edgeDrag.height) {
      setEdgeDrag({ ...edgeDrag, height: next });
      say(heightMessage(edgeDrag.ref, next));
    }
  };
  const onEdgeUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!edgeDrag) return;
    if (edgeDrag.height !== edgeDrag.start) commit(resizeLine(doc, edgeDrag.ref, edgeDrag.height));
    // FLOW-578: a click between rows (on the lower edge, not dragged) is a
    // click on empty space: it clears the selection.
    else if (Math.abs(event.clientY - edgeDrag.startY) < 3) {
      editor?.select(null);
      editor?.setPick(null);
    }
    setEdgeDrag(null);
  };
  const onEdgeKey = (event: KeyboardEvent<HTMLElement>, ref: LineRef) => {
    const step = event.shiftKey ? 50 : 10;
    const delta = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    if (!delta) return;
    event.preventDefault();
    const next = resizeLine(doc, ref, getLine(doc.grid, ref)!.height + delta);
    commit(next);
    say(heightMessage(ref, getLine(next.grid, ref)!.height));
  };
  const applyExact = (target: Exact, value: string) => {
    setExact(null);
    const number = Number(value.replace(/%|px/gi, "").trim());
    if (!value.trim() || !Number.isFinite(number)) return;
    const line = getLine(doc.grid, target.ref);
    if (!line) return;
    if (target.index === "height") {
      // A row's height is px (FLOW-528).
      if (Math.round(number) !== line.height) run(setLineHeight(doc, target.ref, number));
      return;
    }
    const basis = Math.round(number * 100);
    if (basis !== line.cols[target.index]) run(setColumnShare(doc, target.ref, target.index, basis));
  };
  const exactInput = (at: Exact, value: number, name: string) => (
    <input
      className="layout-exact-input"
      aria-label={name}
      defaultValue={at.index === "height" ? String(value) : pct(value)}
      inputMode="decimal"
      size={5}
      autoFocus
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          applyExact(at, event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.stopPropagation();
          setExact(null);
        }
      }}
      onBlur={(event) => applyExact(at, event.currentTarget.value)}
    />
  );
  const sameExact = (a: Exact | null, ref: LineRef, index: number | "height") => Boolean(a && sameLine(a.ref, ref) && a.index === index);

  // FLOW-591: where a dragged element would go as a new row, on the row below
  // that line (or under the last row).
  const insertRow = (ref: LineRef) => {
    if (!carry || carry.between === undefined || inStack(ref)) return null;
    const last = ref.y === view.grid.rows.length - 1 && carry.between === view.grid.rows.length;
    if (carry.between !== ref.y && !last) return null;
    return <div className={`layout-insert-row${last ? " is-below" : ""}`} data-insert-row={carry.between} aria-hidden="true" />;
  };
  const lineChrome = (ref: LineRef, line: GridLine) => (
    <>
      {insertRow(ref)}
      {lineGuides(ref, line)}
    </>
  );
  const lineGuides = (ref: LineRef, line: GridLine) => {
    if (!gridLines) return null;
    const noun = capital(lineNoun(ref));
    const total = line.cols.reduce((a, b) => a + b, 0) || 1;
    const draggingEdge = edgeDrag && sameLine(edgeDrag.ref, ref);
    // A stack's rows show their dividers and lower edge; their exact sizes are
    // in the Grid panel, so no label sits over the stack's cells.
    const sub = inStack(ref);
    const active = !sub && activeRow === ref.y;
    return (
      <div
        className={`layout-line-guides${sub ? " is-sub" : ""}${active ? " is-active" : ""}`}
        data-guides={sub ? `${ref.y}.${ref.at}.${ref.sub}` : `${ref.y}`}
        data-active-row={active ? "true" : undefined}
      >
        {!sub && (
          <div className="layout-row-actions" role="toolbar" aria-label={`Row ${ref.y + 1} actions`}>
            {rowActions(doc, ref.y, names, () => contentHeight(rowElement(gridKey, ref.y)), held).map((action) => (
              <button key={action.label} type="button" disabled={Boolean(action.disabled)} title={action.disabled} onClick={() => run(action.run() as GridResult<GridDoc<I>>)}>
                {action.label}
              </button>
            ))}
          </div>
        )}
        <div className="layout-col-labels">
          {!sub && line.cols.map((share, index) => (
            <span
              key={`label-${index}`}
              className="layout-col-label"
              style={{ left: columnEdge(line.cols, index, colGap), width: `calc((100% - ${colGap * (line.cols.length - 1)}px) * ${share / total})` }}
            >
              {sameExact(exact, ref, index) ? (
                exactInput({ ref, index }, share, `${noun}, column ${index + 1} width (%)`)
              ) : (
                <button type="button" aria-label={`${noun}, column ${index + 1}: ${pct(share)}%. Exact %…`} title="Exact %…" onClick={() => setExact({ ref, index })}>
                  {`${pct(share)}%`}
                </button>
              )}
            </span>
          ))}
          {line.cols.slice(0, -1).map((_, index) => inside(line, ref, index) ? null : (
            <div
              key={`divider-${index}`}
              className={`layout-divider is-col${columnDrag && sameLine(columnDrag.ref, ref) && columnDrag.index === index ? " is-dragging" : ""}`}
              style={{ left: `calc(${columnEdge(line.cols, index + 1, colGap)} - ${colGap / 2}px)` }}
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label={`Divider between column ${index + 1} and column ${index + 2} of ${lineNoun(ref)}`}
              aria-valuenow={Number(pct(line.cols[index]))}
              aria-valuemin={1}
              aria-valuemax={Number(pct(line.cols[index] + line.cols[index + 1] - 100))}
              aria-valuetext={`Column ${index + 1} ${pct(line.cols[index])}%, column ${index + 2} ${pct(line.cols[index + 1])}%`}
              onPointerDown={(event) => onColumnDown(event, ref, index)}
              onPointerMove={onColumnMove}
              onPointerUp={onColumnUp}
              onKeyDown={(event) => onColumnKey(event, ref, index)}
            />
          ))}
        </div>
        {!sub && <span className="layout-row-label">
          {sameExact(exact, ref, "height") ? (
            exactInput({ ref, index: "height" }, line.height, `${noun} height (px)`)
          ) : (
            <button type="button" aria-label={`${noun} height: ${line.height} px. Exact px…`} title="Exact px…" onClick={() => setExact({ ref, index: "height" })}>
              {`${noun} · ${line.height}`}
            </button>
          )}
        </span>}
        <div
          className={`layout-divider is-row${draggingEdge ? " is-dragging" : ""}`}
          style={{ bottom: -rowGap, height: rowGap }}
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={`Lower edge of ${lineNoun(ref)}`}
          aria-valuenow={line.height}
          aria-valuemin={MIN_ROW}
          aria-valuemax={MAX_ROW}
          aria-valuetext={`${noun} ${line.height} px`}
          onPointerDown={(event) => onEdgeDown(event, ref)}
          onPointerMove={onEdgeMove}
          onPointerUp={onEdgeUp}
          onKeyDown={(event) => onEdgeKey(event, ref)}
        />
      </div>
    );
  };

  const renderEmpty = (slot: Slot, style: CSSProperties) => {
    const key = slotKey(slot);
    const isTarget = Boolean(target && sameSlot(target, slot));
    const picked = Boolean(pick && sameLine(pick, slot) && slot.x >= pick.x && slot.x + slot.w <= pick.x + pick.w);
    const selected = selectedKey === `cell:${gridKey}:${key}`;
    const where = placeName(slot);
    return (
      <div
        key={`cell-${key}`}
        className={`layout-grid-cell${slot.w > 1 ? " is-merged" : ""}${placing ? " is-pickable" : ""}${gridLines ? "" : " is-plain"}`}
        style={style}
        data-grid-key={gridKey}
        data-slot-key={key}
        data-empty-cell={key}
        data-selected={selected ? "true" : undefined}
        data-picked={picked ? "true" : undefined}
        data-drop-target={isTarget ? (preview?.ok ? "ok" : "refused") : undefined}
        tabIndex={0}
        role="button"
        aria-label={`${placing ? "Place here: " : ""}Empty ${slot.w > 1 ? "merged area" : "cell"}, ${where}`}
        onPointerDown={(event) => {
          if (handled.has(event.nativeEvent)) return;
          handled.add(event.nativeEvent);
        }}
        onClick={(event) => {
          // Shift and click anywhere in the cell, its "+" included, picks it.
          if (event.target !== event.currentTarget && !event.shiftKey) return;
          if (placing) {
            onPick?.(slot);
            return;
          }
          if (pickCell(slot, event.shiftKey)) return;
          editor?.select(cellSelection(slot));
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (placing) onPick?.(slot);
            else {
              pickCell(slot, event.shiftKey);
              editor?.select(cellSelection(slot));
            }
            return;
          }
          const next = neighbour(slot, event.key);
          if (next) {
            event.preventDefault();
            own.current?.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"][data-slot-key="${slotKey(next)}"]`)?.focus();
          }
        }}
      >
        {!placing && renderAdd && (
          <span className="layout-add-here">
            <button type="button" aria-label={`Add to ${where}`} title="Add something here" aria-expanded={adding === key} onClick={(event) => {
              if (event.shiftKey) return;
              event.stopPropagation();
              setAdding(adding === key ? null : key);
            }}>
              <Plus size={14} aria-hidden="true" />
            </button>
            {adding === key && (
              <span className="layout-add-menu" role="menu" aria-label={`Add to ${where}`}>
                {renderAdd(slot, () => setAdding(null))}
              </span>
            )}
          </span>
        )}
      </div>
    );
  };

  const setRoot = (element: HTMLDivElement | null) => {
    own.current = element;
    if (typeof rootRef === "function") rootRef(element);
    else if (rootRef) (rootRef as { current: HTMLDivElement | null }).current = element;
  };
  const items = view.blocks.filter((item) => blockShown(item) && (item.free ? true : occupant(view, slotOf(item)) === item));
  return (
    <GridLayout
      grid={view.grid}
      items={items}
      collapsed={folded?.size ? (ref) => lineFolded(items, ref, folded) : undefined}
      gridKey={gridKey}
      colGap={colGap}
      rowGap={rowGap}
      className={`${className}${gridLines ? " is-guided" : " is-unguided"}${carry ? " is-moving" : ""}`}
      rootRef={setRoot}
      rootProps={{ role: "group", "aria-label": label, "data-grid-key": gridKey, ...rootProps }}
      renderItem={(item, place) => renderItem(item, itemFrame(item, place.slot, place.style))}
      renderEmpty={renderEmpty}
      lineChrome={lineChrome}
    />
  );
}

export { MiniToolbar } from "./mini-toolbar";
