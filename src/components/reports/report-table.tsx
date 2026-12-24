import { T } from "../../app/copy";
import { shareOfBefore } from "./funnel";
import { RecordTable, type RecordColumn } from "./record-table";
import { addUp, totalOf, valueOf, type ReportData, type ReportRow } from "./series";

// A report's numbers as a table: exactly what its chart draws, a column to a
// series and then the report's own columns, sortable, with the total row (and the
// target) kept at the foot.
export type TableForm = "line" | "bar" | "stacked" | "funnel";

function columnsOf(data: ReportData, form: TableForm): RecordColumn<ReportRow>[] {
  const totals = data.series.map((series) => totalOf(data, series));
  const columns: RecordColumn<ReportRow>[] = data.series.map((series, index) => ({
    key: `series.${series.key}`, name: series.name, unit: data.unit, read: (row) => valueOf(row, series), total: totals[index],
    unknown: (row) => row.unknown,
  }));
  // A stack's height is its total; a funnel's pills are each step's share of the one before.
  if (form === "stacked" && data.series.length > 1)
    columns.push({
      key: "stack", name: <T id="shared.report-card.total">Total</T>, unit: data.unit,
      read: (row) => addUp(data.series.map((series) => valueOf(row, series))), total: data.totals ? addUp(totals) : null,
    });
  if (form === "funnel")
    columns.push({ key: "share", name: <T id="shared.report-table.from-step-before">From the step before</T>, unit: "percent", read: (row) => shareOfBefore(data, data.rows.indexOf(row)) });
  for (const column of data.columns ?? [])
    columns.push({ ...column, key: `column.${column.key}`, read: (row) => valueOf(row, column), total: totalOf(data, column) });
  return columns;
}

export function ReportTable({ data, form, label }: { data: ReportData; form: TableForm; label: string }) {
  return (
    <RecordTable label={label} category={data.category} rows={data.rows} name={(row) => row.label} columns={columnsOf(data, form)}
      totals={Boolean(data.totals)} target={data.target && { ...data.target, unit: data.unit }} />
  );
}
