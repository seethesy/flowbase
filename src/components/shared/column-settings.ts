import type { ColumnDef, RowData } from "./table-features";
import { COLUMN_WIDTHS, type ColumnConfig } from "../../../shared/layout";

// A column's saved settings (its header, width, alignment and long
// text) applied to the column a table draws. A setting left out keeps the
// code's own: a code column's default width stays its Auto.
export function withColumnSettings<Row extends RowData>(column: ColumnDef<Row, unknown>, config: ColumnConfig | undefined): ColumnDef<Row, unknown> {
  if (!config) return column;
  const meta = { ...column.meta };
  if (config.width !== undefined) meta.width = config.width;
  if (config.header?.trim()) meta.header = config.header.trim();
  if (config.align) meta.align = config.align;
  if (config.longText) meta.longText = config.longText;
  return { ...column, meta };
}

// The key a column is saved under: its id, else its accessor key.
export const columnKey = <Row extends RowData,>(column: ColumnDef<Row, unknown>) =>
  column.id ?? (column as { accessorKey?: string }).accessorKey ?? "";

// S, M and L, or null for Auto (no width) and an exact width that isn't one.
export type ColumnWidthPreset = keyof typeof COLUMN_WIDTHS | "auto";
export const columnWidthPreset = (width: number | undefined): ColumnWidthPreset | null =>
  width === undefined ? "auto" : ((Object.entries(COLUMN_WIDTHS).find(([, px]) => px === width)?.[0] as ColumnWidthPreset | undefined) ?? null);

// A column's settings changed by a patch: a setting set to undefined or an
// empty header goes, so the saved column holds only what differs.
export function patchColumn(config: ColumnConfig, patch: Partial<Omit<ColumnConfig, "key">>): ColumnConfig {
  const next: Record<string, unknown> = { ...config, ...patch };
  if (typeof next.header === "string" && !next.header.trim()) delete next.header;
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  return next as ColumnConfig;
}
