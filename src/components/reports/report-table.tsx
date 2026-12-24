import { T } from "../../app/copy";
import { shareOfBefore } from "./funnel";
import { RecordTable, type RecordColumn } from "./record-table";
import { addUp, canPick, columnTotal, columnValue, isMarked, targetAt, totalOf, valueOf, type ReportData, type ReportRow, type RowPick } from "./series";

// A report's numbers as a table: exactly what its chart draws, a column to a
// series and the report's own columns, sortable, with the total row (and one
// target for every row) kept at the foot.
export type TableForm = "line" | "bar" | "stacked" | "funnel";
const STACK = "stack";
const opening = (pick: RowPick | undefined, row: ReportRow) =>
  (canPick(pick, row) ? { label: pick.label(row), onPick: () => pick.onPick(row) } : undefined);

function columnsOf(data: ReportData, form: TableForm, pick?: RowPick): RecordColumn<ReportRow>[] {
  // The report's own columns that follow one series, or (with no `after`) them all.
  const own = (after: string | undefined) => (data.columns ?? []).filter((column) => column.after === after).map((column): RecordColumn<ReportRow> => ({
    key: `column.${column.key}`, name: column.name, unit: column.unit, move: column.move, write: column.write,
    read: (row) => columnValue(row, column), total: columnTotal(data, column),
  }));
  const totals = data.series.map((series) => totalOf(data, series));
  const columns: RecordColumn<ReportRow>[] = data.series.flatMap((series, index) => [
    {
      key: `series.${series.key}`, name: series.name, unit: data.unit, read: (row: ReportRow) => valueOf(row, series), total: totals[index],
      unknown: (row: ReportRow) => row.unknown,
    },
    ...own(series.key),
  ]);
  // A stack's height is its total, which opens what is behind the row; a
  // funnel's pills are each step's share of the one before.
  if (form === "stacked" && data.series.length > 1)
    columns.push({
      key: STACK, name: data.stackName ?? <T id="shared.report-card.total">Total</T>, unit: data.unit,
      read: (row) => addUp(data.series.map((series) => valueOf(row, series))), total: data.totals ? addUp(totals) : null,
      opens: (row) => opening(pick, row), totalOpens: pick?.all,
    });
  if (form === "funnel")
    columns.push({ key: "share", name: <T id="shared.report-table.from-step-before">From the Step Before</T>, unit: "percent", read: (row) => shareOfBefore(data, data.rows.indexOf(row)) });
  // A target worked out for a month is rarely whole dollars: it brings no cents.
  if (data.target && "byRow" in data.target)
    columns.push({ key: "target", name: data.target.name, unit: data.unit, whole: true, read: (row) => targetAt(data.target, row.key), total: data.target.total });
  return [...columns, ...own(undefined)];
}

export function ReportTable({ data, form, label, pick }: { data: ReportData; form: TableForm; label: string; pick?: RowPick }) {
  const columns = columnsOf(data, form, pick);
  // One target for every row is a row at the foot; one to each row is a column.
  const level = data.target && "value" in data.target ? data.target : undefined;
  // What opens a row: a stack's total, else the row's name.
  const byTotal = columns.some(({ key }) => key === STACK);
  return (
    <RecordTable label={label} category={data.category} rows={data.rows} name={(row) => row.label} columns={columns}
      totals={Boolean(data.totals)} target={level && { ...level, unit: data.unit }}
      marked={data.marked && ((row) => isMarked(data, row.key))} pick={byTotal ? undefined : (row) => opening(pick, row)} />
  );
}
