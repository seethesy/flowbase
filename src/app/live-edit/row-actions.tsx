import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Plus, type LucideIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { downAt, inStack, MAX_GRID_COLUMNS, type GridDoc, type GridResult, type Names, type Slot } from "../../../shared/page-grid";
import {
  addColumn,
  addRow,
  duplicateRow,
  equalColumns,
  fitLineHeight,
  mergeDown,
  mergeDownProblem,
  removeColumn,
  removeRow,
  unmergeDown,
} from "../../../shared/page-grid-edit";
import { Button } from "../../components/ui/button";

// A row's quick actions, on the canvas's bar over the active row and in the
// Grid panel: Add Row (Above, Below), Add Column (Left, Right), Delete Column,
// Equal Columns, Fit Content, Duplicate Row and Delete Row. Each is one edit,
// so one undo step. With a cell of the row picked or selected, Merge Down (or
// Unmerge Down) comes first, and the columns are added beside and deleted at
// that cell. One that can't apply is off and says why.
// Edit chrome: its wording isn't wrapped in <T>.

export type RowStep = { label: string; icon?: LucideIcon; run: () => GridResult<GridDoc>; disabled?: string };
// One action, or (`menu`) a button that opens to several.
export type RowAction = RowStep | { label: string; menu: RowStep[]; disabled?: string };

// The columns of row y the picked cell covers: its own, or those its stack sits in.
function pickedColumns(doc: GridDoc, y: number, cell: Slot | undefined): { x: number; w: number } | undefined {
  const row = doc.grid.rows[y];
  if (!row || cell?.y !== y) return undefined;
  const span = inStack(cell) ? row.stacks.find((stack) => stack.x === cell.at) : cell;
  return span && span.x + span.w <= row.cols.length ? { x: span.x, w: span.w } : undefined;
}

// Why a row (or a stack row) with this many columns takes no more, or undefined.
export const rowFull = (columns: number, max: number) =>
  columns < max ? undefined : `This row is full: a row here holds ${max} columns at most.`;

// `max`: the most columns a row can be given on this grid.
export function rowActions(doc: GridDoc, y: number, names: Names, measure: () => number, cell?: Slot, max: number = MAX_GRID_COLUMNS): RowAction[] {
  const columns = doc.grid.rows[y]?.cols.length ?? 0;
  const at = pickedColumns(doc, y, cell);
  const mine = at && !inStack(cell!) ? cell : undefined;
  const merge: RowAction[] = !mine
    ? []
    : downAt(doc.grid, mine)
      ? [{ label: "Unmerge Down", run: () => unmergeDown(doc, mine, names) }]
      : [{ label: "Merge Down", run: () => mergeDown(doc, mine, names), disabled: mergeDownProblem(doc, mine, names) }];
  return [
    ...merge,
    {
      label: "Add Row",
      menu: [
        { label: "Above", icon: ArrowUp, run: () => addRow(doc, {}, y, y, max) },
        { label: "Below", icon: ArrowDown, run: () => addRow(doc, {}, y + 1, y, max) },
      ],
    },
    {
      label: "Add Column",
      disabled: rowFull(columns, max),
      menu: [
        { label: "Left", icon: ArrowLeft, run: () => addColumn(doc, { y }, at?.x ?? 0) },
        { label: "Right", icon: ArrowRight, run: () => addColumn(doc, { y }, at ? at.x + at.w : columns) },
      ],
    },
    {
      label: "Delete Column",
      run: () => removeColumn(doc, { y }, at?.x ?? 0, names),
      disabled: columns < 2 ? "A row keeps at least one column." : at ? undefined : "Pick a cell in this row first.",
    },
    { label: "Equal Columns", run: () => equalColumns(doc, { y }) },
    { label: "Fit Content", run: () => fitLineHeight(doc, { y }, measure()) },
    { label: "Duplicate Row", run: () => duplicateRow(doc, y), disabled: columns > max ? `This row has more than the ${max} columns a row here can hold.` : undefined },
    { label: "Delete Row", run: () => removeRow(doc, {}, y, names) },
  ];
}

// The actions as buttons: plain ones on the canvas's bar, or the panel's.
// An off button stays in the tab order, so its reason can be read there too.
export function RowActionButtons({ actions, onRun, panel = false }: { actions: RowAction[]; onRun: (result: GridResult<GridDoc>) => void; panel?: boolean }) {
  // One menu open at a time.
  const [open, setOpen] = useState<string | null>(null);
  return actions.map((action) => {
    if ("menu" in action)
      return <RowMenu key={action.label} action={action} panel={panel} open={open === action.label} onOpen={(on) => setOpen(on ? action.label : null)} onRun={onRun} />;
    return <ActionButton key={action.label} panel={panel} label={action.label} disabled={action.disabled} onClick={() => onRun(action.run())} />;
  });
}

function ActionButton({ panel, label, disabled, onClick }: { panel: boolean; label: string; disabled?: string; onClick: () => void }) {
  const props = { "aria-disabled": disabled ? true : undefined, title: disabled, onClick: () => !disabled && onClick() } as const;
  return panel ? <Button variant="ghost" {...props}>{label}</Button> : <button type="button" {...props}>{label}</button>;
}

// Add Row and Add Column: the pointer over it, or Enter, Space or the down
// arrow on it, opens its choices under it; Esc closes them.
function RowMenu({ action, panel, open, onOpen, onRun }: {
  action: Extract<RowAction, { menu: RowStep[] }>;
  panel: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onRun: (result: GridResult<GridDoc>) => void;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const shown = open && !action.disabled;
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
  const enter = () => {
    onOpen(true);
    window.requestAnimationFrame(() => items()[0]?.focus());
  };
  // Closed, focus goes back to the button that opened it.
  const close = () => {
    root.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
    onOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const all = items();
    const index = all.indexOf(event.target as HTMLElement);
    if (event.key === "Escape" && shown) {
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" && index < 0 && !action.disabled) {
      event.preventDefault();
      enter();
    } else if (index >= 0 && ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      all[(index + step + all.length) % all.length].focus();
    }
  };
  const trigger = {
    "aria-haspopup": "menu",
    "aria-expanded": shown,
    "aria-disabled": action.disabled ? true : undefined,
    title: action.disabled,
    // A press with the keyboard has no click count.
    onClick: (event: { detail: number }) => {
      if (action.disabled) return;
      if (event.detail === 0) enter();
      else onOpen(true);
    },
  } as const;
  const words = (
    <>
      <Plus size={13} aria-hidden="true" />
      {action.label}
      <ChevronRight size={13} aria-hidden="true" className="layout-row-menu-arrow" />
    </>
  );
  return (
    <span
      ref={root}
      className={`layout-row-menu${shown ? " is-open" : ""}`}
      onPointerEnter={() => onOpen(true)}
      onPointerLeave={() => onOpen(false)}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onOpen(false);
      }}
    >
      {panel ? <Button variant="ghost" {...trigger}>{words}</Button> : <button type="button" {...trigger}>{words}</button>}
      {shown && (
        <span className="layout-row-menu-items" role="menu" aria-label={action.label}>
          {action.menu.map((step) => {
            const Icon = step.icon;
            return (
              <button key={step.label} type="button" role="menuitem" onClick={() => {
                close();
                onRun(step.run());
              }}>
                {Icon && <Icon size={13} aria-hidden="true" />}
                {step.label}
              </button>
            );
          })}
        </span>
      )}
    </span>
  );
}
