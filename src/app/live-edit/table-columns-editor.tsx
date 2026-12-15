import { controlColumns, DELETE_COLUMN, layoutTables, type ColumnConfig } from "../../../shared/layout";
import { Button } from "../../components/ui/button";
import { ColumnPicker } from "./column-picker";
import type { CodeColumn } from "./table-layout";

// A table's Columns section in its inspector (the old Columns popover is
// gone): its shown columns to hide, drag into place or move,
// locked columns marked, then "Not shown" to add one (the one way
// to add a column), the Delete column and Reset columns. A
// column's own settings are in its inspector: click its header.
// Edit chrome, not wrapped in <T>.
export function ColumnsSection({
  tableKey,
  columns,
  codeColumns,
  custom,
  onChange,
  onReset,
}: {
  tableKey: string;
  columns: ColumnConfig[];
  codeColumns: CodeColumn[];
  custom: boolean;
  onChange: (columns: ColumnConfig[]) => void;
  onReset: () => void;
}) {
  const target = layoutTables[tableKey];
  const reset = (
    <Button variant="ghost" disabled={!custom} onClick={onReset}>
      Reset columns
    </Button>
  );
  // A table with no source has no fields to pick: only its columns'
  // own settings change, and Reset clears them. One with codePicker
  // picks among its code columns.
  if (!target.source && !target.codePicker)
    return (
      <div className="layout-columns-editor">
        <p className="muted">This table's columns are set by the page. Click a column's header to rename it or set its width, alignment and long text.</p>
        {reset}
      </div>
    );
  const source = target.source;
  // Code-only and control columns are named by their header; every column of
  // a sourceless table is a code column. So is a code column that
  // shows a registry field under its own key (Events' Guests, Owner).
  const controls: Record<string, string> = Object.fromEntries(
    codeColumns
      .filter((column) => !source || controlColumns.has(column.key) || target.code.includes(column.key) || (column.field && column.field !== column.key))
      .map((column) => [column.key, column.header]),
  );
  // A trash button per row, on a table whose records can be deleted.
  if (target.deletable) controls[DELETE_COLUMN] = "Delete";
  const extra = [
    ...codeColumns.filter((column) => controls[column.key] && !target.locked.includes(column.key)).map((column) => column.key),
    ...(target.deletable ? [DELETE_COLUMN] : []),
  ];
  const headers = Object.fromEntries(codeColumns.map((column) => [column.key, column.header]));
  const same = Object.fromEntries(codeColumns.flatMap((column) => (column.field ? [[column.key, column.field]] : [])));
  return (
    <div className="layout-columns-editor">
      <ColumnPicker source={source} columns={columns} locked={target.locked} controls={controls} headers={headers} same={same} onChange={onChange} extra={extra} hidden={target.hiddenFields} />
      <div className="layout-inspector-actions">{reset}</div>
    </div>
  );
}
