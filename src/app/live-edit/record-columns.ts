import { createContext, useContext } from "react";
import { inColumn, type LineRef, type PageGridSpec } from "../../../shared/page-grid";
import { pageFillDefault } from "./grid-layout";

// How a record page (RecordPageLayout) sizes a card in a column. "own": as
// tall as its own content, its line's set height at least (the code height, or
// the height an Admin set), and not stretched to match the other column; the
// columns start level and the space under the shorter one is page background.
// "level": the columns end level too, so the last card of a shorter column
// stretches to the bottom of the row. "Fill the whole space" on still
// stretches a card. Only the page's own grid: a grid inside a card
// (GridNesting) keeps the usual fill. null: not a record page.
export type ColumnSizing = "own" | "level";
export const RecordColumns = createContext<ColumnSizing | null>(null);
export const useRecordColumns = () => useContext(RecordColumns);

// What an element without its own "Fill the whole space" setting does here.
export const blockFillDefault = (pageKey: string, sizing: ColumnSizing | null, grid: PageGridSpec, line: LineRef) =>
  pageFillDefault(pageKey) && !(sizing && inColumn(grid, line) && !(sizing === "level" && endsColumn(grid, line)));

// Whether a line is the last of its column: a stack's last sub-row, or a cell
// that is a column on its own.
function endsColumn(grid: PageGridSpec, { y, at, sub }: LineRef): boolean {
  const stack = at === undefined ? undefined : grid.rows[y]?.stacks.find((each) => each.x === at);
  return !stack || sub === stack.rows.length - 1;
}
