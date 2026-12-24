import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useLiveEdit } from "../copy";
import type { CellRef, GridDoc, GridResult, LineRef, Names, Slot } from "../../../shared/page-grid";
import type { pageTextVariants } from "../../../shared/layout";

// The Workspace Builder's editor state, shared by the editor shell
// (top bar and the one editor panel) and the grids being
// edited on the page: what is selected, which grids are on screen (the Grid
// panel edits one of them), the Admin's panel and grid preferences
// (kept for the session only), and the editor's announcements. Small and
// always loaded; the shell itself loads only when an Admin edits.

// A button of the selection's mini toolbar.
export type MiniAction = {
  id: string;
  label: string;
  // Its accessible name, e.g. "Hide Client facts".
  name: string;
  icon?: ReactNode;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  // Pointer down starts a drag (Move).
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  // Why it can't be used now; the button shows disabled with this reason.
  disabled?: string;
  pressed?: boolean;
  danger?: boolean;
};
// What can be selected: page blocks and card boxes on a
// grid, a row of a grid (Esc from a block), an empty cell, and the elements
// inside a block: headings and static text, buttons (row items), filter bars
// and layout-aware tables.
// A column of a table, selected by its header.
export type SelectionKind = "block" | "box" | "row" | "cell" | "header" | "heading" | "text" | "button" | "filters" | "table" | "column";
// The kinds whose settings show in the inspector (a row and a cell have none).
export const inspectable = (kind: SelectionKind | undefined) => Boolean(kind && kind !== "row" && kind !== "cell");
export type Selection = {
  // Unique on the page: "block:<page>:<id>", "box:<card>:<id>", "cell:<grid>:<slot>",
  // "row:<grid>:<y>", "heading:<key>", "item:<row>:<id>", "filters:<key>", "table:<key>",
  // "column:<table>:<key>".
  key: string;
  kind: SelectionKind;
  label: string;
  // The breadcrumb, outermost first, without the page itself.
  crumbs: string[];
  // The grid it sits on, for the Grid panel; and its cell there.
  gridKey?: string;
  slot?: Slot;
  // Esc selects this.
  parent?: Selection | null;
  // Which of several elements drawn with one key was pressed (a table shown
  // twice on a page): only that one shows its chrome.
  instance?: string;
};
// A grid on screen that the Grid panel can edit.
export type GridHandle = {
  key: string;
  label: string;
  // An organizer's grid: the organizer's selection key and name, so selecting
  // the organizer shows its own grid in the Grid panel.
  ownerKey?: string;
  title?: string;
  // A page's own grid (not a card's, not nested in another grid's cell).
  main: boolean;
  doc: GridDoc;
  names: Names;
  // The most columns a row here can be given.
  maxColumns: number;
  // Applies a result at once (Undo takes it back) or says why not.
  run: (result: GridResult<GridDoc>) => boolean;
  commit: (doc: GridDoc) => void;
  // A page's grid: the height a row's content needs now, so a row set shorter
  // than it keeps that height and scrolls (setLineHeight's `content`).
  rowContent?: (ref: LineRef) => number | undefined;
  // A page's own grid: its tools for the Add, Structure and Deleted panels.
  page?: PageTools;
  // An organizer's own grid (a card's boxes): content goes into it.
  organizer?: OrganizerTools;
  // Selects every element on it (Ctrl/Cmd+A), or these; only on grids that
  // allow several.
  selectAll?: (ids?: string[]) => void;
  // The Grid tab's layout map selects an element (Shift-click adds
  // it to the selection where the grid allows several) and shows which are
  // selected by their selection keys.
  select?: (id: string, additive: boolean) => void;
  itemKey?: (id: string) => string;
  // Selects a cell, or the block of cells between two (the layout map).
  pickCells?: (from: Slot, to?: Slot) => void;
};
// ---- What the selected element offers ----------------------------------------------
// Kept by its inspector tabs (InspectorPortal), for the edit mode's Quick
// Actions: its name, the tab each look control sits in, and how it is deleted.
export type StyleControl = "background" | "border" | "spacing" | "align";
export type Removal = {
  // Its name in the confirmation.
  name: string;
  onDelete: () => void;
  // What stops working when it goes.
  warning?: string;
  // Why it can't be deleted now.
  disabled?: string;
};
export type Inspected = { name: string; controls: Partial<Record<StyleControl, string>>; removal?: Removal };

// ---- The page's own tools for the rail's panels --------
// What the Add panel puts on the page: a card (with a style preset), a table
// or field card, a text block, a heading, a Note or a Divider.
export type AddWhat =
  // The four organizers (Card, Note, Fields, Table).
  | { kind: "card" }
  | { kind: "note" }
  | { kind: "table" }
  | { kind: "fields" }
  | { kind: "text"; variant: (typeof pageTextVariants)[number] };
// An organizer's grid as the Add panel's destination.
export type OrganizerTools = {
  // "Fields of Client facts"
  label: string;
  // The organizer's own selection key (its page block), so selecting the
  // organizer itself also makes it the destination.
  ownerKey?: string;
  refusal: (what: AddWhat) => string | undefined;
  // Click a tile: then pick one of its empty cells, or New row at bottom.
  startAdd: (what: AddWhat) => void;
  add: (what: AddWhat, target: Slot | "bottom") => void;
  placing: boolean;
};
// Where: a cell, a new row
// between rows (`between` is the new row's index), or a new row at the bottom.
export type AddTarget = CellRef | { between: number } | "bottom";
// The drag data of an Add panel tile (an AddWhat as JSON).
export const ADD_MIME = "application/x-flowbase-add";
// One line of the Structure panel's tree.
export type TreeNode = {
  key: string;
  // "Row", "Cell", "Stack", "Card", "Table", "Heading", "Button"…
  kind: string;
  label: string;
  selected?: boolean;
  // A page block: its id, for moving and the eye and lock.
  blockId?: string;
  // An empty cell: where a dragged element goes.
  slot?: Slot;
  locked?: boolean;
  // Hide is only for the page's own cards.
  canHide?: boolean;
  // An element drawn inside a block (a heading, a button, a box): its DOM key.
  domKey?: string;
  children: TreeNode[];
};
// A hidden element (Show) or a deleted one (Restore, Delete forever).
export type HiddenEntry = { key: string; name: string; kind: string; show: () => void };
export type DeletedEntry = { key: string; name: string; kind: string; by: string; at: string; restore: () => void; forever?: () => void };
export type PageTools = {
  pageKey: string;
  // "This page", or a nested page grid's name ("Timeline").
  label: string;
  main: boolean;
  // Why Add can't put this on the page now (the limits), or undefined.
  refusal: (what: AddWhat) => string | undefined;
  add: (what: AddWhat, target: AddTarget) => void;
  // Click a tile: then pick a cell, or New row at bottom.
  startAdd: (what: AddWhat) => void;
  placing: boolean;
  tree: TreeNode[];
  selectBlock: (id: string) => void;
  // Shift-click in the tree: adds it to, or takes it from, the selection.
  toggleBlock: (id: string) => void;
  // Moves a block to another block's cell (a taken cell swaps) or an empty cell.
  moveTo: (id: string, to: { blockId: string } | { slot: Slot }) => void;
  // The previous or next element in reading order: Alt+Arrow in the tree.
  moveBy: (id: string, step: -1 | 1) => void;
  setHidden: (id: string) => void;
  setLocked: (id: string, locked: boolean) => void;
  hidden: HiddenEntry[];
  deleted: DeletedEntry[];
  canReset: boolean;
  reset: () => void;
};

// One editor panel, docked on the left, with four tabs in this
// order; the whole panel floats or docks (the sidebar is arranged
// in Company settings › Navigation, so there is no Menu panel).
export type PanelName = "inspector" | "add" | "grid" | "deleted";
export const panelTabs: { name: PanelName; label: string }[] = [
  { name: "inspector", label: "Inspector" },
  { name: "add", label: "Add" },
  { name: "grid", label: "Grid" },
  { name: "deleted", label: "Deleted" },
];
export type EditorPrefs = {
  // The panel's open tab.
  panel: PanelName;
  panelMode: "docked" | "floating";
  panelAt: { x: number; y: number };
  // Guides on the canvas.
  gridLines: boolean;
  // The panel's width in px (DOCK_MIN–DOCK_MAX), docked or floating.
  dockWidth: number;
  // The page's zoom, Fit width or a percentage (ZOOM_MIN–ZOOM_MAX).
  zoom: "fit" | number;
};
export const DOCK_MIN = 320;
export const DOCK_MAX = 480;
export const DOCK_DEFAULT = 360;
export const ZOOM_MIN = 50;
export const ZOOM_MAX = 150;
export const ZOOM_STEP = 10;
export const clampDock = (width: number) => Math.round(Math.min(DOCK_MAX, Math.max(DOCK_MIN, width)));
export const clampZoom = (zoom: number) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom)));
export const defaultPrefs: EditorPrefs = {
  panel: "inspector",
  panelMode: "docked",
  panelAt: { x: 24, y: 120 },
  gridLines: true,
  dockWidth: DOCK_DEFAULT,
  zoom: "fit",
};
// The cells selected on a grid: one, or with `to` the block between the two
// (areaCells), by dragging across them or Shift-clicking the far one.
export type CellPick = { gridKey: string; slot: Slot; to?: Slot };

// The grid the Grid panel shows: a selected organizer's own; else the grid the
// selection sits on, going out through what holds it; else the picked cells';
// else the page's own.
export function gridFor(grids: GridHandle[], selection: Selection | null, group: Selection[], pick: CellPick | null): GridHandle | undefined {
  const byKey = (key: string | undefined) => (key ? grids.find((grid) => grid.key === key) : undefined);
  for (let at = selection; at; at = at.parent ?? null) {
    const found = (group.length ? undefined : grids.find((grid) => grid.ownerKey === at!.key)) ?? byKey(at.gridKey);
    if (found) return found;
  }
  return byKey(pick?.gridKey) ?? grids.find((grid) => grid.main) ?? grids[0];
}

type Editor = {
  // The selected element; with several selected, the last one picked.
  selection: Selection | null;
  // Selecting one element clears a multi-selection.
  select: (selection: Selection | null) => void;
  // Every selected element when two or more are, else empty. They
  // are on one grid, in the order picked.
  group: Selection[];
  // Shift-click: adds or removes an element. One on another grid, or of
  // another kind, starts a new selection.
  toggleSelect: (selection: Selection) => void;
  // Ctrl/Cmd+A: these elements, all selected.
  selectGroup: (selections: Selection[]) => void;
  pick: CellPick | null;
  setPick: (pick: CellPick | null) => void;
  grids: GridHandle[];
  registerGrid: (handle: GridHandle) => () => void;
  // A registered grid's contents changed: the Grid panel redraws.
  gridChanged: () => void;
  // The grid the Grid panel edits (gridFor).
  activeGrid: GridHandle | undefined;
  prefs: EditorPrefs;
  setPrefs: (change: Partial<EditorPrefs>) => void;
  message: { text: string; refused: boolean };
  announce: (text: string, refused?: boolean) => void;
  // Where the selected element's editor draws its inspector tabs (a portal
  // target the shell's inspector frame provides), and the tab shown.
  inspectorHost: HTMLElement | null;
  setInspectorHost: (element: HTMLElement | null) => void;
  inspectorTab: string;
  setInspectorTab: (tab: string) => void;
  // Shows the panel's Inspector tab on one of the element's tabs: a mini
  // toolbar's Edit or Style.
  showInspector: (tab: string) => void;
  inspected: Inspected | null;
  setInspected: Dispatch<SetStateAction<Inspected | null>>;
  // Hide panels (Ctrl+\ or Cmd+\).
  panelsHidden: boolean;
  setPanelsHidden: (hidden: boolean) => void;
};

// The editor keeps nothing about its own layout between sessions.
// Earlier versions stored it per Admin under this prefix; it is removed once.
const OLD_PREFS = "flowbase.editor-prefs.";
export function forgetOldPrefs() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(OLD_PREFS)) localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was stored either.
  }
}

const EditorContext = createContext<Editor | null>(null);
export const useEditor = () => useContext(EditorContext);

export function EditorProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [group, setGroup] = useState<Selection[]>([]);
  const [pick, setPick] = useState<CellPick | null>(null);
  const [prefs, setPrefsState] = useState(defaultPrefs);
  const [message, setMessage] = useState({ text: "", refused: false });
  const [inspectorHost, setInspectorHost] = useState<HTMLElement | null>(null);
  const [inspectorTab, setInspectorTab] = useState("content");
  const [inspected, setInspected] = useState<Inspected | null>(null);
  const [panelsHidden, setPanelsHidden] = useState(false);
  const handles = useRef(new Map<string, GridHandle>());
  const [version, setVersion] = useState(0);
  useEffect(forgetOldPrefs, []);
  // Each edit session starts with nothing selected (a selection left from the
  // last one would show its mini toolbar over the page) and, in the
  // default view: dock, zoom and panels changed in a session end with it.
  const { editing } = useLiveEdit();
  useEffect(() => {
    if (editing) return;
    setSelection(null);
    setGroup([]);
    setPick(null);
    setPanelsHidden(false);
    setPrefsState(defaultPrefs);
    setInspectorTab("content");
  }, [editing]);
  // Selecting something on the page opens the Inspector tab; the
  // other tabs keep their state. A selection made from inside the panel (an
  // Add tile that goes in at once) keeps that tab in front.
  const inspecting = inspectable(selection?.kind);
  const selectedKey = selection?.key;
  // Where the last press or key began: in the panel, or on the page.
  const fromPanel = useRef(false);
  useEffect(() => {
    const note = (event: Event) => {
      fromPanel.current = event.target instanceof Element && Boolean(event.target.closest(".editor-panel"));
    };
    // Focus moving onto the page (Tab, a script) is the page's too.
    const onFocus = (event: Event) => {
      if (event.target instanceof Element && !event.target.closest(".editor-panel")) fromPanel.current = false;
    };
    document.addEventListener("pointerdown", note, true);
    document.addEventListener("keydown", note, true);
    document.addEventListener("focusin", onFocus, true);
    return () => {
      document.removeEventListener("pointerdown", note, true);
      document.removeEventListener("keydown", note, true);
      document.removeEventListener("focusin", onFocus, true);
    };
  }, []);
  useEffect(() => {
    if (!inspecting || fromPanel.current) return;
    setPrefsState((current) => (current.panel === "inspector" ? current : { ...current, panel: "inspector" }));
  }, [inspecting, selectedKey]);
  const setPrefs = useCallback(
    (change: Partial<EditorPrefs>) =>
      setPrefsState((current) => ({ ...current, ...change })),
    [],
  );
  const registerGrid = useCallback((handle: GridHandle) => {
    handles.current.set(handle.key, handle);
    setVersion((v) => v + 1);
    return () => {
      if (handles.current.get(handle.key) === handle) handles.current.delete(handle.key);
      setVersion((v) => v + 1);
    };
  }, []);
  const select = useCallback((next: Selection | null) => {
    setSelection(next);
    setGroup([]);
    if (next?.kind !== "cell") setPick(null);
  }, []);
  const selectGroup = useCallback((list: Selection[]) => {
    setPick(null);
    if (list.length < 2) {
      setGroup([]);
      setSelection(list[0] ?? null);
      return;
    }
    setGroup(list);
    setSelection(list[list.length - 1]);
  }, []);
  const groupRef = useRef<{ selection: Selection | null; group: Selection[] }>({ selection: null, group: [] });
  groupRef.current = { selection, group };
  const toggleSelect = useCallback((next: Selection) => {
    const { selection: current, group: members } = groupRef.current;
    const together = (a: Selection, b: Selection) => a.gridKey !== undefined && a.gridKey === b.gridKey && a.kind === b.kind;
    if (!current || !together(current, next)) {
      setSelection(next);
      setGroup([]);
      setPick(null);
      return;
    }
    const list = members.length ? members : [current];
    selectGroup(list.some((each) => each.key === next.key) ? list.filter((each) => each.key !== next.key) : [...list, next]);
  }, [selectGroup]);
  const announce = useCallback((text: string, refused = false) =>
    setMessage((current) => (current.text === text && current.refused === refused ? current : { text, refused })), []);
  const gridChanged = useCallback(() => setVersion((v) => v + 1), []);
  const showInspector = useCallback(
    (tab: string) => {
      setInspectorTab(tab);
      setPanelsHidden(false);
      setPrefsState((current) => (current.panel === "inspector" ? current : { ...current, panel: "inspector" }));
    },
    [],
  );
  const value = useMemo<Editor>(() => {
    const grids = [...handles.current.values()];
    const activeGrid = gridFor(grids, selection, group, pick);
    return {
      selection, select, group, toggleSelect, selectGroup, pick, setPick, grids, registerGrid, gridChanged, activeGrid, prefs, setPrefs, message, announce,
      inspectorHost, setInspectorHost, inspectorTab, setInspectorTab, showInspector, inspected, setInspected, panelsHidden, setPanelsHidden,
    };
    // version stands for the registered grids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, select, group, toggleSelect, selectGroup, pick, registerGrid, gridChanged, prefs, setPrefs, message, announce, version, inspectorHost, inspectorTab, showInspector, inspected, panelsHidden]);
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

// A grid editor's registration. The editor holds one stable entry per grid
// whose fields always read the editor's latest props, and the Grid panel is
// told to redraw only when the grid's contents change, so an editor that
// re-renders often (a new names function, a recomputed code default) never
// loops through the context.
export function useRegisterGrid(handle: GridHandle | null) {
  const editor = useEditor();
  const register = editor?.registerGrid;
  const bump = editor?.gridChanged;
  const latest = useRef(handle);
  latest.current = handle;
  const key = handle?.key;
  useEffect(() => {
    if (!key || !register) return;
    const read = () => latest.current!;
    const entry: GridHandle = {
      key,
      get label() { return read().label; },
      get ownerKey() { return read().ownerKey; },
      get title() { return read().title; },
      get main() { return read().main; },
      get doc() { return read().doc; },
      get names() { return read().names; },
      get maxColumns() { return read().maxColumns; },
      run: (result) => read().run(result),
      commit: (doc) => read().commit(doc),
      get page() { return read().page; },
      get organizer() { return read().organizer; },
      get selectAll() { return read().selectAll; },
      get select() { return read().select; },
      get itemKey() { return read().itemKey; },
      get pickCells() { return read().pickCells; },
    };
    return register(entry);
  }, [key, register]);
  // A page's panels list its hidden and deleted elements and its tree, so any
  // change to its document (or to placing) redraws them.
  const content = handle
    ? handle.page
      ? JSON.stringify(handle.doc) + String(handle.page.placing)
      : handle.organizer
      ? JSON.stringify(handle.doc.grid) + JSON.stringify(handle.doc.blocks.map((b) => [b.id, b.x, b.y, b.w, b.at, b.sub, b.hidden, b.deleted ? 1 : 0, b.removed])) + String(handle.organizer.placing)
      : JSON.stringify(handle.doc.grid) + JSON.stringify(handle.doc.blocks.map((b) => [b.id, b.x, b.y, b.w, b.at, b.sub, b.hidden, b.deleted ? 1 : 0, b.removed]))
    : "";
  // A layout effect, not a passive one: an update from a passive effect waits
  // for a later task, so for a moment after a click a panel control still
  // showed the old value (a controlled checkbox in Page defaults flipped back
  // until then, and a check right after the click read it unticked).
  useLayoutEffect(() => {
    if (content) bump?.();
  }, [content, bump]);
}

// The element a nested grid sits in (a card's field grid inside a page block):
// its breadcrumb and selection, so the nested grid's selections continue the
// breadcrumb and Esc selects the card.
export const EditorOwner = createContext<{ crumbs: string[]; selection: Selection | null }>({ crumbs: [], selection: null });
export const useEditorOwner = () => useContext(EditorOwner);
