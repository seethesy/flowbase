import type { FieldDef } from "../../../shared/fields";
import type { ColumnConfig } from "../../../shared/layout";

// The rows of a table's Columns list: its shown columns in
// their order, then every column it can add ("Not shown"). Each row reads as
// the table's header: the Admin's own header, else the code
// column's header, else the field's label. A registry field that one of the
// table's code columns already shows is offered once, as that column. Rows
// that still read alike (one or two letters apart, "Manager" and "Managers")
// get a short hint saying where each comes from.
export type ColumnRow = { key: string; label: string; shown: boolean; hint?: string };

// "Managers" and "Manager", "Guests" and "guests" read alike.
const alike = (label: string) => label.trim().toLowerCase().replace(/s$/, "");

export function columnPickerRows({
  fields,
  columns,
  controls,
  extra,
  headers = {},
  same = {},
  sourceLabel,
}: {
  fields: FieldDef[];
  columns: ColumnConfig[];
  // Code-only columns offered by key, named by their header ({ open: "Open" }).
  controls: Record<string, string>;
  // Code-only columns that can be hidden and shown again.
  extra: string[];
  // Every code column's header, also those whose key is a registry field's.
  headers?: Record<string, string>;
  // A code column and the registry field it shows ({ guests: "guestCount" }).
  same?: Record<string, string>;
  sourceLabel?: string;
}): ColumnRow[] {
  const shown = new Set(columns.map((column) => column.key));
  const fieldByKey = new Map(fields.map((field) => [field.key, field]));
  const label = (key: string) =>
    columns.find((column) => column.key === key)?.header?.trim() || controls[key] || headers[key] || fieldByKey.get(key)?.label || key;
  // A code column (offered, or shown) stands for the field it shows.
  const codeKeys = new Set([...extra, ...columns.map((column) => column.key)].filter((key) => same[key]));
  const coveredFields = new Set([...codeKeys].map((key) => same[key]));
  const rows: ColumnRow[] = [
    ...columns.map((column) => ({ key: column.key, label: label(column.key), shown: true })),
    // A code column whose field is shown under its own key would be a second entry.
    ...extra.filter((key) => !shown.has(key) && !(same[key] && shown.has(same[key]))).map((key) => ({ key, label: label(key), shown: false })),
    ...fields
      .filter((field) => !shown.has(field.key) && !extra.includes(field.key) && !coveredFields.has(field.key))
      .map((field) => ({ key: field.key, label: label(field.key), shown: false })),
  ];
  // Rows that read alike say where they come from: a field of the source, or
  // this table's own column; two of one kind are numbered.
  const isCode = (key: string) => key in controls || key in headers;
  const groups = new Map<string, ColumnRow[]>();
  for (const row of rows) groups.set(alike(row.label), [...(groups.get(alike(row.label)) ?? []), row]);
  return rows.map((row) => {
    const group = groups.get(alike(row.label))!;
    if (group.length < 2) return row;
    const hint = isCode(row.key) || !sourceLabel ? "This table's column" : `${sourceLabel} field`;
    const kin = group.filter((other) => (isCode(other.key) || !sourceLabel ? "This table's column" : `${sourceLabel} field`) === hint);
    return { ...row, hint: kin.length > 1 ? `${hint} ${kin.indexOf(row) + 1}` : hint };
  });
}
