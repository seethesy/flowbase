import { useMemo, type ReactNode } from "react";
import { copySlug } from "../../shared/copy";
import type { ColumnDef, RowData } from "./shared/table-features";
import { fieldDef, fieldRegistry } from "../../shared/fields";
import { DELETE_COLUMN, layoutTables } from "../../shared/layout";
import { deletePermission } from "../../shared/deletions";
import { usePermissions } from "../app/permissions";
import { shownCopy, T, useLiveEdit } from "../app/copy";
import { columnKey, withColumnSettings } from "./shared/column-settings";
import type { ColumnHeaderWrap } from "./shared";
import { DataTableRowDelete } from "./shared/row-delete";
import { useTableLayout } from "../app/live-edit/table-layout";
import { registryColumn } from "./layout-fields";

// A layout-aware table's columns, loaded only when the page has a
// saved column set or is in edit mode, so the field registry and the Columns
// editor stay out of the first load. The code's columns as they are until a
// column set is saved for the table; then the saved set in its order, the
// code's own cell for a column it has and a registry cell for one it doesn't,
// sorting only where the field is sortable.

const pickerName = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

export default function LayoutColumns<Row extends RowData>({
  copyKey,
  columns,
  children,
}: {
  copyKey: string;
  columns: ColumnDef<Row, unknown>[];
  children: (
    columns: ColumnDef<Row, unknown>[],
    editor: ReactNode,
    resize?: (key: string, width: number) => void,
    // The saved rows per page default and the header row hidden.
    // In live edit, a header's content made selectable as its column.
    // `saved`: a column set is saved, so a column it leaves out was hidden.
    options?: { pageSize?: number; headerHidden: boolean; saved: boolean; columnHeader?: ColumnHeaderWrap },
  ) => ReactNode;
}) {
  const target = layoutTables[copyKey];
  const live = useLiveEdit();
  const codeColumns = columns.map((column) => ({
    key: columnKey(column),
    // A control column with no header text (a task's Done check) is named by its
    // key; a header's text as worded now (the Columns list reads as the table).
    header: typeof column.header === "string" && column.header
      ? shownCopy(live, `${copyKey}.column.${copySlug(column.header)}`, column.header)
      : pickerName(columnKey(column)),
    hidden: Boolean(column.meta?.defaultHidden),
    // The registry field it shows, so the Columns list offers it once.
    field: column.meta?.field && column.meta.field.source === target?.source ? column.meta.field.key : undefined,
  }));
  const layout = useTableLayout(copyKey, codeColumns, true);
  // No Delete column for a viewer who can't delete these records.
  const { can } = usePermissions();
  const canDelete = target?.deletable ? can(deletePermission[target.deletable]) : false;
  const configKey = JSON.stringify(layout.custom ? layout.columns : null);
  const shown = useMemo(() => {
    // Columns left out by default stay out until a column set is saved.
    if (!target || !layout.custom) return columns.filter((column) => !column.meta?.defaultHidden);
    const source = target.source;
    // A sourceless table whose code columns can be picked: the saved
    // set, in its order, with its widths.
    if (!source && target.codePicker)
      return layout.columns.flatMap((config) => {
        const existing = columns.find((column) => columnKey(column) === config.key);
        return existing ? [withColumnSettings(existing, config)] : [];
      });
    // A table with no source keeps its code's columns in their order;
    // only the saved widths apply.
    if (!source)
      return columns.map((column) => withColumnSettings(column, layout.columns.find((config) => config.key === columnKey(column))));
    return layout.columns.flatMap((config): ColumnDef<Row, unknown>[] => {
      // A trash button per row; never sorted, exported or opening the row.
      if (config.key === DELETE_COLUMN) {
        if (!canDelete) return [];
        const titleField = fieldRegistry[source].titleField;
        return [
          {
            id: DELETE_COLUMN,
            header: () => <T id="shared.data-table.column.delete">Delete</T>,
            enableSorting: false,
            cell: ({ row }) => (
              <DataTableRowDelete row={row.original} name={String((row.original as Record<string, unknown>)[titleField] ?? "")} />
            ),
            meta: { width: config.width, header: config.header, align: config.align, exportable: false, opensRecord: true },
          },
        ];
      }
      const def = fieldDef(source, config.key);
      const existing = columns.find((column) => columnKey(column) === config.key);
      if (existing) return [withColumnSettings({ ...existing, ...(def ? { enableSorting: Boolean(def.sortable) } : {}) }, config)];
      if (!def) return [];
      return [withColumnSettings(registryColumn<Row>(source, def), config)];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- configKey stands for layout.columns.
  }, [columns, configKey, target, canDelete]);
  const sized = shown.map((column) => {
    const width = layout.personalWidths[columnKey(column)];
    return width ? { ...column, meta: { ...column.meta, width } } : column;
  });
  return layout.deleted || layout.hidden ? null : <>{layout.wrap(children(sized, layout.editor, layout.resize, { pageSize: layout.pageSize, headerHidden: layout.headerHidden, saved: layout.custom, columnHeader: layout.columnHeader }))}</>;
}
