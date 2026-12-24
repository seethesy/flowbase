import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { T } from "../../app/copy";
import { TableScroll } from "../shared/table-scroll";
import { formatCell, hasCents, type Unit } from "./format";
import { shareOfBefore } from "./funnel";
import { addUp, totalOf, valueOf, type ReportData, type ReportRow } from "./series";

// A report's numbers as a table: exactly what its chart draws, a column to a
// series and then the report's own columns, sortable, with the total row (and the
// target) kept at the foot.
export type TableForm = "line" | "bar" | "stacked" | "funnel";
type Column = { key: string; name: ReactNode; unit: Unit; read: (row: ReportRow) => number | null; total?: number | null; main?: boolean; write?: (value: number, row: ReportRow) => string };

function columnsOf(data: ReportData, form: TableForm): Column[] {
  const columns: Column[] = data.series.map((series) => ({
    key: `series.${series.key}`, name: series.name, unit: data.unit, read: (row) => valueOf(row, series), total: totalOf(data, series), main: true,
  }));
  const each = columns.map((column) => column.total ?? null);
  // A stack's height is its total; a funnel's pills are each step's share of the one before.
  if (form === "stacked" && data.series.length > 1)
    columns.push({
      key: "stack", name: <T id="shared.report-card.total">Total</T>, unit: data.unit,
      read: (row) => addUp(data.series.map((series) => valueOf(row, series))), total: data.totals ? addUp(each) : null,
    });
  if (form === "funnel")
    columns.push({ key: "share", name: <T id="shared.report-table.from-step-before">From the step before</T>, unit: "percent", read: (row) => shareOfBefore(data, data.rows.indexOf(row)) });
  for (const column of data.columns ?? [])
    columns.push({ ...column, key: `column.${column.key}`, read: (row) => valueOf(row, column), total: totalOf(data, column) });
  return columns;
}

export function ReportTable({ data, form, label }: { data: ReportData; form: TableForm; label: string }) {
  // By the rows' own order (time, or the report's), or by a column.
  const [sort, setSort] = useState<{ by: string; down: boolean }>({ by: "", down: false });
  const columns = columnsOf(data, form);
  const cents = hasCents([
    data.unit === "money" ? data.target?.value ?? null : null,
    ...columns.filter((column) => column.unit === "money").flatMap((column) => [...data.rows.map(column.read), column.total ?? null]),
  ]);
  const write = (value: number, unit: Unit) => formatCell(value, unit, cents);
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
  const cell = (column: Column, value: number | null | undefined, row?: ReportRow) => (
    <td key={column.key} data-numeric="true">
      <span className="report-table__name" aria-hidden="true">{column.name}</span>
      {typeof value !== "number" ? (column.main && row?.unknown) || "—" : row && column.write ? column.write(value, row) : write(value, column.unit)}
    </td>
  );
  return (
    // More than two numbers to a row don't fit a phone side by side, nor more than
    // six a small card: there each number goes on its own line, by its name.
    <TableScroll className={columns.length > 6 ? "report-table report-table--many" : columns.length > 2 ? "report-table report-table--wide" : "report-table"}>
      <table aria-label={label}>
        <thead><tr>{head("", data.category)}{columns.map((column) => head(column.key, column.name))}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              {columns.map((column) => cell(column, column.read(row), row))}
            </tr>
          ))}
        </tbody>
        {(data.totals || data.target) && (
          <tfoot>
            {data.totals && (
              <tr>
                <th scope="row"><T id="shared.report-card.total">Total</T></th>
                {columns.map((column) => cell(column, column.total))}
              </tr>
            )}
            {data.target && <tr><th scope="row">{data.target.name}</th><td colSpan={columns.length} data-numeric="true">{write(data.target.value, data.unit)}</td></tr>}
          </tfoot>
        )}
      </table>
    </TableScroll>
  );
}
