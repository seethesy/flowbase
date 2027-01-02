import type { ReactNode } from "react";
import {
  columnFilteringFeature, columnVisibilityFeature, createFilteredRowModel, createPaginatedRowModel, createSortedRowModel,
  globalFilteringFeature, rowPaginationFeature, rowSortingFeature, sortFn_alphanumeric, sortFn_basic, sortFn_datetime, sortFn_text, tableFeatures,
  type CellData, type RowData, type TableFeatures,
  type Cell as TableCell, type Column as TableColumn, type ColumnDef as TableColumnDef, type ColumnMeta as TableColumnMeta, type Table as TableOf,
} from "@tanstack/react-table";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";
import type { SourceKey } from "../../../shared/fields/types";
import type { FieldGroup } from "../../../shared/visibility";
import type { CsvValue } from "../../services/csv";

// What the app's tables can do: sort, search, page and hide columns. Only what is
// listed here is in the bundle, and a column names its `sortFn` by a key of
// `sortFns`. A column that names none gets one picked from its values out of these
// four, so all four stay.
export const features = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  rowSortingFeature,
  rowPaginationFeature,
  columnVisibilityFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic, datetime: sortFn_datetime, text: sortFn_text },
});

// The same for a table built outside a component (an export's), which keeps its own
// state; in a component the library's hook adds this part.
export const headlessFeatures = tableFeatures({ ...features, coreReactivityFeature: storeReactivityBindings() });

// The table library's types with these features filled in. Lists take ColumnDef
// from here, not from the library.
type Features = typeof features;
export type ColumnDef<Row extends RowData, Value = unknown> = TableColumnDef<Features, Row, Value>;
export type Column<Row extends RowData, Value = unknown> = TableColumn<Features, Row, Value>;
export type Cell<Row extends RowData, Value = unknown> = TableCell<Features, Row, Value>;
export type ColumnMeta<Row extends RowData, Value = unknown> = TableColumnMeta<Features, Row, Value>;
export type Table<Row extends RowData> = TableOf<Features, Row>;
export type { RowData };

// List export. A column's CSV value is its accessor's value unless meta.csv
// gives a plainer one. A column holding a field group (shared/visibility.ts) is left
// out of the file for anyone who may not see that group; meta.exportable: false
// leaves a column out for everyone (e.g. selection checkboxes).
declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- a merged interface repeats every type parameter of the library's, used or not.
  interface ColumnMeta<in out TFeatures extends TableFeatures, in out TData extends RowData, TValue extends CellData = CellData> {
    csv?: (row: TData, value: TValue) => CsvValue;
    fieldGroup?: FieldGroup;
    exportable?: boolean;
    // A saved column width in pixels.
    width?: number;
    // Numbers are right-aligned. A column is numeric when it says so,
    // edits a number, or its first value is a number.
    numeric?: boolean;
    // Only explicitly declared, persisted fields can be edited.
    // "datetime": a date and a time in one cell, edited together;
    // the value is "YYYY-MM-DDTHH:MM", or just the date when there's no time.
    edit?: "text" | "number" | "date" | "time" | "datetime" | "select" | "none";
    editOptions?: { value: string; label: string }[] | ((row: TData) => { value: string; label: string }[]);
    editValue?: (row: TData) => string;
    // What the cell shows until it is edited, when that differs from
    // the option label (Bar container shows its size too).
    editDisplay?: (row: TData) => ReactNode;
    editCreate?: (row: TData, name: string) => Promise<string | void>;
    editMultiple?: boolean;
    canEdit?: (row: TData) => boolean;
    onEdit?: (row: TData, value: string) => Promise<void>;
    // The cell already links to the record, so a first column isn't
    // wrapped in the table's open button.
    opensRecord?: boolean;
    // Left out of the table until an Admin adds it in live edit's
    // Columns (a table with codePicker in layoutTables).
    defaultHidden?: boolean;
    // The registry field a code column shows; the column is left out
    // where the Admin made that field unavailable (Company settings › Setup › Events › Fields).
    field?: { source: SourceKey; key: string };
    // The Admin's header for the column (shown and exported in place
    // of the default), its alignment and its long text (wrap, or one line cut
    // with "…" and the full text on hover).
    header?: string;
    align?: "left" | "right";
    longText?: "wrap" | "cut";
    // The wording key of a header given as text, when it isn't
    // <copyKey>.column.<header> (a Table organizer's field labels).
    headerCopyId?: string;
    // The column takes the table's spare width and cuts its text
    // with "…", so the table fits its card (table-fit); columns added past
    // the card's width scroll inside it.
    grow?: boolean;
  }
}
