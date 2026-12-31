import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import {
  AlignLeft, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Columns3, Grid3x3, Heading, LayoutList, List,
  PaintBucket, Palette, PanelTop, RectangleEllipsis, Rows3, SeparatorHorizontal, SquareDashed, SquarePlus, SquareSquare, StickyNote,
  Table, TableCellsMerge, TableCellsSplit, Trash2, Type, X, Zap, type LucideIcon,
} from "lucide-react";
import { BarButton } from "../../features/home/action-bar-button";
import { useBarShortcut } from "../../components/shared/bar-shortcut";
import { useRovingFocus } from "../../components/shared/roving-focus";
import { slotRows, type GridDoc, type GridResult, type Slot } from "../../../shared/page-grid";
import { addRow, areaCells, cellsRun, emptySlots, isMerged, mergeArea, occupants, removeRow, splitIntoStack, splitMerged } from "../../../shared/page-grid-edit";
import { useEditor, type AddWhat, type GridHandle, type Removal, type StyleControl } from "./editor-context";
import { addDestination, addPieces } from "./editor-panels";
import { DeleteLayoutDialog } from "./layout-deletion";
import { rowActions, type RowAction, type RowStep } from "./row-actions";
import { addName } from "./text-variants";
import "./edit-actions.css";

// The edit mode's Quick Actions: a round button at the bottom centre of the
// page, where the action bar sits outside it (its look is the action bar's).
// Open, it shows Grid, Add Content, Styling, Delete Selected and Close, as
// icons whose names show on hover, on keyboard focus and to screen readers.
// The first three open a second bar above. Everything works on what is
// selected and goes through the editor's own tools, so each change is one undo
// step; an action that can't apply is dimmed and its label says why. Edit
// chrome: its wording isn't wrapped in <T>. The quick actions shortcut opens and
// closes it (bar-shortcut.ts).

type Editor = NonNullable<ReturnType<typeof useEditor>>;
type Action = { label: string; icon: ReactNode; why?: string; onPress: () => void };
type MenuName = "grid" | "add" | "style";

const icon = { size: 18, "aria-hidden": true } as const;

// ---- Grid ----------------------------------------------------------------------------

// The cells the grid actions work on: the picked ones; else those of the
// selected elements; else the one that holds the selection. None when the
// grid's own organizer, or nothing, is selected.
export function heldCells(editor: Pick<Editor, "pick" | "group" | "selection">, grid: GridHandle): Slot[] {
  const { pick, group, selection } = editor;
  if (pick?.gridKey === grid.key) return areaCells(grid.doc.grid, pick.slot, pick.to);
  if (group.length) return group.flatMap((each) => (each.gridKey === grid.key && each.slot ? [each.slot] : []));
  for (let at = selection; at; at = at.parent ?? null) if (at.gridKey === grid.key && at.slot) return [at.slot];
  return [];
}

export type GridStep = { label: string; icon: ReactNode; result: GridResult<GridDoc> };
const refused = (reason: string): GridResult<GridDoc> => ({ ok: false, reason });
const NO_CELL = "Select a cell first.";

// A step of the row bar's (Add Column › Right, Delete Column), tried out.
function barStep(actions: RowAction[], label: string, item?: string): GridResult<GridDoc> {
  const action = actions.find((each) => each.label === label);
  const step: RowStep | undefined = action && "menu" in action ? action.menu.find((each) => each.label === item) : action;
  const why = action?.disabled ?? step?.disabled;
  return !step || why ? refused(why ?? NO_CELL) : step.run();
}

// What each grid action would do now, or why it can't. Rows go above the first
// and below the last of the cells, columns on either side of them. With no
// cell, a row goes at the top or the bottom of the grid, and a column on the
// first row with room for one.
export function gridSteps(grid: Pick<GridHandle, "doc" | "names" | "maxColumns">, cells: Slot[]): GridStep[] {
  const { doc, names, maxColumns } = grid;
  const rows = doc.grid.rows;
  const first = cells[0] as Slot | undefined;
  const run = first && cellsRun(cells, first);
  const roomy = Math.max(0, rows.findIndex((row) => row.cols.length < maxColumns));
  const bar = rowActions(doc, first?.y ?? roomy, names, () => 0, run, maxColumns);
  const top = first ? Math.min(...cells.map((cell) => cell.y)) : 0;
  const bottom = first ? Math.max(...cells.map((cell) => cell.y + slotRows(doc.grid, cell))) : rows.length;
  const split = !first
    ? refused(NO_CELL)
    : cells.length > 1
      ? refused("Select one cell to split.")
      : isMerged(doc.grid, first) ? splitMerged(doc, first, names) : splitIntoStack(doc, first, 2, names);
  return [
    { label: "Add Row Above", icon: <ArrowUpToLine {...icon} />, result: addRow(doc, {}, top, top, maxColumns) },
    { label: "Add Row Below", icon: <ArrowDownToLine {...icon} />, result: addRow(doc, {}, bottom, Math.max(0, bottom - 1), maxColumns) },
    { label: "Add Column Left", icon: <ArrowLeftToLine {...icon} />, result: barStep(bar, "Add Column", "Left") },
    { label: "Add Column Right", icon: <ArrowRightToLine {...icon} />, result: barStep(bar, "Add Column", "Right") },
    { label: "Delete Row", icon: <Crossed icon={Rows3} />, result: first ? removeRow(doc, {}, first.y, names) : refused(NO_CELL) },
    { label: "Delete Column", icon: <Crossed icon={Columns3} />, result: first ? barStep(bar, "Delete Column") : refused(NO_CELL) },
    { label: "Merge Cells", icon: <TableCellsMerge {...icon} />, result: mergeArea(doc, cells, names) },
    { label: "Split Cell", icon: <TableCellsSplit {...icon} />, result: split },
  ];
}
// Rows or columns with a small cross: one of them goes.
function Crossed({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="edit-actions__crossed" aria-hidden="true">
      <Icon size={18} />
      <X size={11} strokeWidth={3.5} />
    </span>
  );
}

function gridActions(editor: Editor): Action[] {
  const grid = editor.activeGrid;
  const steps = gridSteps(grid ?? { doc: { grid: { rows: [] }, blocks: [] }, names: String, maxColumns: 1 }, grid ? heldCells(editor, grid) : []);
  return steps.map(({ label, icon: drawn, result }) => ({
    label,
    icon: drawn,
    why: !grid ? "This page has no grid to change." : result.ok ? undefined : result.reason,
    onPress: () => grid?.run(result),
  }));
}

// ---- Add Content ---------------------------------------------------------------------

const pieceIcons: Record<string, LucideIcon> = {
  card: PanelTop, note: StickyNote, fields: LayoutList, table: Table,
  heading: Heading, text: Type, button: RectangleEllipsis, list: List, divider: SeparatorHorizontal,
};
const pieceIcon = (what: AddWhat) => pieceIcons[what.kind === "text" ? what.variant : what.kind] ?? SquarePlus;

// Where a piece goes: the selected cell (the first empty one of several); with
// none selected, the first empty cell of the grid the Add panel would add to,
// or a new row at its bottom when every cell is taken.
export function addPlace(editor: Pick<Editor, "pick" | "selection" | "grids">) {
  const { pick, selection, grids } = editor;
  const destination = addDestination(grids, pick ? { key: "", gridKey: pick.gridKey } : selection, "This Page");
  const grid = grids.find((each) => each.key === destination?.key);
  if (!destination || !grid) return { why: "This page has no grid to add to." };
  if (!pick) return { destination, target: emptySlots(grid.doc)[0] ?? ("bottom" as const) };
  const target = areaCells(grid.doc.grid, pick.slot, pick.to).find((cell) => !occupants(grid.doc, cell).length);
  return target ? { destination, target } : { why: "The selected cell is taken. Select an empty cell." };
}

function addActions(editor: Editor): Action[] {
  const place = addPlace(editor);
  return addPieces.map((what) => {
    const Icon = pieceIcon(what);
    return {
      label: addName(what),
      icon: <Icon {...icon} />,
      why: place.why ?? place.destination?.refusal(what),
      onPress: () => place.destination?.add(what, place.target),
    };
  });
}

// ---- Styling ---------------------------------------------------------------------------

const styleControls: { control: StyleControl; label: string; icon: LucideIcon }[] = [
  { control: "background", label: "Background", icon: PaintBucket },
  { control: "border", label: "Border", icon: SquareDashed },
  { control: "spacing", label: "Spacing", icon: SquareSquare },
  { control: "align", label: "Alignment", icon: AlignLeft },
];
const NO_ALIGN = "Only a table's column has its own alignment. Text is aligned in Page Defaults.";

// What is in the picked cells: their look is what the Styling actions change.
function pickedItems(editor: Editor): { grid: GridHandle; ids: string[] } | null {
  const grid = editor.pick && editor.grids.find((each) => each.key === editor.pick!.gridKey);
  if (!grid) return null;
  return { grid, ids: heldCells(editor, grid).flatMap((cell) => occupants(grid.doc, cell).map((item) => item.id)) };
}

function styleActions(editor: Editor, show: (control: StyleControl) => void): Action[] {
  const { inspected } = editor;
  const picked = pickedItems(editor);
  return styleControls.map(({ control, label, icon: Icon }) => ({
    label,
    icon: <Icon {...icon} />,
    why: picked && !inspected
      ? !picked.ids.length
        ? "An empty cell has no look of its own. Select a card or an organizer."
        : control === "align" ? NO_ALIGN : picked.ids.length > 1 && !picked.grid.selectAll ? "Select one of them: a card's contents are styled one at a time." : undefined
      : !inspected
        ? "Select a card, an organizer or something in one first."
        : inspected.controls[control]
          ? undefined
          : control === "align" ? NO_ALIGN : `${inspected.name} has no ${label.toLowerCase()} of its own.`,
    onPress: () => {
      if (!inspected && picked) {
        if (picked.ids.length > 1) picked.grid.selectAll?.(picked.ids);
        else picked.grid.select?.(picked.ids[0], false);
      }
      show(control);
    },
  }));
}

// Brings a control of the Inspector into view with focus in it, opening the
// part of the Style tab that holds it. The tab draws first, so it looks again
// for a few frames.
const REVEAL_FRAMES = 30;
function revealControl(control: StyleControl) {
  let frames = 0;
  const look = () => {
    const panel = document.querySelector(".layout-inspector-panel");
    const found = panel?.querySelector<HTMLElement>(`[data-control="${control}"]`);
    if (found) {
      found.scrollIntoView({ block: "nearest" });
      found.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
      // Outlined for a moment, so it's easy to find among the others.
      found.dataset.revealed = "";
      window.setTimeout(() => delete found.dataset.revealed, 1500);
      return;
    }
    panel?.querySelector<HTMLElement>(`[data-holds~="${control}"][aria-expanded="false"]`)?.click();
    frames += 1;
    if (frames < REVEAL_FRAMES) window.requestAnimationFrame(look);
  };
  look();
}
// Asked for, it waits for the selection's own inspector, whose tab it opens.
function useShowControl() {
  const editor = useEditor();
  const [wanted, setWanted] = useState<StyleControl | null>(null);
  const tab = wanted && editor?.inspected?.controls[wanted];
  const showInspector = editor?.showInspector;
  useEffect(() => {
    if (!wanted || !tab || !showInspector) return;
    showInspector(tab);
    revealControl(wanted);
    setWanted(null);
  }, [wanted, tab, showInspector]);
  return setWanted;
}

// ---- Delete Selected --------------------------------------------------------------------

function deleteProblem(editor: Editor): string | undefined {
  const { inspected, selection, pick } = editor;
  if (inspected?.removal) return inspected.removal.disabled;
  if (inspected) return `${inspected.name} can't be deleted.`;
  if (pick || selection) return "Cells and rows go with Delete Row and Delete Column in Grid. Select a card to delete it.";
  return "Select what to delete first.";
}

// ---- The button and its bars ------------------------------------------------------------

function Bar({ label, className = "", actions, children, onEscape, bar }: {
  label: string;
  className?: string;
  actions?: Action[];
  children?: ReactNode;
  onEscape: () => void;
  bar: RefObject<HTMLDivElement | null>;
}) {
  const roving = useRovingFocus(bar);
  return (
    <div ref={bar} className={`action-bar ${className}`} role="toolbar" aria-label={label} aria-orientation="horizontal" onFocus={roving.onFocus}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onEscape();
        } else roving.onKeyDown(event);
      }}>
      {actions?.map((action) => (
        <BarButton key={action.label} label={action.label} why={action.why} onPress={action.onPress}>{action.icon}</BarButton>
      ))}
      {children}
    </div>
  );
}

const menus: { name: MenuName; label: string; icon: LucideIcon }[] = [
  { name: "grid", label: "Grid", icon: Grid3x3 },
  { name: "add", label: "Add Content", icon: SquarePlus },
  { name: "style", label: "Styling", icon: Palette },
];

export function EditActions() {
  const editor = useEditor();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<MenuName | null>(null);
  const [removing, setRemoving] = useState<Removal | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const mainBar = useRef<HTMLDivElement>(null);
  const menuBar = useRef<HTMLDivElement>(null);
  const showControl = useShowControl();
  // Opened or closed with the keyboard, focus follows: into the bar that
  // opened, back to the button that opened it.
  const focusNext = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusNext.current) return;
    host.current?.querySelector<HTMLElement>(focusNext.current)?.focus();
    focusNext.current = null;
  });
  const { onFocus } = useBarShortcut(host, {
    open,
    holding: Boolean(removing),
    show: () => setOpen(true),
    hide: () => {
      setRemoving(null);
      setMenu(null);
      setOpen(false);
    },
  });
  if (!editor) return null;

  const close = (byKeyboard: boolean) => {
    if (byKeyboard) focusNext.current = "[data-bar-button]";
    setMenu(null);
    setOpen(false);
  };
  const actions = menu === "grid" ? gridActions(editor) : menu === "add" ? addActions(editor) : menu === "style" ? styleActions(editor, showControl) : [];
  const current = menus.find((each) => each.name === menu);
  return (
    <>
      <div ref={host} className={`edit-actions-host${open ? " is-open" : ""}${current ? " has-menu" : ""}`} data-edit-chrome="" onFocus={onFocus}>
        {!open ? (
          <div className="action-bar">
            <BarButton label="Quick Actions" shortcut="quick-actions" expanded={false} aria-haspopup={false} onPress={(byKeyboard) => {
              if (byKeyboard) focusNext.current = "[data-bar-button]";
              setOpen(true);
            }}>
              <Zap {...icon} />
            </BarButton>
          </div>
        ) : (
          <div className="edit-actions">
            {current && (
              <Bar key={current.name} bar={menuBar} label={current.label} className="edit-actions__menu" actions={actions} onEscape={() => {
                focusNext.current = `.edit-actions__main [data-menu="${current.name}"]`;
                setMenu(null);
              }} />
            )}
            <Bar bar={mainBar} label="Quick Actions" className="edit-actions__main" onEscape={() => close(true)}>
              {menus.map(({ name, label, icon: Icon }) => (
                <BarButton key={name} label={label} data-menu={name} expanded={menu === name} aria-haspopup={false} onPress={(byKeyboard) => {
                  if (byKeyboard && menu !== name) focusNext.current = ".edit-actions__menu [data-bar-button]";
                  setMenu(menu === name ? null : name);
                }}>
                  <Icon {...icon} />
                </BarButton>
              ))}
              <span className="action-bar__divider" aria-hidden="true" />
              <BarButton label="Delete Selected" className="edit-actions__delete" why={deleteProblem(editor)} onPress={() => setRemoving(editor.inspected?.removal ?? null)}>
                <Trash2 {...icon} />
              </BarButton>
              <span className="action-bar__divider" aria-hidden="true" />
              <BarButton label="Close" shortcut="quick-actions" onPress={close}>
                <X {...icon} />
              </BarButton>
            </Bar>
          </div>
        )}
      </div>
      {/* Outside the bars, so the dialog's keys aren't theirs. */}
      {removing && <DeleteLayoutDialog open name={removing.name} warning={removing.warning} onDelete={removing.onDelete} onClose={() => setRemoving(null)} />}
    </>
  );
}
