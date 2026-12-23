import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { boxGapOptions, type BoxGap } from "../../../shared/layout";
import {
  blockShown,
  coveredSpans,
  downAt,
  gridTemplate,
  inStack,
  MAX_GRID_COLUMNS,
  sameSlot,
  slotAt,
  slotKey,
  slotOf,
  type GridDoc,
  type GridLine,
  type GridResult,
  type LineRef,
  type Slot,
} from "../../../shared/page-grid";
import {
  addColumn,
  addRow,
  areaCells,
  cellAt,
  cellsRun,
  dropBlock,
  isMerged,
  mergeArea,
  mergeAreaProblem,
  mergeDown,
  mergeDownProblem,
  occupants,
  removeColumn,
  removeRow,
  setColumnShare,
  setLineHeight,
  splitIntoStack,
  splitMerged,
  unmergeDown,
  unstack,
  type DropTarget,
} from "../../../shared/page-grid-edit";
import { useEditor, type GridHandle } from "./editor-context";
import { cellCount, cellCrumb, contentHeight, pct, rowElement } from "./grid-canvas";
import { Choice } from "./inspector-controls";
import { RowActionButtons, rowActions, rowFull } from "./row-actions";

// The Grid tab, for the page's grid in the editor panel and for an
// organizer's inner grid in its inspector. One actions section on top (add a
// row, merge and split cells, merge down, stack, the active row's
// height and column widths and its quick actions, and an organizer's gap) and
// a layout map below: the grid drawn small, row by row, each cell showing its
// element's title. In the map a click selects an element on the page (and a
// selection on the page shows in the map), Shift-click adds one, and dragging
// one onto a cell, or between rows, moves it by the page's drop rules,
// one undo step each. A drag from an empty cell to another selects the cells
// of the block between them, as Shift-clicking the far one does, and Merge
// Cells makes them one. The active row is the selection's (or the
// picked cell's), else the row last clicked in the map. Edit chrome: its
// wording isn't wrapped in <T>.

// Map px per layout px of row height, and the map's smallest row.
const MAP_SCALE = 0.14;
const MAP_ROW_MIN = 26;
const MAP_GAP = 8;
const mapRowPx = (line: GridLine) => Math.max(MAP_ROW_MIN, Math.round(line.height * MAP_SCALE));
const gapNames: Record<BoxGap, string> = { compact: "Compact", fit: "Fit", spacious: "Spacious" };

// `heading`: what the panel is the grid of, in words ("Inside this card");
// else the name of the organizer it belongs to, or the grid's own label.
export function GridTab({ grid, gap, prefs = false, heading }: { grid: GridHandle; gap?: { value: BoxGap; onChange: (gap: BoxGap) => void }; prefs?: boolean; heading?: string }) {
  const editor = useEditor();
  // The row last clicked in the map, and the cell held then: a row clicked
  // after a selection or pick wins until the selection or pick changes.
  const [mapRow, setMapRow] = useState<{ y: number; held: string }>({ y: 0, held: "" });
  const doc = grid.doc;
  const rows = doc.grid.rows;
  const pick = editor?.pick?.gridKey === grid.key ? editor.pick : null;
  const cells = pick ? areaCells(doc.grid, pick.slot, pick.to) : [];
  const anchor = pick ? cellAt(doc.grid, pick.slot) : undefined;
  const selected = editor?.selection?.gridKey === grid.key ? editor.selection.slot : undefined;
  // The picked cells of the first one's row act together in the row's controls.
  const cell = (anchor && cellsRun(cells, anchor)) ?? selected ?? null;
  const held = cell ? JSON.stringify(cell) : "";
  const y = Math.min(cell && mapRow.held !== held ? cell.y : mapRow.y, rows.length - 1);
  const row = rows[y];
  const run = (result: GridResult<GridDoc>) => grid.run(result);
  const rowCell = cell && cell.y === y && !inStack(cell) ? cell : null;
  const noMerge = mergeAreaProblem(doc, cells, grid.names);
  const merged = cell && cells.length < 2 && isMerged(doc.grid, cell) ? cell : null;
  const down = rowCell ? downAt(doc.grid, rowCell) : undefined;
  const stack = cell && inStack(cell) ? row?.stacks.find((each) => each.x === cell.at) : undefined;
  const where = cell
    ? `${cell.sub !== undefined ? `stack row ${cell.sub + 1} of ` : ""}row ${cell.y + 1}, ${cellCrumb(cell).toLowerCase()}`
    : `row ${y + 1}`;
  return (
    <div className="editor-grid-panel">
      <section className="editor-grid-actions" aria-label="Grid actions">
        <p className="editor-grid-of">{heading ?? `Grid: ${grid.title ?? grid.label}`}</p>
        {prefs && editor && (
          <div className="editor-grid-prefs">
            <label className="editor-switch">
              <RoundCheck role="switch" checked={editor.prefs.gridLines} onChange={(event) => editor.setPrefs({ gridLines: event.target.checked })} />
              <span>Show grid lines</span>
            </label>
          </div>
        )}
        <div className="editor-pick" role="group" aria-label="Picked cells">
          <span>{cells.length > 1 ? cellCount(cells.length) : cell ? `Picked: ${where}` : "No cell selected."}</span>
          <span>Drag across the map or the page to select a block of cells.</span>
          <div className="editor-grid-buttons">
            <Button variant="outline" disabled={Boolean(noMerge)} title={noMerge} onClick={() => run(mergeArea(doc, cells, grid.names))}>
              Merge Cells
            </Button>
            <Button variant="outline" disabled={!merged} title={merged ? undefined : "Pick a merged cell first."} onClick={() => merged && run(splitMerged(doc, merged, grid.names))}>
              Split Merged Cell
            </Button>
            {down ? (
              <Button variant="outline" onClick={() => rowCell && run(unmergeDown(doc, rowCell, grid.names))}>
                Unmerge Down
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={!rowCell || Boolean(mergeDownProblem(doc, rowCell, grid.names))}
                title={rowCell ? mergeDownProblem(doc, rowCell, grid.names) : "Pick a cell first."}
                onClick={() => rowCell && run(mergeDown(doc, rowCell, grid.names))}
              >
                Merge Down
              </Button>
            )}
            {stack ? (
              <Button variant="outline" onClick={() => run(unstack(doc, y, stack.x, grid.names))}>
                Unstack
              </Button>
            ) : null}
          </div>
          {cells.length > 1 && noMerge && <span>{noMerge}</span>}
        </div>
        {/* the two actions named in jargon, each in one line. */}
        <p className="muted layout-inspector-hint editor-grid-hint">Merge Down: the picked cell takes in the cell below it.</p>
        {row && (
          <div className="editor-grid-active" role="group" aria-label={`Row ${y + 1}`}>
            <LineControls grid={grid} refAt={{ y }} line={row} title={`Row ${y + 1}`} />
            {stack &&
              stack.rows.map((line, sub) => (
                <div key={`sub-${sub}`} className="editor-grid-subrow">
                  <LineControls grid={grid} refAt={{ y, at: stack.x, sub }} line={line} title={`Stack row ${sub + 1}`} />
                  <Button variant="ghost" onClick={() => run(removeRow(doc, { y, at: stack.x }, sub, grid.names))}>
                    {`Remove stack row ${sub + 1}`}
                  </Button>
                </div>
              ))}
            {stack && (
              <Button variant="outline" onClick={() => run(addRow(doc, { y, at: stack.x }, stack.rows.length, undefined, grid.maxColumns))}>
                + Stack row
              </Button>
            )}
            <div className="editor-grid-row-actions">
              <SplitMenu grid={grid} y={y} />
              <Button variant="ghost" onClick={() => run(removeRow(doc, {}, y, grid.names))}>
                {`Remove row ${y + 1}`}
              </Button>
            </div>
            <p className="muted layout-inspector-hint editor-grid-hint">Split a cell: one cell of this row becomes two, one above the other.</p>
            {/* the canvas bar's quick actions, for this row (Merge down is under Picked cells). */}
            <div className="editor-grid-row-quick" role="group" aria-label={`Row ${y + 1} quick actions`}>
              <RowActionButtons
                panel
                actions={rowActions(doc, y, grid.names, () => contentHeight(rowElement(grid.key, y)), cell ?? undefined, grid.maxColumns).filter((action) => !["Merge Down", "Unmerge Down"].includes(action.label))}
                onRun={run}
              />
            </div>
            {grid.maxColumns < MAX_GRID_COLUMNS && <p className="muted layout-inspector-hint editor-grid-hint">{`A row here holds ${grid.maxColumns} columns at most.`}</p>}
          </div>
        )}
        <Button variant="outline" onClick={() => run(addRow(doc, {}, rows.length, undefined, grid.maxColumns))}>
          + Add row
        </Button>
        {gap && <Choice label="Gap" value={gap.value} options={boxGapOptions} names={gapNames} onChange={(value) => value && gap.onChange(value)} />}
      </section>
      <GridMap grid={grid} activeRow={y} onRow={(next) => {
        setMapRow({ y: next, held });
      }} />
    </div>
  );
}

// A row's (or a stack row's) height and columns, exactly.
function LineControls({ grid, refAt, line, title }: { grid: GridHandle; refAt: LineRef; line: GridLine; title: string }) {
  const name = refAt.sub !== undefined ? `Stack row ${refAt.sub + 1} in row ${refAt.y + 1}` : `Row ${refAt.y + 1}`;
  // A column is a % (basis points); a row's height is px.
  const apply = (value: string, current: number, change: (value: number) => void, px: boolean) => {
    const number = Number(value.replace(/%|px/gi, "").trim());
    if (!value.trim() || !Number.isFinite(number)) return;
    const next = Math.round(px ? number : number * 100);
    if (next !== current) change(next);
  };
  const field = (label: string, current: number, change: (value: number) => void, px = false) => (
    <input
      key={`${label}-${current}`}
      aria-label={label}
      defaultValue={px ? String(current) : pct(current)}
      inputMode="decimal"
      size={5}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          apply(event.currentTarget.value, current, change, px);
        }
      }}
      onBlur={(event) => apply(event.currentTarget.value, current, change, px)}
    />
  );
  const full = rowFull(line.cols.length, grid.maxColumns);
  return (
    <div className="editor-line" role="group" aria-label={name}>
      <span className="editor-line-title">{title}</span>
      <label className="editor-line-height">
        {field(`${name} height (px)`, line.height, (px) => grid.run(setLineHeight(grid.doc, refAt, px, grid.rowContent?.(refAt))), true)}
        <span>px</span>
      </label>
      <span className="editor-line-cols">
        {line.cols.map((share, index) => (
          <span key={`col-${index}-${line.cols.length}`} className="editor-line-col">
            {field(`${name}, column ${index + 1} width (%)`, share, (basis) => grid.run(setColumnShare(grid.doc, refAt, index, basis)))}
            <span>%</span>
            {line.cols.length > 1 && (
              <button type="button" className="editor-icon-button" aria-label={`Remove column ${index + 1} of ${name.toLowerCase()}`} title="Remove column"
                onClick={() => grid.run(removeColumn(grid.doc, refAt, index, grid.names))}>
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </span>
        ))}
      </span>
      {/* A row's own columns are added with its quick actions below. */}
      {refAt.sub !== undefined && (
        <Button variant="outline" aria-label={`Add Column to ${name.toLowerCase()}`} aria-disabled={full ? true : undefined} title={full} onClick={() => !full && grid.run(addColumn(grid.doc, refAt, line.cols.length))}>
          <Plus size={13} aria-hidden="true" />
          Add Column
        </Button>
      )}
    </div>
  );
}

// "Split a cell ▾": one of the row's cells (or merged areas) into a stack of two.
function SplitMenu({ grid, y }: { grid: GridHandle; y: number }) {
  const row = grid.doc.grid.rows[y];
  const cells: Slot[] = [];
  for (let x = 0; x < row.cols.length; ) {
    const slot = slotAt(grid.doc.grid, { y, x });
    if (slot && !downAt(grid.doc.grid, slot)) cells.push(slot);
    x = slot ? slot.x + slot.w : x + 1;
  }
  return (
    <Dropdown
      aria-label={`Split a cell of row ${y + 1} into a stack`}
      value=""
      disabled={!cells.length}
      onChange={(event) => {
        const cell = cells[Number(event.target.value)];
        if (cell) grid.run(splitIntoStack(grid.doc, cell, 2, grid.names));
      }}
    >
      <option value="">Split a cell ▾</option>
      {cells.map((cell, index) => (
        <option key={`${cell.x}`} value={String(index)}>
          {cellCrumb(cell)}
        </option>
      ))}
    </Dropdown>
  );
}

// ---- The layout map ------------------------------------------------------------------

type MapDrag = { id: string; x: number; y: number; moving: boolean; target: DropTarget | null };
// A drag across cells, from an empty one.
type MapSweep = { from: Slot; x: number; y: number; on: boolean; to?: Slot };

function GridMap({ grid, activeRow, onRow }: { grid: GridHandle; activeRow: number; onRow: (y: number) => void }) {
  const editor = useEditor();
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<MapDrag | null>(null);
  const [sweep, setSweep] = useState<MapSweep | null>(null);
  // The click that ends a drag isn't a click on the cell it ends on.
  const dragged = useRef(false);
  const noteDragged = () => {
    dragged.current = true;
    window.setTimeout(() => (dragged.current = false), 0);
  };
  const doc = grid.doc;
  const selectedKeys = new Set([...(editor?.group ?? []).map((each) => each.key), ...(editor?.selection ? [editor.selection.key] : [])]);
  const pick = editor?.pick?.gridKey === grid.key ? editor.pick : null;
  const pickedKeys = new Set((pick ? areaCells(doc.grid, pick.slot, pick.to) : []).map(slotKey));
  // Cells, not an element, are what is selected in this grid.
  const cellsHeld = Boolean(pick) && (!editor?.selection || editor.selection.kind === "cell" || editor.selection.key === grid.ownerKey);
  const preview = drag?.moving && drag.target ? dropBlock(doc, drag.id, drag.target, grid.names) : null;

  // Where the pointer is over the map: a cell, or the space between rows.
  const targetAt = (clientX: number, clientY: number): DropTarget | null => {
    for (const element of document.elementsFromPoint(clientX, clientY)) {
      if (!root.current?.contains(element)) continue;
      const between = (element as HTMLElement).closest<HTMLElement>("[data-map-between]");
      if (between) return { between: Number(between.dataset.mapBetween) };
      const cell = (element as HTMLElement).closest<HTMLElement>("[data-map-slot]");
      if (cell) {
        const slot = JSON.parse(cell.dataset.mapSlot!) as Slot;
        return slot;
      }
    }
    return null;
  };
  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      if (!drag.moving && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
      const target = targetAt(event.clientX, event.clientY);
      setDrag((current) => (current ? { ...current, moving: true, target } : current));
    };
    const up = () => {
      if (drag.moving) {
        noteDragged();
        const item = doc.blocks.find((block) => block.id === drag.id);
        const target = drag.target;
        const still = target && "x" in target && item && sameSlot(slotOf(item), target as Slot);
        if (target && item && !still) grid.run(dropBlock(doc, drag.id, target, grid.names));
        else editor?.announce("Dropped where it was. Nothing changed.");
      }
      setDrag(null);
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
  useEffect(() => {
    if (!sweep) return;
    const move = (event: PointerEvent) => {
      if (!sweep.on && Math.hypot(event.clientX - sweep.x, event.clientY - sweep.y) < 5) return;
      const target = targetAt(event.clientX, event.clientY);
      const to = target && "x" in target ? (target as Slot) : sweep.to;
      if (to && !(sweep.to && sameSlot(sweep.to, to))) grid.pickCells?.(sweep.from, to);
      setSweep({ ...sweep, on: true, to });
    };
    const end = () => {
      if (sweep.on) noteDragged();
      setSweep(null);
    };
    // Esc stops the drag and clears what it picked.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !sweep.on) return;
      event.stopPropagation();
      setSweep(null);
      editor?.setPick(null);
      if (editor?.selection?.kind === "cell") editor.select(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.removeEventListener("keydown", onKey, true);
    };
  });
  useEffect(() => {
    if (preview && drag?.target) editor?.announce(preview.ok ? preview.outcome.message : preview.reason, !preview.ok);
    // The message follows the target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.target && JSON.stringify(drag.target)]);

  const isTarget = (slot: Slot) => Boolean(drag?.moving && drag.target && "x" in drag.target && sameSlot(drag.target as Slot, slot));
  const onCellClick = (slot: Slot, id: string | undefined, shift: boolean) => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    onRow(slot.y);
    // Shift-click picks the cells of the block from the picked one to this one.
    if (shift && pick && (cellsHeld || !id)) grid.pickCells?.(pick.slot, slot);
    else if (id) grid.select?.(id, shift);
    else grid.pickCells?.(slot);
  };
  const cellView = (slot: Slot, style: CSSProperties): ReactNode => {
    const here = occupants(doc, slot).filter(blockShown);
    const first = here[0];
    const title = first ? grid.names(first.id) : "";
    const label = first
      ? `${title}${here.length > 1 ? ` and ${here.length - 1} more` : ""}`
      : `Empty cell, row ${slot.y + 1}, ${cellCrumb(slot).toLowerCase()}`;
    const selected = here.some((item) => selectedKeys.has(grid.itemKey?.(item.id) ?? item.id));
    const pickedHere = pickedKeys.has(slotKey(slot));
    const target = isTarget(slot) ? (preview?.ok ? "ok" : "refused") : undefined;
    return (
      <button
        key={slotKey(slot)}
        type="button"
        className={`grid-map-cell${first ? " is-filled" : ""}`}
        style={style}
        aria-label={label}
        aria-pressed={selected || pickedHere}
        data-map-slot={JSON.stringify(slot)}
        data-drop-target={target}
        data-carried={drag?.moving && first && drag.id === first.id ? "true" : undefined}
        title={label}
        onPointerDown={(event: ReactPointerEvent<HTMLButtonElement>) => {
          if (event.button !== 0) return;
          if (!first) {
            if (!event.shiftKey) setSweep({ from: slot, x: event.clientX, y: event.clientY, on: false });
            return;
          }
          if (first.locked) return;
          setDrag({ id: first.id, x: event.clientX, y: event.clientY, moving: false, target: null });
        }}
        onClick={(event) => onCellClick(slot, first?.id, event.shiftKey)}
      >
        <span className="grid-map-title">{title}</span>
      </button>
    );
  };
  const lineCells = (line: GridLine, ref: LineRef, hosts: { x: number; w: number }[], renderHost?: (x: number) => ReactNode) => {
    const out: ReactNode[] = [];
    const covered = ref.at === undefined ? coveredSpans(doc.grid, ref.y) : [];
    for (let x = 0; x < line.cols.length; ) {
      const hidden = covered.find((span) => x >= span.x && x < span.x + span.w);
      if (hidden) {
        out.push(<span key={`covered-${hidden.x}`} className="grid-covered" aria-hidden="true" style={{ gridColumn: `${hidden.x + 1} / span ${hidden.w}` }} />);
        x = hidden.x + hidden.w;
        continue;
      }
      const host = hosts.find((h) => x >= h.x && x < h.x + h.w);
      if (host) {
        out.push(renderHost?.(host.x));
        x = host.x + host.w;
        continue;
      }
      const slot = slotAt(doc.grid, { ...ref, x }) ?? { ...ref, x, w: 1 };
      const style: CSSProperties = { gridColumn: `${slot.x + 1} / span ${slot.w}` };
      const down = ref.at === undefined ? downAt(doc.grid, slot) : undefined;
      if (down) {
        const height = doc.grid.rows.slice(ref.y, ref.y + down.h).reduce((total, each) => total + mapRowPx(each), 0) + MAP_GAP * (down.h - 1);
        Object.assign(style, { position: "absolute", top: 0, left: 0, width: "100%", height });
      }
      out.push(cellView(slot, style));
      x = slot.x + slot.w;
    }
    return out;
  };
  const gapView = (between: number) => (
    <div
      key={`gap-${between}`}
      className="grid-map-gap"
      data-map-between={between}
      data-drop-target={drag?.moving && drag.target && "between" in drag.target && drag.target.between === between ? (preview?.ok ? "ok" : "refused") : undefined}
      aria-hidden="true"
    />
  );
  return (
    <section className="editor-grid-map" aria-label="Layout map">
      <p className="muted editor-hint">Click to select, Shift-click to add. Drag a filled cell to move it, or from an empty one to select cells.</p>
      <div ref={root} className={`grid-map${drag?.moving ? " is-moving" : ""}${sweep?.on ? " is-sweeping" : ""}`} role="group" aria-label={`Layout map of ${grid.label}`}>
        {doc.grid.rows.map((row, y) => (
          <div key={`row-${y}`} className="grid-map-band">
            {gapView(y)}
            <div className={`grid-map-line${y === activeRow ? " is-active" : ""}`}>
              <button type="button" className="grid-map-row-label" aria-label={`Row ${y + 1} in the map`} aria-pressed={y === activeRow} onClick={() => onRow(y)}>
                {y + 1}
              </button>
              <div className="grid-map-row" data-map-row={y} style={{ gridTemplateColumns: gridTemplate(row.cols), height: mapRowPx(row) }}>
                {lineCells(row, { y }, row.stacks, (at) => {
                  const stack = row.stacks.find((each) => each.x === at)!;
                  return (
                    <div key={`stack-${at}`} className="grid-map-stack" style={{ gridColumn: `${stack.x + 1} / span ${stack.w}` }}>
                      {stack.rows.map((line, sub) => (
                        <div key={`sub-${sub}`} className="grid-map-subrow" style={{ gridTemplateColumns: gridTemplate(line.cols) }}>
                          {lineCells(line, { y, at, sub }, [])}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ))}
        {gapView(doc.grid.rows.length)}
      </div>
    </section>
  );
}
