import { MIN_SHARE, SHARE_TOTAL, sum, type GridDoc, type GridResult, type Names, type PageGridSpec } from "./page-grid";
import { addColumn, addRow, equalColumns, plainName, refuse, removeColumn, removeRow, withBlocks } from "./page-grid-edit";
import { counted } from "./plural";

// An organizer's own grid, edited from its Layout tab: how many
// rows and columns it has, its column widths and its gap. It works on the
// organizer's boxes as a grid document (boxGridDoc) with the page grid's
// operations, so a box is never removed: taking away a row or column that
// holds one is refused and names it.

export type OrganizerShape = {
  rows: number;
  // The columns every row has, or null when rows differ (each row keeps its own).
  cols: number | null;
  // The widths shown and edited: the first row's, in basis points.
  widths: number[];
};

export function organizerShape(grid: PageGridSpec): OrganizerShape {
  const counts = new Set(grid.rows.map((row) => row.cols.length));
  return { rows: grid.rows.length, cols: counts.size === 1 ? grid.rows[0].cols.length : null, widths: [...(grid.rows[0]?.cols ?? [SHARE_TOTAL])] };
}

const done = <D extends GridDoc>(doc: D, message: string): GridResult<D> => ({ ok: true, doc, outcome: { message, moves: [], highlight: [] } });

// Rows: added at the bottom (with the last row's columns) or removed from the
// bottom, one at a time; a row holding a box stops it with the reason.
export function setOrganizerRows<D extends GridDoc>(doc: D, count: number, names: Names = plainName): GridResult<D> {
  const target = Math.round(count);
  if (!Number.isFinite(target) || target < 1) return refuse("An organizer keeps at least one row.");
  let next = doc;
  while (next.grid.rows.length < target) {
    const result = addRow(next, {}, next.grid.rows.length);
    if (!result.ok) return result;
    next = result.doc;
  }
  while (next.grid.rows.length > target) {
    const result = removeRow(next, {}, next.grid.rows.length - 1, names);
    if (!result.ok) return result;
    next = result.doc;
  }
  return done(next, `The organizer has ${counted(target, "row")}.`);
}

// Columns: every row gets this many, added or removed at the right; a row
// that changes gets equal columns. A column holding a box stops it.
export function setOrganizerColumns<D extends GridDoc>(doc: D, count: number, names: Names = plainName): GridResult<D> {
  const target = Math.round(count);
  if (!Number.isFinite(target) || target < 1) return refuse("An organizer keeps at least one column.");
  let next = doc;
  for (let y = 0; y < next.grid.rows.length; y++) {
    const before = next.grid.rows[y].cols.length;
    while (next.grid.rows[y].cols.length < target) {
      const result = addColumn(next, { y }, next.grid.rows[y].cols.length);
      if (!result.ok) return result;
      next = result.doc;
    }
    while (next.grid.rows[y].cols.length > target) {
      const result = removeColumn(next, { y }, next.grid.rows[y].cols.length - 1, names);
      if (!result.ok) return refuse(result.reason.replace(/ first\.$/, ` of row ${y + 1} first.`), { highlight: result.highlight });
      next = result.doc;
    }
    if (next.grid.rows[y].cols.length !== before) {
      const equal = equalColumns(next, { y });
      if (equal.ok) next = equal.doc;
    }
  }
  return done(next, `Every row has ${counted(target, "column")}.`);
}

// Exact column widths (basis points, 1% = 100) for every row with that many
// columns. They must total exactly 100%, each at least 1%.
export function setOrganizerWidths<D extends GridDoc>(doc: D, widths: number[]): GridResult<D> {
  if (!widths.length || widths.some((width) => !Number.isInteger(width)))
    return refuse("Give each column a width in whole hundredths of a percent.");
  if (widths.some((width) => width < MIN_SHARE)) return refuse(`Each column is at least ${MIN_SHARE / 100}% wide.`);
  const total = sum(widths);
  if (total !== SHARE_TOTAL) return refuse(`Column widths must total 100%; these total ${total / 100}%.`);
  if (!doc.grid.rows.some((row) => row.cols.length === widths.length))
    return refuse(`No row has ${counted(widths.length, "column")}. Set Columns to ${widths.length} first.`);
  const grid: PageGridSpec = { rows: doc.grid.rows.map((row) => (row.cols.length === widths.length ? { ...row, cols: [...widths] } : row)) };
  return done(withBlocks(doc, doc.blocks, grid), `Columns are ${widths.map((width) => `${width / 100}%`).join(" / ")}.`);
}
