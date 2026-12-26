/* eslint max-lines-per-function: ["error", 900] -- one grid's drag, resize, selection and drop handlers share the same pointer state. */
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
import { useLiveEdit } from "../copy";
import { screenScale } from "../../components/shared/screen-scale";
import {
  blockShown,
  clampRow,
  getLine,
  inStack,
  lineFixed,
  MAX_GRID_COLUMNS,
  MAX_ROW,
  MIN_ROW,
  sameLine,
  sameSlot,
  lineFolded,
  slotKey,
  slotOf,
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
  allSlots,
  areaCells,
  cellAt,
  cellsRun,
  columnEdge,
  dragLineDivider,
  lineName,
  dropBlock,
  mergeAreaProblem,
  occupant,
  placeName,
  resizedMessage,
  resizeLine,
  setColumnShare,
  setLineHeight,
  trackPixels,
} from "../../../shared/page-grid-edit";
import { useEditor, useRegisterGrid, type GridHandle, type OrganizerTools, type PageTools, type Selection } from "./editor-context";
import { fillStyle, GridLayout } from "./grid-layout";
import { RowActionButtons, rowActions } from "./row-actions";
import { actingTarget } from "./edit-guard";
import { notePress, pointerPressing, pressTarget, selectByKeyboard, stepChildren } from "./selection-step";

// The Workspace Builder canvas: one grid being edited, page or
// card, drawn exactly as view mode draws it with the editing guides
// on top. Over each row: its own columns' percentages with draggable dividers
// between them (only that row changes); at its left, "Row 2 · 480": its
// height in px, resized by dragging its lower edge (40–2000 px);
// each number is one click from an exact value. The row under the pointer, or
// holding the selection, is tinted and outlined, the others' guides fade, and
// a bar above it has its quick actions. Empty cells are outlined
// with "+" to put something there. Elements move by dragging them (or their
// Move handle) by the drop rules (dropBlock): onto an empty cell it
// goes in; onto a filled cell the occupant moves down into a new row below;
// onto the space between rows or under the last a new row holds it, its
// insertion line drawn while dragging. With the keyboard: Enter picks up, the
// arrow keys move, Enter drops, Esc cancels.
// Cells are selected by pressing one, by dragging from an empty part of one to
// another (every cell of the block between them) or by Shift-clicking the far
// one; a drag that starts on an element moves the element instead.
// Every edit applies at once; Undo takes it back, and a refused
// edit says why. "Show grid lines" off hides the guides, not the selection.
// Edit chrome: its wording isn't wrapped in <T>.

export const pct = (share: number) => (share / 100).toFixed(2).replace(/\.?0+$/, "");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// "4 cells selected.", for the editor's messages and the Grid panel.
export const cellCount = (count: number) => `${count} ${count === 1 ? "cell" : "cells"} selected.`;
// "Row 1 (360 px)", for the breadcrumb.
export const lineCrumb = (ref: LineRef, line: GridLine) =>
  `${capital(inStack(ref) ? `${elementName("stack")} ${elementName("row").toLowerCase()} ${ref.sub! + 1}` : `${elementName("row")} ${ref.y + 1}`)} (${line.height} px)`;

// Fit content: a row's content height, in layout px. The row is laid
// out for a moment with no set height and nothing stretched, measured, and
// put back, all before the browser paints.
export function contentHeight(row: HTMLElement | null): number {
  if (!row) return 0;
  row.classList.add("is-measuring");
  const height = row.getBoundingClientRect().height / screenScale(row);
  row.classList.remove("is-measuring");
  return Math.round(height);
}

// Fit content for the whole grid: each row's and stack row's content
// height, measured the same way, and each merged-down cell's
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

// The height a page row's content needs, measured as Fit content does;
// undefined for a stack's row, which always grows, and for a row drawn at its
// content's height whatever height it is set to (`data-shrunk`: folded
// cards, At a glance, the code's `fit` blocks), which has nothing to scroll.
export function rowContent(gridKey: string, ref: LineRef) {
  if (inStack(ref)) return undefined;
  const row = rowElement(gridKey, ref.y);
  return row?.dataset.shrunk ? undefined : contentHeight(row);
}

// A grid's row on screen, by the grid's key.
export const rowElement = (gridKey: string, y: number) =>
  document.querySelector<HTMLElement>(`[role="group"][data-grid-key="${CSS.escape(gridKey)}"] > .grid-row[data-row="${y}"]`);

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
  // One of several selected elements, and the one that draws the
  // group's mini toolbar (the last picked).
  grouped: boolean;
  groupLead: boolean;
};

// `between`: over the space between rows (or under the last), the new row's index.
type Carry = { id: string; to: Slot | null; pointer: boolean; between?: number };
// `scale` is the live-edit zoom's screen px per layout px when the drag began,
// so a drag at 75% moves a divider as far as the pointer went.
type ColumnDrag = { ref: LineRef; index: number; startX: number; pairPx: number; start: number[]; first: number; scale: number };
// `content`: the height the line's content needs, where a row set shorter
// than it keeps that height and scrolls (a page's rows).
type EdgeDrag = { ref: LineRef; startY: number; start: number; height: number; scale: number; content?: number };
type Exact = { ref: LineRef; index: number | "height" };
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
// A press on an empty part of a cell, which may become a drag across cells: the
// organizer around it still takes the press, but doesn't start to move.
const sweeps = new WeakSet<Event>();
// A drag across cells: from this cell, once `on`, to that one.
type Sweep = { from: Slot; x: number; y: number; on: boolean; to?: Slot };

export function GridCanvas<I extends GridItem>({
  fillDefault = true,
  levelStacks,
  gridKey,
  label,
  main,
  maxColumns = MAX_GRID_COLUMNS,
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
  fixedRows = false,
}: {
  // What an element without its own Fill setting does,
  // per element on a record page (a card in a column doesn't fill).
  fillDefault?: boolean | ((item: I, slot: Slot, grid: PageGridSpec) => boolean);
  // The columns of a row end level (GridLayout).
  levelStacks?: boolean;
  // Elements folded to their header here; a line of only those shrinks to them.
  folded?: ReadonlySet<string>;
  // A page's grid: a row set shorter than its content keeps that height and
  // its cards scroll inside it (a row's `fixed`).
  fixedRows?: boolean;
  gridKey: string;
  label: string;
  main: boolean;
  // The most columns a row can be given here (MAX_PAGE_COLUMNS on a page's own grid).
  maxColumns?: number;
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
  // A page's own grid: its tools for the rail's panels.
  page?: PageTools;
  // An organizer's grid, where the Add panel's content can go.
  organizer?: OrganizerTools;
  // Shift-click adds or removes an element, Ctrl/Cmd+A selects all.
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
  const say = useCallback(
    (text: string, refused = false) => {
      editor?.announce(text, refused);
      onMessage?.(text, refused);
    },
    [editor, onMessage],
  );
  const { asStep } = useLiveEdit();
  const run = useCallback(
    (result: GridResult<GridDoc<I>>) => {
      if (!result.ok) {
        say(result.reason, true);
        return false;
      }
      asStep(() => commit(result.doc));
      say(result.outcome.message);
      return true;
    },
    [asStep, commit, say],
  );

  // The Grid panel edits this grid when it is selected, or it is the page's own.
  const handle = useMemo<GridHandle>(
    () => ({
      key: gridKey,
      label,
      ownerKey: parentSelection?.key,
      title: parentSelection?.label,
      main,
      doc: doc as GridDoc,
      names,
      maxColumns,
      run: run as GridHandle["run"],
      commit: commit as GridHandle["commit"],
      rowContent: fixedRows ? (ref) => rowContent(gridKey, ref) : undefined,
      page,
      organizer,
      selectAll: multiSelect
        ? (ids) => editor?.selectGroup(doc.blocks.filter((item) => blockShown(item) && (!ids || ids.includes(item.id))).map((item) => selectionFor(item, slotOf(item), [...crumbs, ...slotCrumbs(doc, slotOf(item))])))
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
      // An organizer that is selected stays so, with its inspector.
      pickCells: (from, to) => {
        if (!parentSelection || editor?.selection?.key !== parentSelection.key) editor?.select(cellSelection(from));
        editor?.setPick({ gridKey, slot: from, to });
        if (to) sayCells(from, to);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectionFor and crumbs are rebuilt each render; doc stands for them.
    [gridKey, label, main, maxColumns, doc, names, run, commit, fixedRows, page, organizer, multiSelect, editor?.selectGroup, editor?.selection?.key, parentSelection?.key, parentSelection?.label],
  );
  useRegisterGrid(editor ? handle : null);

  // While a divider or an edge is dragged, the grid draws the draft.
  let view: GridDoc<I> = doc;
  if (columnDrag) view = dragLineDivider(view, columnDrag.ref, columnDrag.index, columnDrag.first);
  if (edgeDrag) view = resizeLine(view, edgeDrag.ref, edgeDrag.height, edgeDrag.content);
  const slots = useMemo(() => allSlots(view.grid), [view.grid]);
  const slotByKey = useMemo(() => new Map(slots.map((slot) => [slotKey(slot), slot])), [slots]);

  // ---- Moving ------------------------------------------------------------------
  const target = carry?.to ?? null;
  const dropAt = (c: Carry) => (c.to ? c.to : c.between !== undefined ? { between: c.between } : null);
  const preview = carry && dropAt(carry) ? dropBlock(doc, carry.id, dropAt(carry)!, names) : null;
  // The space between rows (or under the last) under the pointer: the new row's index.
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
  // The cell under the pointer: an element's or an empty one's, or where the
  // point falls in its row when nothing is drawn there (beside an element that
  // doesn't fill its cell).
  const cellUnder = (clientX: number, clientY: number): Slot | null => {
    const drawn = slotUnder(clientX, clientY);
    if (drawn) return drawn;
    const lines = [...(own.current?.querySelectorAll<HTMLElement>(":scope > .grid-row, :scope > .grid-row > .grid-stack > .grid-subrow") ?? [])];
    // A stack's row wins over the row it sits in.
    for (const element of lines.reverse()) {
      const box = element.getBoundingClientRect();
      if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) continue;
      const ref: LineRef = element.dataset.sub === undefined
        ? { y: Number(element.dataset.row) }
        : { y: Number(element.dataset.row), at: Number(element.dataset.stack!.split(".")[1]), sub: Number(element.dataset.sub) };
      const line = getLine(doc.grid, ref);
      if (!line) continue;
      let left = box.left;
      const scale = screenScale(element);
      const x = trackPixels(box.width / scale, line.cols, colGap).findIndex((width) => (left += (width + colGap) * scale) > clientX);
      return cellAt(doc.grid, { ...ref, x: x < 0 ? line.cols.length - 1 : x }) ?? null;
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
      if (item && !sameSlot(slotOf(item), carry.to)) run(dropBlock(doc, carry.id, carry.to, names));
      else say("Dropped where it was. Nothing changed.");
    } else if (carry.between !== undefined) run(dropBlock(doc, carry.id, { between: carry.between }, names));
    setCarry(null);
  };
  // Pointer moves while carrying, and the drag-to-move threshold.
  const pending = useRef<{ id: string; x: number; y: number } | null>(null);
  // A drag across cells, from a press on an empty part of one.
  const sweep = useRef<Sweep | null>(null);
  const [sweeping, setSweeping] = useState(false);
  // The click that ends a drag across cells doesn't pick the cell it ends on.
  const swept = useRef(false);
  const startSweep = (event: ReactPointerEvent<HTMLElement>, from: Slot | null) => {
    if (!editor || !from || placing || event.button !== 0 || event.shiftKey || event.pointerType === "touch") return;
    sweeps.add(event.nativeEvent);
    sweep.current = { from, x: event.clientX, y: event.clientY, on: false };
  };
  const sweepTo = (start: Sweep, clientX: number, clientY: number) => {
    if (!start.on) {
      if (Math.hypot(clientX - start.x, clientY - start.y) <= 6) return;
      start.on = true;
      setSweeping(true);
      window.getSelection()?.removeAllRanges();
      editor?.select(cellSelection(start.from));
    }
    const to = cellUnder(clientX, clientY);
    if (!to || (start.to && sameSlot(start.to, to))) return;
    start.to = to;
    editor?.setPick({ gridKey, slot: start.from, to });
    say(cellCount(areaCells(doc.grid, start.from, to).length));
  };
  const endSweep = () => {
    const start = sweep.current;
    sweep.current = null;
    if (!start?.on) return;
    setSweeping(false);
    swept.current = true;
    window.setTimeout(() => (swept.current = false), 0);
    if (start.to) sayCells(start.from, start.to);
  };
  const onMove = (event: PointerEvent) => {
    if (sweep.current) return sweepTo(sweep.current, event.clientX, event.clientY);
    const start = pending.current;
    if (start && !carry && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) {
      pending.current = null;
      begin(start.id, true);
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
  const onUp = () => {
    pending.current = null;
    endSweep();
    if (carry?.pointer) drop();
  };
  // Listened for once, whatever is drawn meanwhile: a listener put back while a
  // release is being handed out misses it, and the press would go on as a drag.
  const latest = useRef({ onMove, onUp });
  latest.current = { onMove, onUp };
  useEffect(() => {
    const move = (event: PointerEvent) => latest.current.onMove(event);
    const up = () => latest.current.onUp();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  // Esc cancels a move or a drag with no change, before Esc selects the parent.
  useEffect(() => {
    if (!carry && !columnDrag && !edgeDrag && !sweeping) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setCarry(null);
      setColumnDrag(null);
      setEdgeDrag(null);
      if (sweeping) {
        sweep.current = null;
        setSweeping(false);
        editor?.select(null);
        editor?.setPick(null);
      }
      say("Cancelled. Nothing changed.");
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [carry, columnDrag, edgeDrag, sweeping, editor, say]);
  useEffect(() => {
    if (!carry || !preview || (!carry.to && carry.between === undefined)) return;
    // Still over its own cell: "Picked up …" stays.
    const from = doc.blocks.find((block) => block.id === carry.id);
    if (from && carry.to && sameSlot(slotOf(from), carry.to)) return;
    say(preview.ok ? preview.outcome.message : preview.reason, !preview.ok);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- preview follows carry.to and carry.between.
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
  // The selected cells: one, or a block of them.
  const pick = editor?.pick?.gridKey === gridKey ? editor.pick : null;
  const picked = pick ? areaCells(doc.grid, pick.slot, pick.to) : [];
  const pickedKeys = new Set(picked.map(slotKey));
  // The first cell picked, as it is now (merged since, say).
  const anchor = pick ? cellAt(doc.grid, pick.slot) : undefined;
  // The row holding the selection (or the picked cells) stays the
  // active row; the pointer makes another one active too (CSS :hover).
  const held = anchor && picked.length > 1 ? cellsRun(picked, anchor) : editor?.selection?.gridKey === gridKey ? editor.selection.slot : anchor;
  const activeRow = held?.y;
  // Several elements of this grid selected at once.
  const group = editor?.group.length && editor.group[0].gridKey === gridKey ? editor.group : [];
  // A Shift-press adds or removes; the focus that follows it mustn't reselect.
  const toggling = useRef(false);
  const selectItem = (item: I, slot: Slot) => editor?.select(selectionFor(item, slot, [...crumbs, ...slotCrumbs(doc, slot)]));
  const cellSelection = (slot: Slot): Selection => ({
    key: `cell:${gridKey}:${slotKey(slot)}`,
    kind: "cell",
    label: `${occupant(doc, slot) ? "" : "Empty "}${slot.w > 1 ? "merged area" : "cell"}`.replace(/^./, (letter) => letter.toUpperCase()),
    crumbs: [...crumbs, ...slotCrumbs(doc, slot)],
    gridKey,
    slot,
    parent: parentSelection,
  });
  // How many cells the block between two is, and whether it can be one cell.
  const sayCells = (from: Slot, to: Slot) => {
    const cells = areaCells(doc.grid, from, to);
    const problem = cells.length > 1 ? mergeAreaProblem(doc, cells, names) : undefined;
    say(`${cellCount(cells.length)}${cells.length < 2 ? "" : ` ${problem ?? "Merge Cells in the Grid panel makes them one."}`}`);
  };
  // Click a cell to pick it; Shift and click another to pick every cell of the
  // block between them. The cells are then what is selected.
  const pickCell = (slot: Slot, extend: boolean) => {
    if (!editor) return;
    if (extend && anchor) {
      editor.select(cellSelection(anchor));
      editor.setPick({ gridKey, slot: anchor, to: slot });
      sayCells(anchor, slot);
      return true;
    }
    editor.setPick({ gridKey, slot });
    return false;
  };
  // Cells, not an element, are what is selected here.
  const cellsHeld = Boolean(anchor) && (!editor?.selection || editor.selection.kind === "cell");

  // The selection follows its element when it moves (fresh breadcrumb and cell).
  useEffect(() => {
    if (!editor?.selection || editor.group.length || editor.selection.gridKey !== gridKey || editor.selection.kind === "cell") return;
    const item = doc.blocks.find((b) => blockShown(b) && selectionFor(b, slotOf(b), []).key === editor.selection!.key);
    if (!item) return;
    const fresh = selectionFor(item, slotOf(item), [...crumbs, ...slotCrumbs(doc, slotOf(item))]);
    if (fresh.crumbs.join("|") !== editor.selection.crumbs.join("|")) editor.select(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Only when the grid changes.
  }, [doc]);

  const itemFrame = (item: I, slot: Slot, style: CSSProperties): ItemFrame => {
    const ownKey = selectionFor(item, slot, []).key;
    const grouped = group.some((each) => each.key === ownKey);
    // One of a group isn't "selected" alone: no handles, no single mini toolbar.
    const isSelected = selectedKey === ownKey && !group.length;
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
      grouped,
      groupLead: grouped && selectedKey === ownKey,
      frameProps: {
        tabIndex: 0,
        "data-grid-key": gridKey,
        "data-slot-key": slotKey(slot),
        "data-item-id": item.id,
        "data-selected": isSelected ? "true" : undefined,
        "data-grouped": grouped ? "true" : undefined,
        "data-picked": pickedKeys.has(slotKey(slot)) ? "true" : undefined,
        "data-drop-target": target && sameSlot(target, slot) && carry?.id !== item.id ? (preview?.ok ? "ok" : "refused") : undefined,
        "aria-label": `${names(item.id)}, ${placeName(slot)}: Space picks it up to move`,
        onPointerDown: (event) => {
          // A press in a portal drawn from inside the element (its inspector
          // tabs, a dropdown's list) bubbles here through React, not the page.
          if (!event.currentTarget.contains(event.target as Node)) return;
          if (handled.has(event.nativeEvent)) return;
          notePress();
          // From the outside in. An organizer around this one that
          // isn't selected takes the press (its own grid's handler, next);
          // an element inside this one takes it once this one is selected.
          const to = pressTarget(event.target as Element);
          if (to && to !== event.currentTarget && !event.currentTarget.contains(to)) return;
          handled.add(event.nativeEvent);
          if (to && to !== event.currentTarget) return;
          // Shift adds the element to the selection, or takes it out; with
          // cells selected it takes in the cells up to this one.
          if (multiSelect && event.shiftKey && editor && !cellsHeld) {
            toggling.current = true;
            window.setTimeout(() => (toggling.current = false), 0);
            editor.toggleSelect(selectionFor(item, slot, [...crumbs, ...slotCrumbs(doc, slot)]));
            return;
          }
          if (event.shiftKey && pickCell(slot, true)) {
            toggling.current = true;
            window.setTimeout(() => (toggling.current = false), 0);
            return;
          }
          // A control inside the element (a heading's Style, a fold arrow, a
          // button) acts on its own and doesn't select the element: selecting
          // shows the mini toolbar under the pointer and docks the inspector,
          // which would move the page under the click.
          // A control of the page itself is inert while editing, so
          // a press on it selects the element like any other press; only the
          // editor's own controls (and a canvas text being typed in) act.
          const control = (event.target as HTMLElement).closest(INTERACTIVE);
          if (control && !actingTarget(event.target) && !control.matches("[data-edit-input]:not([data-editing])")) return;
          if (!isSelected && !grouped) selectItem(item, slot);
          if (!grouped) editor?.setPick({ gridKey, slot });
          if (event.button === 0 && !item.locked && !sweeps.has(event.nativeEvent)) pending.current = { id: item.id, x: event.clientX, y: event.clientY };
        },
        onFocus: (event) => {
          // A press chose what to select; only keyboard focus selects.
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
          // Enter steps inside a selected organizer, to its first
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
  // What a row's content needs, where setting it shorter makes it scroll.
  const contentOf = (ref: LineRef) => (fixedRows ? rowContent(gridKey, ref) : undefined);
  // Where a row's lower edge is drawn: a row its content keeps taller than
  // its set height is resized from there, so the edge follows the pointer.
  const drawnHeight = (ref: LineRef, content: number | undefined) => {
    const height = getLine(doc.grid, ref)!.height;
    return content === undefined || lineFixed(doc.grid, ref) ? height : clampRow(Math.max(height, content));
  };
  const onEdgeDown = (event: ReactPointerEvent<HTMLElement>, ref: LineRef) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const content = contentOf(ref);
    const height = drawnHeight(ref, content);
    setEdgeDrag({ ref, startY: event.clientY, start: height, height, scale: screenScale(event.currentTarget), content });
  };
  const onEdgeMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!edgeDrag) return;
    // Rows are layout px, so the drag counts layout px at any zoom.
    const height = edgeDrag.start + (event.clientY - edgeDrag.startY) / edgeDrag.scale;
    const draft = resizeLine(doc, edgeDrag.ref, height, edgeDrag.content);
    const next = getLine(draft.grid, edgeDrag.ref)!.height;
    if (next !== edgeDrag.height) {
      setEdgeDrag({ ...edgeDrag, height: next });
      say(resizedMessage(draft, edgeDrag.ref));
    }
  };
  const onEdgeUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!edgeDrag) return;
    if (edgeDrag.height !== edgeDrag.start) commit(resizeLine(doc, edgeDrag.ref, edgeDrag.height, edgeDrag.content));
    // A click between rows (on the lower edge, not dragged) is a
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
    const content = contentOf(ref);
    const next = resizeLine(doc, ref, drawnHeight(ref, content) + delta, content);
    commit(next);
    say(resizedMessage(next, ref));
  };
  const applyExact = (target: Exact, value: string) => {
    setExact(null);
    const number = Number(value.replace(/%|px/gi, "").trim());
    if (!value.trim() || !Number.isFinite(number)) return;
    const line = getLine(doc.grid, target.ref);
    if (!line) return;
    if (target.index === "height") {
      // A row's height is px.
      if (Math.round(number) !== line.height) run(setLineHeight(doc, target.ref, number, contentOf(target.ref)));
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

  // Where a dragged element would go as a new row, on the row below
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
    // A row set shorter than its content says so beside its height.
    const scrolls = lineFixed(view.grid, ref) && !(folded?.size && lineFolded(items, ref, folded));
    const active = !sub && activeRow === ref.y;
    return (
      <div
        className={`layout-line-guides${sub ? " is-sub" : ""}${active ? " is-active" : ""}`}
        data-guides={sub ? `${ref.y}.${ref.at}.${ref.sub}` : `${ref.y}`}
        data-active-row={active ? "true" : undefined}
      >
        {!sub && (
          <div className="layout-row-actions" role="toolbar" aria-label={`Row ${ref.y + 1} Actions`}>
            <RowActionButtons
              actions={rowActions(doc as GridDoc, ref.y, names, () => contentHeight(rowElement(gridKey, ref.y)), held, maxColumns)}
              onRun={(result) => run(result as GridResult<GridDoc<I>>)}
            />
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
              aria-label={`Divider Between Column ${index + 1} and Column ${index + 2} of ${lineNoun(ref)}`}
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
            <button type="button" aria-label={`${noun} height: ${line.height} px${scrolls ? ", its content scrolls" : ""}. Exact px…`} title="Exact px…" onClick={() => setExact({ ref, index: "height" })}>
              {`${noun} · ${line.height}${scrolls ? " · scrolls" : ""}`}
            </button>
          )}
        </span>}
        <div
          className={`layout-divider is-row${draggingEdge ? " is-dragging" : ""}`}
          style={{ bottom: -rowGap, height: rowGap }}
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={`Lower Edge of ${lineNoun(ref)}`}
          aria-valuenow={line.height}
          aria-valuemin={MIN_ROW}
          aria-valuemax={MAX_ROW}
          aria-valuetext={`${noun} ${line.height} px${scrolls ? ", its content scrolls" : ""}`}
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
        data-picked={pickedKeys.has(key) ? "true" : undefined}
        data-drop-target={isTarget ? (preview?.ok ? "ok" : "refused") : undefined}
        tabIndex={0}
        role="button"
        aria-label={`${placing ? "Place Here: " : ""}Empty ${slot.w > 1 ? "merged area" : "cell"}, ${where}`}
        onPointerDown={(event) => {
          if (handled.has(event.nativeEvent)) return;
          handled.add(event.nativeEvent);
          if (event.target === event.currentTarget) startSweep(event, slot);
        }}
        onClick={(event) => {
          if (swept.current) return;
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
  // A press on an empty part of a cell, beside an element that doesn't fill it,
  // can become a drag across cells. Inside an organizer only once it is
  // selected (or something in it is): until then the press is the organizer's.
  const onBlankDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    rootProps?.onPointerDown?.(event);
    const target = event.target as Element;
    if (handled.has(event.nativeEvent) || target.closest("[role='group'][data-grid-key]") !== event.currentTarget) return;
    if (target !== event.currentTarget && !target.matches(".grid-row, .grid-stack, .grid-subrow, .grid-covered")) return;
    if (parentSelection && editor?.selection?.key !== parentSelection.key && editor?.selection?.gridKey !== gridKey) return;
    startSweep(event, cellUnder(event.clientX, event.clientY));
  };
  const items = view.blocks.filter((item) => blockShown(item) && occupant(view, slotOf(item)) === item);
  return (
    <GridLayout
      grid={view.grid}
      items={items}
      levelStacks={levelStacks}
      collapsed={folded?.size ? (ref) => lineFolded(items, ref, folded) : undefined}
      colGap={colGap}
      rowGap={rowGap}
      className={`${className}${gridLines ? " is-guided" : " is-unguided"}${carry ? " is-moving" : ""}${sweeping ? " is-sweeping" : ""}`}
      rootRef={setRoot}
      rootProps={{ role: "group", "aria-label": label, "data-grid-key": gridKey, ...rootProps, onPointerDown: onBlankDown }}
      renderItem={(item, place) => renderItem(item, itemFrame(item, place.slot, place.style))}
      renderEmpty={renderEmpty}
      lineChrome={lineChrome}
    />
  );
}

export { MiniToolbar } from "./mini-toolbar";
