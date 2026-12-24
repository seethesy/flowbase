import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { T } from "../../app/copy";
import { TableScroll } from "../shared/table-scroll";
import { formatCell, formatChange, hasCents, type Unit } from "./format";
import { shareOfBefore } from "./funnel";
import { addUp, canPick, isMarked, targetAt, totalOf, valueOf, type ReportData, type ReportRow, type RowPick, type TableColumn } from "./series";

// A report's numbers as a table: exactly what its chart draws, a column to a
// series and the report's own columns, sortable, with the total row (and one
// target for every row) kept at the foot.
export type TableForm = "line" | "bar" | "stacked" | "funnel";
type Column = { key: string; name: ReactNode; unit: Unit; move?: TableColumn["move"]; read: (row: ReportRow) => number | null; total?: number | null };

function columnsOf(data: ReportData, form: TableForm): Column[] {
  const own = (after: string | undefined) => (data.columns ?? []).filter((column) => column.after === after).map((column): Column =>
    ({ ...column, key: `column.${column.key}`, read: (row) => column.values[row.key] ?? null }));
  const columns: Column[] = data.series.flatMap((series) => [
    { key: `series.${series.key}`, name: series.name, unit: data.unit, read: (row: ReportRow) => valueOf(row, series), total: totalOf(data, series) },
    ...own(series.key),
  ]);
  const each = data.series.map((series) => totalOf(data, series));
  // A stack's height is its total; a funnel's pills are each step's share of the one before.
  if (form === "stacked" && data.series.length > 1)
    columns.push({
      key: STACK, name: data.stackName ?? <T id="shared.report-card.total">Total</T>, unit: data.unit,
      read: (row) => addUp(data.series.map((series) => valueOf(row, series))), total: data.totals ? addUp(each) : null,
    });
  if (form === "funnel")
    columns.push({ key: "share", name: <T id="shared.report-table.from-step-before">From the step before</T>, unit: "percent", read: (row) => shareOfBefore(data, data.rows.indexOf(row)) });
  if (data.target && "byRow" in data.target)
    columns.push({ key: "target", name: data.target.name, unit: data.unit, read: (row) => targetAt(data.target, row.key), total: data.target.total });
  return [...columns, ...own(undefined)];
}
const STACK = "stack";
// A percent that is a move has its sign; one between percentages is points.
const writeMove = (value: number, { unit, move }: Column) =>
  (move === "percent" ? `${value > 0 ? "+" : ""}${formatCell(value, "percent", false)}` : formatChange(value, unit));

export function ReportTable({ data, form, label, pick }: { data: ReportData; form: TableForm; label: string; pick?: RowPick }) {
  // By the rows' own order (time, or the report's), or by a column.
  const [sort, setSort] = useState<{ by: string; down: boolean }>({ by: "", down: false });
  const columns = columnsOf(data, form);
  const level = data.target && "value" in data.target ? data.target : null;
  // A target worked out for a month is rarely whole dollars: it brings no cents.
  const cents = data.unit === "money" && hasCents([level?.value ?? null, ...columns.filter(({ key, unit }) => unit === "money" && key !== "target").flatMap((column) => [...data.rows.map(column.read), column.total ?? null])]);
  const write = (value: number | null | undefined, column: Column) =>
    typeof value !== "number" ? "—" : column.move && !(cents && column.unit === "money") ? writeMove(value, column)
      : `${column.move && value > 0 ? "+" : ""}${formatCell(value, column.unit, cents && column.key !== "target")}`;
  const sorted = columns.find((column) => column.key === sort.by);
  const rows = [...data.rows];
  // Unknown values stay last either way.
  if (sorted) rows.sort((a, b) => {
    const [x, y] = [sorted.read(a), sorted.read(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sort.down ? y - x : x - y;
  });
  else if (sort.down) rows.reverse();
  // A number's first press puts the largest first.
  const press = (by: string) => setSort((now) => ({ by, down: now.by === by ? !now.down : by !== "" }));
  const head = (key: string, name: ReactNode) => {
    const on = sort.by === key;
    const Icon = !on ? ArrowUpDown : sort.down ? ArrowDown : ArrowUp;
    return (
      <th key={key} scope="col" data-numeric={key ? "true" : undefined} aria-sort={on ? (sort.down ? "descending" : "ascending") : "none"}>
        <button type="button" onClick={() => press(key)}>{name}<Icon size={12} aria-hidden="true" /></button>
      </th>
    );
  };
  // What opens a row: a stack's total, else the row's name.
  const byTotal = columns.some(({ key }) => key === STACK);
  const opener = (label: string, open: () => void, words: string) =>
    <button type="button" className="report-table__open" aria-label={label} onClick={open}>{words}</button>;
  const cell = (column: Column, value: number | null | undefined, opens?: { label: string; onPick: () => void }) => {
    const words = write(value, column);
    return (
      <td key={column.key} data-numeric="true">
        <span className="report-table__name" aria-hidden="true">{column.name}</span>
        {opens && value ? opener(`${opens.label}: ${words}`, opens.onPick, words) : words}
      </td>
    );
  };
  return (
    // More than two numbers to a row don't fit a phone side by side: there each
    // number goes on its own line, by its name.
    <TableScroll className={columns.length > 2 ? "report-table report-table--wide" : "report-table"}>
      <table aria-label={label}>
        <thead><tr>{head("", data.category)}{columns.map((column) => head(column.key, column.name))}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-marked={isMarked(data, row.key) ? "" : undefined}>
              <th scope="row">
                {!byTotal && canPick(pick, row) ? opener(pick.label(row), () => pick.onPick(row), row.label) : row.label}
                {isMarked(data, row.key) && <span className="report-table__marked"><T id="shared.report-table.selected">Selected</T></span>}
              </th>
              {columns.map((column) => cell(column, column.read(row),
                column.key === STACK && canPick(pick, row) ? { label: pick.label(row), onPick: () => pick.onPick(row) } : undefined))}
            </tr>
          ))}
        </tbody>
        {(data.totals || level) && (
          <tfoot>
            {data.totals && (
              <tr>
                <th scope="row"><T id="shared.report-card.total">Total</T></th>
                {columns.map((column) => cell(column, column.total, column.key === STACK ? pick?.all : undefined))}
              </tr>
            )}
            {level && <tr><th scope="row">{level.name}</th><td colSpan={columns.length} data-numeric="true">{formatCell(level.value, data.unit, cents)}</td></tr>}
          </tfoot>
        )}
      </table>
    </TableScroll>
  );
}
