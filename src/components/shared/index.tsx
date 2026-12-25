import { TimeInput } from "./time-input";
import { LayoutHeader, useLayoutBlockId } from "../../app/live-edit/layout-deletion";
import { CardParts, FilterRow, LayoutRow, splitHeadingActions, useInPartsCard } from "../../app/live-edit/layout-row";
import { isValidElement } from "react";
import { Dropdown } from "../ui/Dropdown";
import { CardPlaceholder, LinesPlaceholder, PlaceholderBody, PlaceholderPhoneCards, PlaceholderRegion, PlaceholderStatus, TableRefreshBar, placeholderRowCount, placeholderRowHeight, rememberRowCount, useLoadingHold, type CardPlaceholderVariant } from "./loading";
import { EmptyState, type EmptyAction } from "./empty-state";
import { createContext, Fragment, lazy, Suspense, useContext, useId, useMemo, useState, useRef, useEffect, useLayoutEffect, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import * as Dialog from "@radix-ui/react-dialog";
import { discardChanges, ignoreActionBar } from "./dialog";
import { screenScale } from "./screen-scale";
import {
  Search,
  X,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  ArrowUpRight,
  Download,
  Info,
  Check,
  type LucideIcon,
} from "lucide-react";
import {
  createTable,
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  getFilteredRowModel,
  flexRender,
  type Cell,
  type Column,
  type ColumnDef,
  type ColumnMeta,
  type RowData,
  type SortingState,
  type Table,
} from "@tanstack/react-table";
import { Button } from "../ui/button";
import { usePageSize } from "./page-size";
import { TablePager } from "./table-pager";
import { useTableSelection, type SelectionOptions } from "./table-selection-ui";
export { useTableSelection, MAX_BULK_DELETE, type DeleteResult, type SelectionOptions } from "./table-selection-ui";
export { SelectionAction, SelectionBar, SelectionDropdown, SelectionMenu } from "./selection-bar";
import { DateTimeCell } from "./date-time-cell";
import { fromRowControl, rowOpenProps } from "./row-open";
import { RowNavigator, rowLinkProps } from "./row-link";
import { useBackState } from "../../app/back-state";
import { Link } from "react-router-dom";
import type { Navigate } from "../../app/use-navigate";
export { DateTimeCell, DueCell, dateTimeSortKey, instantLabels, instantParts, isOverdue } from "./date-time-cell";
export { AutoGrowTextarea, autoGrowHeight } from "./auto-grow-textarea";
export { SaveOnBlur } from "./save-on-blur";
export { InsideRecordLink, RecordBubble, recordHref, recordKindOf, recordKinds, type RecordKind } from "./record-bubble";
export { fromRowControl, rowOpenProps, ROW_CONTROLS } from "./row-open";
import { ErrorText } from "./error-text";
import { playSound, useErrorSound } from "../../app/sounds";
import { finishCreate, isCreated, useJustCreated } from "./created";
export { ADDED_CHECK_MS, CREATED_GLOW_MS, announceCreated, created, finishCreate, isCreated, markCreated, useJustCreated, type Created } from "./created";
export { ListLimit } from "./list-limit";
export { ToastHost, showToast, dismissToast, TOAST_MS, type ToastMessage } from "./toast";
export { ErrorText };
import { AddFormScope, HintTip, useInAddForm } from "./add-form";
export { AddField, AddFormScope, HintTip, MissingBanner, OptionalGroup, PickedBubble, RequiredGroup, RequiredStatus, RequiredTag, useInAddForm, useRequiredFields } from "./add-form";
export { NoAccess, RecordLoadError } from "./no-access";
export { InfoItem, UnsavedLeaveGuard } from "./record-edit";
export { EmailText } from "./email-text";
export { UploadDropZone, UploadField } from "./upload-drop-zone";
import { Dialog as AppDialog } from "./dialog";
export { Dialog as AppDialog, confirmDialog, discardChanges, type ConfirmOptions, type DialogSize, type DialogTone } from "./dialog";
import { canSeeField, type FieldGroup } from "../../../shared/visibility";
import type { Actor } from "../../../shared/access";
import type { UsageControl } from "../../../shared/app-usage";
import { usePermissions } from "../../app/permissions";
import {
  csvDate,
  csvFileName,
  downloadCsv,
  toCsv,
  type CsvValue,
} from "../../services/csv";
import { LabelT, Plural, T, useCopy } from "../../app/copy";
import { roleLabel } from "../../services/users";
import { copySlug } from "../../../shared/copy";
import { usePageLayoutContext } from "../../app/live-edit/layout-context";
import { CardTitleContext } from "../../app/live-edit/card-title-context";
import { TableCardHead, TableSearchContext, TableTitled } from "../../app/live-edit/table-title";
import { foldText, TABLE_SEARCH_DELAY_MS, TABLE_SEARCH_MIN_ROWS, textMatches, valueText } from "./table-search";
export { TABLE_SEARCH_MIN_ROWS } from "./table-search";
import { cardCanFold, layoutTables, tableConfigOf } from "../../../shared/layout";
import { filterRows } from "../../../shared/table-filters";
import { LayoutFilterBar, setPickedFor, useFiltersOff, useTableFilterValues } from "../table-filters";
import { clearTableFilters, FilterRowEnd, TableActions, useTableFiltering, type FilterState } from "../filter-row";
import { fieldAvailable } from "../../../shared/field-availability";
import { useTableWidths } from "./table-widths";
import { usePhone } from "./use-phone";
export { usePhone, PHONE_QUERY } from "./use-phone";
import type { SourceKey } from "../../../shared/fields/types";
import { BlockFoldClaimContext, BlockFoldConfigContext, BlockFoldContext, FoldAllContext, HostPageFoldsContext, SectionFoldContext, useCardFold } from "./card-fold";
import { InsideRecordLink } from "./record-bubble";
import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import { CellBody, InfoTip, TableScroll } from "./table-scroll";
export { cellContent, CellBody, InfoTip, TableScroll } from "./table-scroll";
export { Button };

// List export. A column's CSV value is its accessor's value unless meta.csv
// gives a plainer one. A column holding a field group (shared/visibility.ts) is left
// out of the file for anyone who may not see that group; meta.exportable: false
// leaves a column out for everyone (e.g. selection checkboxes).
declare module "@tanstack/react-table" {
  interface ColumnMeta<TData extends RowData, TValue> {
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
    // where the Admin made that field unavailable (Company settings › Fields).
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

// The inline editor behind an editable table cell. Exported for lists
// that edit fields in place outside a DataTable, such as All tasks;
// label names the field: the button's title, and the open editor's accessible
// name (kept off the button so it doesn't clash with a filter of the same name).
export function EditableCell<Row>({
  value, row, edit, options, save, create, multiple, label, displayText,
}: {
  value: unknown;
  row: Row;
  edit: "text" | "number" | "date" | "time" | "datetime" | "select";
  options?: { value: string; label: string }[];
  save: (row: Row, value: string) => Promise<void>;
  create?: (row: Row, name: string) => Promise<string | void>;
  multiple?: boolean;
  label?: string;
  displayText?: ReactNode;
}) {
  const shown = value == null ? "" : String(value);
  const [display, setDisplay] = useState(shown);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(shown);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancelled = useRef(false);
  // While the cell is open, a refresh that brings a new value for the row
  // leaves the typed text alone: the fresh value waits until the edit ends,
  // and the save goes with the row as it was when editing started, so a
  // change saved meanwhile by someone else meets the stale-save check.
  const editingRef = useRef(false);
  editingRef.current = editing;
  const startRow = useRef(row);
  const startShown = useRef(shown);
  useEffect(() => { if (!editingRef.current) { setDisplay(shown); setDraft(shown); } }, [shown]);
  const open = () => { cancelled.current = false; startRow.current = row; startShown.current = shown; editingRef.current = true; setEditing(true); };
  // Ends the edit without saving; a value that arrived meanwhile shows now.
  const finish = () => {
    editingRef.current = false;
    setEditing(false);
    if (shown !== startShown.current) { setDisplay(shown); setDraft(shown); }
  };
  const close = () => { finish(); setDraft(shown); };
  const commit = async (next = draft) => {
    if (cancelled.current || busy) return;
    if (next === display) return finish();
    editingRef.current = false;
    setEditing(false);
    setBusy(true);
    setError("");
    setDisplay(next);
    try { await save(startRow.current, next); }
    catch (cause) { setDisplay(shown); setDraft(shown); setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  // An empty choice reads "—", never its "None" option.
  // Dates and times in the shared format.
  const shownText = displayText !== undefined && display === shown ? displayText : edit === "select" ? multiple
    ? display.split(",").filter(Boolean).map((part) => options?.find((option) => option.value === part)?.label ?? part).join(", ")
    : display === "" ? "" : options?.find((option) => option.value === display)?.label
    : edit === "date" ? formatBusinessDate(display) : edit === "time" ? formatBusinessTime(display.slice(0, 5)) : display;
  const [datePart = "", timePart = ""] = (edit === "datetime" ? draft : "").split("T");
  if (!editing) return <>
    <button className="table-edit-trigger" type="button" disabled={busy} onClick={open}
      title={label}>
      {edit === "datetime" && !(displayText !== undefined && display === shown)
        ? <DateTimeCell date={display.split("T")[0]} time={display.split("T")[1]} />
        : shownText || "—"}
    </button>
    {error && <span className="table-edit-error" role="alert">{error}</span>}
  </>;
  if (edit === "select" && multiple) return <div className="table-edit-multiple">
    <Dropdown multiple checkboxes searchable autoFocus openOnMount value={draft ? draft.split(",") : []} variant="field" aria-label={label}
      options={options ?? []} onValueChange={(next) => setDraft(next.join(","))} />
    <button type="button" onClick={() => void commit()}><T id="shared.data-table.save">Save</T></button>
    <button type="button" onClick={close}><T id="shared.data-table.cancel">Cancel</T></button>
  </div>;
  if (edit === "select") return <Dropdown
    autoFocus openOnMount value={draft} variant="field" options={options ?? []} aria-label={label}
    creatable={create ? { onCreate: (name) => create(row, name) } : undefined}
    onValueChange={(next) => { setDraft(next); void commit(next); }}
    onOpenChange={(isOpen) => { if (!isOpen && editingRef.current) close(); }}
  />;
  // Both parts of a date and time: saved once focus leaves them.
  if (edit === "datetime") {
    const join = (date: string, time: string) => (date && time ? `${date}T${time}` : date);
    const keys = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") { cancelled.current = true; close(); }
      if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
    };
    return <span className="table-edit-datetime"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) void commit(); }}>
      <input className="table-edit-input" autoFocus type="date" value={datePart} aria-label={label ? `${label} Date` : "Date"}
        onChange={(event) => setDraft(join(event.target.value, timePart))} onKeyDown={keys} />
      <TimeInput className="table-edit-input" value={timePart} aria-label={label ? `${label} Time` : "Time"}
        onChange={(event) => setDraft(join(datePart, event.target.value))} onKeyDown={keys} />
    </span>;
  }
  return <input
    className="table-edit-input" autoFocus type={edit} value={draft} aria-label={label}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => void commit()}
    onKeyDown={(event) => {
      if (event.key === "Escape") { cancelled.current = true; close(); }
      if (event.key === "Enter") { event.currentTarget.blur(); }
    }}
  />;
}
// The header row and every filtered row in the current sort order, not just the
// page on screen.
function tableCsv<T>(table: Table<T>, actor: Actor | null): string {
  // A renamed column exports under its new header.
  const headerOf = (column: Column<T, unknown>) => column.columnDef.meta?.header ?? column.columnDef.header;
  const columns = table.getVisibleLeafColumns().filter((column) => {
    const { meta } = column.columnDef;
    if (typeof headerOf(column) !== "string" || meta?.exportable === false) return false;
    if (!column.accessorFn && !meta?.csv) return false;
    return (
      !meta?.fieldGroup ||
      (actor !== null && canSeeField(actor, meta.fieldGroup))
    );
  });
  return toCsv(
    columns.map((column) => headerOf(column) as string),
    table
      .getPrePaginationRowModel()
      .rows.map((row) =>
        columns.map((column) =>
          csvDate(column.columnDef.meta?.csv
            ? column.columnDef.meta.csv(row.original, row.getValue(column.id))
            : (row.getValue(column.id) as CsvValue)),
        ),
      ),
  );
}
// The CSV of rows the table doesn't hold (every page of a paged list),
// with the table's columns and current sort, through a headless copy of it.
function rowsCsv<T>(
  table: Table<T>,
  rows: T[],
  actor: Actor | null,
): string {
  const full = createTable<T>({
    data: rows,
    columns: table.options.columns,
    state: {},
    onStateChange: () => {},
    renderFallbackValue: null,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  full.setOptions((options) => ({
    ...options,
    state: {
      ...full.initialState,
      sorting: table.getState().sorting,
      columnVisibility: table.getState().columnVisibility,
    },
  }));
  return tableCsv(full, actor);
}
export function StatusBadge({ status }: { status: string }) {
  const tone = ["Active", "Signed", "In Stock", "Received"].includes(status)
    ? "success"
    : ["Low Stock", "Negotiating", "Ordered"].includes(status)
      ? "warning"
      : ["Lost", "Out of Stock", "Inactive"].includes(status)
        ? "error"
        : status === "Sent"
          ? "info"
          : "neutral";
  // A status is the shared colored bubble.
  return <span className={`status-pill status-pill--${tone}`}>{status}</span>;
}
export function SearchInput({
  value,
  onChange,
  placeholder,
  copyId,
  clearOnEscape = false,
  autoFocus = false,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  // From useCopy; copyId is its key, so the admin can edit it.
  placeholder?: string;
  copyId?: string;
  // Esc empties the box (a table's Search box).
  clearOnEscape?: boolean;
  // Takes the focus when the FloatingPopover it is in opens.
  autoFocus?: boolean;
  className?: string;
}) {
  const fallback = useCopy("shared.search-input.placeholder", "Search records…");
  if (placeholder === undefined) {
    placeholder = fallback;
    copyId = "shared.search-input.placeholder";
  }
  return (
    <div className={["search-input", className].filter(Boolean).join(" ")}>
      <Search size={16} />
      <input
        aria-label={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={clearOnEscape ? (event) => {
          if (event.key !== "Escape" || !value) return;
          event.preventDefault();
          event.stopPropagation();
          onChange("");
        } : undefined}
        placeholder={placeholder}
        data-copy-id={copyId}
        data-autofocus={autoFocus || undefined}
      />
      {value && (
        <button aria-label="Clear Search" onClick={() => onChange("")}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}
// Its name in live edit's Parts list and toolbar (layout-row.tsx).
SearchInput.partName = "Search Box";
// Every filter in it is a <FilterItem>, which the Admin can hide, move and
// delete in live edit; one off the bar goes back to its default in `state`.
// `table`: the layout key of the table it filters, so the Admin can also add
// filters on the table's fields.
// Without a table, its children are row items the Admin can move,
// style and delete, keyed by the block it sits in.
// The bar is a Table organizer's filter row, inside its organizer:
// the filters, then Clear (greyed when nothing is set; `state` is what it
// resets; `clear` false: no Clear and no saved views), then the table's actions on the right: Saved views (per table, of
// `state`), the page's own `actions`, and the Columns editor and Export CSV of
// the DataTable whose key is `actionsOf` (default `table`).
export function FilterBar({
  table,
  children,
  state,
  clear = true,
  actionsOf,
  views = true,
  actions,
  twoRows = false,
}: {
  table?: string;
  children: ReactNode;
  state?: FilterState;
  clear?: boolean;
  actionsOf?: string;
  views?: boolean;
  actions?: ReactNode;
  // The filters, the count and Clear (only once a filter is set) on
  // the first row; Saved views, the table's actions and then `actions` (the
  // page's main button) at the right of the second.
  twoRows?: boolean;
}) {
  const blockId = useLayoutBlockId();
  const rowKey = blockId ? `${blockId}.filters` : undefined;
  useFiltersOff(state, children, { table, rowKey });
  const bar = table
    ? <LayoutFilterBar table={table}>{children}</LayoutFilterBar>
    : rowKey ? <FilterRow rowKey={rowKey}>{children}</FilterRow> : <div className="filter-bar">{children}</div>;
  const key = actionsOf ?? table;
  return (
    // data-block: the organizer (page block) it sits in, for the organizer check.
    <div className={twoRows ? "filter-row filter-row--two-rows" : "filter-row"} data-filter-row={key} data-block={blockId ?? undefined}>
      {bar}
      <FilterRowEnd table={key} picks={table} state={clear ? state : undefined} views={views} actions={actions} twoRows={twoRows} />
    </div>
  );
}
export function Select({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  label: string;
}) {
  return (
    <Dropdown
      variant="filter"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">All {label.toLowerCase()}</option>
      {options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </Dropdown>
  );
}
export { PageHeader } from "../../app/live-edit/page-header";
export { EmptyState, type EmptyAction };
// What an empty table says while no filter or search is set: what
// it holds (one line), its icon and how to add the first one.
export type TableEmpty = { title: ReactNode; icon?: LucideIcon; action?: EmptyAction };
// A part of a screen loading for the first time, when it has no more
// specific shape (shared/loading.tsx): a card's lines, or with `compact` two
// short lines for a small part. Tables, record pages and forms use
// TablePlaceholder (or DataTable's `loading`), RecordPlaceholder and
// FormPlaceholder.
export function LoadingSkeleton({ label, compact, variant }: { label?: ReactNode; compact?: boolean; variant?: CardPlaceholderVariant } = {}) {
  return compact ? <LinesPlaceholder label={label} /> : <CardPlaceholder label={label} variant={variant} />;
}
export {
  LoadingIndicator, TableRefreshBar, TopLoadingBar, useDelayedFlag, useLoadingHold, LOADING_DELAY_MS, PLACEHOLDER_MIN_MS,
  PlaceholderBar, PlaceholderRegion, TablePlaceholder, CardPlaceholder, FormPlaceholder, LinesPlaceholder,
  type CardPlaceholderVariant,
} from "./loading";
export { RecordPlaceholder, placeholderCardsOf, type RecordPlaceholderCard } from "./record-placeholder";
// A column header given as text is editable like any other built-in string.
// A header the Admin renamed shows as written (it is the Admin's own
// wording); headerCopyId names a header's wording key.
function headerText(header: unknown, copyKey: string, meta?: ColumnMeta<unknown, unknown>): ReactNode | null {
  if (meta?.header) return meta.header;
  if (typeof header !== "string" || !/[A-Za-z]/.test(header)) return null;
  return <T id={meta?.headerCopyId ?? `${copyKey}.column.${copySlug(header)}`}>{header}</T>;
}
// The full text of a cut cell, for its tooltip: its CSV text, as
// Export writes it.
function cellTitle<Row>(cell: Cell<Row, unknown>): string | undefined {
  const meta = cell.column.columnDef.meta;
  if (meta?.longText !== "cut") return undefined;
  const value = cell.getValue();
  const text = meta.csv ? meta.csv(cell.row.original, value) : value;
  return typeof text === "string" || typeof text === "number" ? String(text) : undefined;
}
// A cut column's cell holds its content in one line at the column's
// width (a table cell itself ignores a max width).
function CellCut({ cut, children }: { cut: boolean; children: ReactNode }) {
  return cut ? <div className="cell-cut">{children}</div> : <>{children}</>;
}
// A column's alignment: the Admin's, else numbers on the right.
const alignOf = (meta: ColumnMeta<unknown, unknown> | undefined, numeric: boolean) => meta?.align ?? (numeric ? "right" : undefined);
export type TableSelection<Row> = SelectionOptions & { rowId: (row: Row) => string };
// Saved columns and the Columns editor load only on a page that has
// a saved column set for this table or is in edit mode.
const LayoutColumns = lazy(() => import("../layout-table"));

type DataTableProps<Row> = {
  data: Row[];
  columns: ColumnDef<Row, unknown>[];
  onRow?: (record: Row) => void;
  // The page a row opens. Rows become links: a click opens the page,
  // Ctrl/Cmd-click or a middle-click opens it in a new tab, and Back returns to
  // the table with its sort and page kept. Wins over onRow.
  rowHref?: (record: Row) => string;
  label?: ReactNode;
  // Prefix of the column headers' text keys: <copyKey>.column.<header>.
  copyKey?: string;
  // The table's key in the page layout (layoutTables), when it
  // isn't copyKey: a page with several tables sharing one copyKey.
  tableKey?: string;
  // Shows "Export CSV"; the file is named after it, e.g. "ingredients".
  exportName?: string;
  // A paged list's every matching row (usePagedList's loadAll); the
  // export fetches them instead of writing only the rows loaded so far.
  exportAll?: (onProgress: (rows: number) => void) => Promise<Row[]>;
  // Excel-style row selection with the selection bar. Given only when the
  // table selects rows; Delete shows only when onDelete is given (the caller
  // passes it only to users who can edit the records).
  selection?: TableSelection<Row>;
  // Extra classes for a row, e.g. the task tables' overdue and done colors.
  rowClassName?: (row: Row) => string | undefined;
  // A row that opens in place. Given, each row's first cell says
  // whether it's open (aria-expanded), and an open row (one this returns
  // something for) has its content in a full-width row right below it. The
  // page toggles it from onRow.
  rowDetail?: (row: Row) => ReactNode;
  // A list paged from the API (usePagedList): the pager fetches the
  // next API page when a page needs rows not loaded yet, in place of Load more.
  paging?: TablePaging;
  // The first load: no rows yet. The table draws its header bar and column
  // headers with grey rows (as many as it last showed, else a page) after
  // LOADING_DELAY_MS, kept at least PLACEHOLDER_MIN_MS. A paged table takes
  // it from `paging`.
  loading?: boolean;
  // Loading again with these rows on screen (a usePagedList's or
  // useResource's `refreshing`): the rows dim under a thin bar. A paged table
  // takes it from `paging`.
  refreshing?: boolean;
  // A record page's own table: every row, no pager, so a
  // record's lines are never hidden on page 2.
  allRows?: boolean;
  // Rows per page when neither the person nor the Admin chose one (one of
  // PAGE_SIZES; else the usual default).
  pageSize?: number;
  // What an empty table says while nothing is filtered (a title, or
  // a title, a line and how to add the first one). With a filter or search set
  // it says no rows match instead.
  empty?: ReactNode | TableEmpty;
  // The first column stays in view while the table scrolls sideways
  // (the permission grid's look).
  stickyFirstColumn?: boolean;
  // The Search box in the table's header bar, on a table with more
  // than TABLE_SEARCH_MIN_ROWS rows. Left out, the table filters its own rows
  // over the shown columns' text. A paged table passes the box's
  // value and setter and sends the text to its list route, so the whole list
  // is searched, not just the rows loaded; it has no box without them. False on
  // a table whose page has its own search box.
  search?: TableSearch | false;
  // How to use the table (e.g. "Click a cell to edit it"), as an
  // info tip in its header bar, by its title.
  tip?: ReactNode;
  // On a phone (640px and under) the rows show as cards, each drawn
  // by this, in place of the table's columns. The card opens its record as
  // the row does; row selection is left to wider screens.
  phoneCard?: (row: Row) => ReactNode;
  // A Table organizer's table. Its columns and their settings come
  // from the organizer, not from a page layout's table settings, and it has
  // no header bar of its own (the organizer's title names it). In live edit
  // `onColumnResize` saves a width dragged at a header.
  organizer?: boolean;
  onColumnResize?: (key: string, width: number) => void;
  // In live edit, each header's content wrapped so a click on it
  // selects the column.
  columnHeader?: ColumnHeaderWrap;
};
export type ColumnHeaderWrap = (columnId: string, content: ReactNode) => ReactNode;
export type TableSearch = { value: string; onChange: (value: string) => void };
// `listKey` names the list (usePagedList's): the table starts again at page 1
// when it changes, and not when a refresh changes the rows of the same list.
// `automatic`: the list asks for its next rows itself until it has them all
// (useWholeList), and the table searches and filters what is in: it asks for
// nothing, exports once every row is in, and calls no search empty before then.
export type TablePaging = { hasMore: boolean; loadingMore: boolean; loadMore: () => void; refreshing?: boolean; loading?: boolean; listKey?: string; automatic?: boolean };
// A row's own Delete button: deletes through the table's selection
// onDelete, with the same Undo toast and Ctrl/Cmd+Z as the selection bar.
// Null outside a table, or when the table has no onDelete.
const TableRemoveContext = createContext<((ids: string[]) => Promise<void>) | null>(null);
export const useTableRemove = () => useContext(TableRemoveContext);
// The Delete column's trash button: a row's id for the table's own
// delete. Null outside a table that deletes rows (the viewer can't delete them).
const TableRowIdContext = createContext<((row: unknown) => string) | null>(null);
export const useTableRowId = () => useContext(TableRowIdContext);
// A table's code columns without those whose field is unavailable.
const availableColumns = <Row,>(columns: ColumnDef<Row, unknown>[]) =>
  columns.filter((column) => !column.meta?.field || fieldAvailable(column.meta.field.source, column.meta.field.key));
// The Search box's text, held by the table unless a paged list holds it,
// and the text the rows are filtered by once typing pauses.
function useTableSearch<Row>({ search, data, paging }: DataTableProps<Row>) {
  const [own, setOwn] = useState("");
  const server = search ? search : null;
  const value = server ? server.value : own;
  const onChange = server ? server.onChange : setOwn;
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (server) return;
    const timer = window.setTimeout(() => setQuery(foldText(own.trim())), TABLE_SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [own, server]);
  const placeholder = useCopy("shared.data-table.search.placeholder", "Search");
  // The box counts the rows before the search, so it stays while typing; a
  // paged list counts the whole list (more pages, or any search text).
  const shown = search !== false && (value !== "" || (server
    ? data.length > TABLE_SEARCH_MIN_ROWS || Boolean(paging?.hasMore)
    : (!paging || paging.automatic) && data.length > TABLE_SEARCH_MIN_ROWS));
  const box = shown ? (
    <SearchInput className="table-search" value={value} onChange={onChange} clearOnEscape
      placeholder={placeholder} copyId="shared.data-table.search.placeholder" />
  ) : null;
  return { box, query: server || !value ? "" : query, searching: value.trim() !== "", clear: () => onChange("") };
}
const isTableEmpty = (value: unknown): value is TableEmpty =>
  typeof value === "object" && value !== null && !isValidElement(value) && "title" in value;
// Nothing filtered, so the table says what belongs in it, never
// "Try adjusting your filters".
export function tableEmpty(empty: ReactNode | TableEmpty | undefined): TableEmpty {
  if (isTableEmpty(empty)) return empty;
  return { title: empty ?? <T id="shared.data-table.nothing-yet">Nothing here yet.</T> };
}
export function DataTable<Row>(input: DataTableProps<Row>) {
  const layout = usePageLayoutContext();
  const blockId = useLayoutBlockId();
  const tableKey = input.tableKey ?? input.copyKey ?? "shared.data-table";
  const search = useTableSearch(input);
  // The header bar holds the table's info tip, then its Search box.
  const bar = input.tip ? <>{<InfoTip>{input.tip}</InfoTip>}{search.box}</> : search.box;
  const personal = useTableWidths(tableKey);
  // The Admin's added filters, as this viewer set them. A table that
  // pages from the API also sends them (tableWhere), so this only narrows rows
  // it already has.
  const { actor } = usePermissions();
  const filterValues = useTableFilterValues(layout ? tableKey : undefined);
  const filtered = useTableFiltering(tableKey) || filterValues.length > 0;
  const filterSource = layoutTables[tableKey]?.source;
  // An empty table's Clear filters: the filter row's filters, the
  // Admin's added filters and the Search box.
  const clearFilters = () => {
    clearTableFilters(tableKey);
    if (filterValues.length) setPickedFor(tableKey, []);
    search.clear();
  };
  const props: DataTableProps<Row> = filterValues.length && filterSource
    ? { ...input, paging: input.paging?.automatic ? { ...input.paging, listKey: `${input.paging.listKey}|${JSON.stringify(filterValues)}` } : input.paging,
      data: filterRows(actor, filterSource, input.data as unknown as Record<string, unknown>[], filterValues) as unknown as Row[] }
    : input;
  // This block's own settings when several blocks hold the table.
  const saved = layout?.doc ? tableConfigOf(layout.doc, layout.pageKey, tableKey, blockId) : undefined;
  if (input.organizer || !layout || !(layout.editing || saved)) {
    // Columns a table leaves out by default until a column set is
    // saved, and columns of unavailable fields. A Table organizer's
    // widths are the organizer's, the same for everyone.
    const columns = availableColumns(props.columns).filter((column) => !column.meta?.defaultHidden).map((column) => {
      const key = column.id ?? (column as { accessorKey?: string }).accessorKey ?? "";
      const width = input.organizer ? undefined : personal.widths[key];
      return width ? { ...column, meta: { ...column.meta, width } } : column;
    });
    const onResize = input.organizer ? input.onColumnResize : layoutTables[tableKey] ? personal.resize : undefined;
    const view = <DataTableView {...props} tableKey={tableKey} columns={columns} onResize={onResize} defaultPageSize={props.pageSize}
      searchQuery={search.query} searching={search.searching} filtered={filtered} onClearFilters={clearFilters} />;
    // A page table's header bar, here too when nothing is saved.
    // The Search box sits in it, or in a bar of its own.
    return (
      <TableSearchContext.Provider value={bar}>
        {/* Outside a page layout (or in an organizer) the table has no named bar. */}
        <TableTitled tableKey={layout && !input.organizer ? tableKey : ""} config={undefined}>{view}</TableTitled>
      </TableSearchContext.Provider>
    );
  }
  return (
    <TableSearchContext.Provider value={bar}>
      <Suspense fallback={<LoadingSkeleton />}>
        <LayoutColumns copyKey={tableKey} columns={availableColumns(props.columns) as unknown as ColumnDef<unknown, unknown>[]}>
          {(columns, editor, resize, options) => (
            <DataTableView {...props} tableKey={tableKey} columns={columns as unknown as ColumnDef<Row, unknown>[]} editor={editor} onResize={resize}
              defaultPageSize={options?.pageSize ?? props.pageSize} headerHidden={options?.headerHidden} columnHeader={options?.columnHeader}
              searchQuery={search.query} searching={search.searching} filtered={filtered} onClearFilters={clearFilters} />
          )}
        </LayoutColumns>
      </Suspense>
    </TableSearchContext.Provider>
  );
}
// The drag handle on a column header: drag it, or
// focus it and press the arrow keys, to set the column's width in pixels.
export function ColumnResizeHandle({ label, onResize }: { label: string; onResize: (width: number) => void }) {
  // In layout px: the live-edit zoom draws the page scaled.
  const widthOf = (element: HTMLElement) => element.parentElement!.getBoundingClientRect().width / screenScale(element);
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      tabIndex={0}
      className="column-resize-handle"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startWidth = widthOf(event.currentTarget);
        const scale = screenScale(event.currentTarget);
        const move = (next: PointerEvent) => onResize(startWidth + (next.clientX - startX) / scale);
        const stop = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", stop);
          window.removeEventListener("pointercancel", stop);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", stop);
        window.addEventListener("pointercancel", stop);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        onResize(widthOf(event.currentTarget) + (event.key === "ArrowRight" ? 10 : -10));
      }}
    />
  );
}
// Each row's record id (the selection's, or the row's own `id`), or null when
// some row has none or two rows share one: the table then keys rows by position.
function recordIdsOf<Row>(data: Row[], rowId?: (row: Row) => string): string[] | null {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of data) {
    const id = rowId ? rowId(row) : (row as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || !id || seen.has(id)) return null;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}
function DataTableView<Row>({
  data,
  columns,
  onRow: onRowCallback,
  rowHref,
  selection,
  label = <T id="shared.data-table.records">records</T>,
  exportName,
  exportAll,
  copyKey = "shared.data-table",
  editor = null,
  onResize,
  rowClassName,
  rowDetail,
  tableKey = copyKey,
  paging,
  refreshing = paging?.refreshing ?? false,
  loading = paging?.loading ?? false,
  allRows = false,
  defaultPageSize,
  headerHidden = false,
  empty,
  stickyFirstColumn = false,
  searchQuery = "",
  searching = false,
  filtered = false,
  onClearFilters,
  phoneCard,
  columnHeader,
}: DataTableProps<Row> & {
  editor?: ReactNode;
  // What the rows are filtered by (folded, foldText), and whether
  // the Search box holds any text (a paged list's search, too).
  searchQuery?: string;
  searching?: boolean;
  // A filter is set on the table (its filter row's or the Admin's).
  filtered?: boolean;
  // Clears the table's filters and its Search box.
  onClearFilters?: () => void;
  // A drag handle on each header sets that column's width.
  onResize?: (key: string, width: number) => void;
  // The Admin's rows per page default (a person's own choice wins)
  // and the header row hidden (still read by screen readers).
  defaultPageSize?: number;
  headerHidden?: boolean;
}) {
  const { actor } = usePermissions();
  const headerId = useId();
  const cards = usePhone() && phoneCard ? phoneCard : null;
  // A table whose rows open pages keeps its sort and page for Back.
  const backName = rowHref ? `table.${tableKey}` : null;
  const [sorting, setSorting] = useBackState<SortingState>(backName && `${backName}.sort`, []);
  const navigator = useRef<Navigate | null>(null);
  const onRow = rowHref ? (row: Row) => navigator.current?.(rowHref(row)) : onRowCallback;
  // Rows fetched so far while an export runs; null when none is running.
  const [exporting, setExporting] = useState<number | null>(null);
  const [exportError, setExportError] = useState("");
  // No Open column; the row (a plain cell, or the first cell when it
  // isn't an inline editor) opens it.
  const renderedColumns: ColumnDef<Row, unknown>[] = columns.map((column) => ({ ...column, meta: { ...column.meta, edit: column.meta?.edit ?? "none" } }));
  // Rows per page, remembered per person and table.
  const [chosenSize, setPageSize] = usePageSize(tableKey, false, defaultPageSize);
  const pageSize = allRows ? Math.max(1, data.length) : chosenSize;
  const [pageIndex, setPageIndex] = useBackState(backName && `${backName}.page`, 0);
  // A row matches when a shown column's text (its CSV text when it
  // has one, as Export writes it) holds what was typed.
  const columnById = new Map(renderedColumns.map((column) => [column.id ?? (column as { accessorKey?: string }).accessorKey ?? "", column]));
  // Rows keyed by their record id, so a refresh that adds, removes or reorders
  // rows keeps each row's own state (an open cell editor, focus) on its record.
  const rowKey = selection?.rowId;
  const recordIds = useMemo(() => recordIdsOf(data, rowKey), [data, rowKey]);
  const table = useReactTable({
    data,
    columns: renderedColumns,
    getRowId: recordIds ? (_row, index) => recordIds[index] : undefined,
    state: { sorting, pagination: { pageIndex, pageSize }, globalFilter: searchQuery },
    getColumnCanGlobalFilter: (column: Column<Row, unknown>) => {
      const meta = column.columnDef.meta;
      if (!column.accessorFn && !meta?.csv) return false;
      return !meta?.fieldGroup || (actor !== null && canSeeField(actor, meta.fieldGroup));
    },
    globalFilterFn: (row, columnId, folded: string) => {
      const meta = columnById.get(columnId)?.meta;
      const value = row.getValue(columnId);
      return textMatches(valueText(csvDate((meta?.csv ? meta.csv(row.original, value) : value) as CsvValue)), folded);
    },
    getFilteredRowModel: getFilteredRowModel(),
    onSortingChange: (updater) => {
      setSorting(updater);
      setPageIndex(0);
    },
    onPaginationChange: (updater) => {
      const next = typeof updater === "function" ? updater({ pageIndex, pageSize }) : updater;
      setPageIndex(next.pageIndex);
    },
    // Rows appended by the next API page keep the viewer on their page.
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });
  // A new list (other filters, a search) starts again at page 1; more rows of
  // the same list, or a refresh that changes them, don't. A paged list names
  // its list; otherwise a different first record means a new list.
  const listMark: unknown = paging?.listKey ?? (data.length ? recordIds?.[0] ?? data[0] : undefined);
  const [shownList, setShownList] = useState(listMark);
  if (shownList !== listMark) {
    setShownList(listMark);
    // Rows arriving for a table that had none (loading) keep a page Back restored.
    if (shownList !== undefined && listMark !== undefined) setPageIndex(0);
  }
  const [shownQuery, setShownQuery] = useState(searchQuery);
  if (shownQuery !== searchQuery) {
    setShownQuery(searchQuery);
    setPageIndex(0);
  }
  // The rows the search keeps (all of them with no search): the pager and the
  // empty state follow them.
  const total = searchQuery ? table.getFilteredRowModel().rows.length : data.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // Next on the last loaded page fetches the next API page, then moves on.
  const [nextWanted, setNextWanted] = useState(false);
  const pageEnd = (pageIndex + 1) * pageSize;
  useEffect(() => {
    if (!paging?.hasMore || paging.loadingMore || paging.automatic) return;
    // The page shown needs rows not loaded yet, or Next asked for them.
    if (pageEnd > data.length || (nextWanted && pageIndex + 1 >= pageCount)) paging.loadMore();
  }, [paging, pageEnd, data.length, nextWanted, pageIndex, pageCount]);
  // No more rows come by themselves (an automatic list's failed portion waits
  // for Load More).
  const settled = paging?.automatic ? !paging.loadingMore : !paging?.hasMore && !paging?.loadingMore;
  useEffect(() => {
    if (!nextWanted) return;
    if (pageIndex + 1 < pageCount) {
      setPageIndex(pageIndex + 1);
      setNextWanted(false);
    } else if (settled) setNextWanted(false);
  }, [nextWanted, pageIndex, pageCount, settled]);
  // Fewer rows than before (a delete, a narrower filter): stay on a real page.
  if (pageIndex > pageCount - 1 && !paging?.hasMore) setPageIndex(pageCount - 1);
  const more = Boolean(paging?.hasMore);
  const arriving = more && Boolean(paging?.automatic);
  const pageRows = table.getRowModel().rows;
  // The first load's grey rows, held at least PLACEHOLDER_MIN_MS once shown;
  // the rows a load showed are how many the next first load draws.
  const placeholder = useLoadingHold(loading);
  const placeholderRows = placeholderRowCount(tableKey, pageSize);
  const tableRef = useRef<HTMLTableElement>(null);
  useEffect(() => {
    if (loading || placeholder) return;
    const body = tableRef.current?.tBodies[0];
    const count = body?.rows.length ?? 0;
    rememberRowCount(tableKey, pageRows.length, body && count ? body.offsetHeight / count : undefined);
  }, [loading, placeholder, tableKey, pageRows.length]);
  const fits = table.getVisibleLeafColumns().some((column) => column.columnDef.meta?.grow);
  const numericColumns = new Set(table.getVisibleLeafColumns().filter((column) => {
    const meta = column.columnDef.meta;
    if (meta?.numeric !== undefined) return meta.numeric;
    if (meta?.edit === "number") return true;
    return typeof pageRows.find((row) => row.getValue(column.id) != null)?.getValue(column.id) === "number";
  }).map((column) => column.id));
  const pageIds = selection ? pageRows.map((row) => selection.rowId(row.original)) : [];
  // A row this person just created drops in and glows (./created.ts).
  const justCreated = useJustCreated();
  const createdClass = (row: Row) => {
    if (!justCreated.size) return "";
    const id = selection ? selection.rowId(row) : (row as { id?: unknown }).id;
    return typeof id === "string" && justCreated.has(id) ? "table-row--created" : "";
  };
  const selecting = useTableSelection(selection && rowHref ? { ...selection, ctrlOpens: true } : selection, pageIds);
  const exportCsv = async (name: string) => {
    if (!exportAll) return downloadCsv(csvFileName(name), tableCsv(table, actor));
    setExportError("");
    setExporting(0);
    try {
      const rows = await exportAll((count) => setExporting(count));
      downloadCsv(csvFileName(name), rowsCsv(table, rows, actor));
    } catch (error) {
      // Nothing is downloaded when any page fails.
      setExportError(
        `Export failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setExporting(null);
    }
  };
  return (
    <div
      className={["table-card", selecting.dragging ? "is-selecting" : ""].filter(Boolean).join(" ")}
      tabIndex={selection ? 0 : undefined}
      onKeyDown={selecting.onKeyDown}
      aria-busy={refreshing || (placeholder && !cards) || undefined}
    >
      {refreshing && <TableRefreshBar />}
      {placeholder && !cards && <PlaceholderStatus />}
      {rowHref && <RowNavigator target={navigator} />}
      {/* the card's first line: its name, Search, then its actions
          (those in the table's filter row when it has one). */}
      <TableCardHead>
        {(exportName || editor) && (
          <TableActions table={tableKey} inline>
            {editor}
            <ErrorText message={exportError} />
            {exportName && <Button
              variant="outline"
              disabled={!data.length || exporting !== null || arriving}
              onClick={() => void exportCsv(exportName)}
            >
              <Download size={16} />
              {exporting === null
                ? <T id="shared.data-table.export-csv">Export CSV</T>
                : <Plural id="shared.data-table.exporting-rows" count={exporting} one="Exporting… {count} row" other="Exporting… {count} rows" />}
            </Button>}
          </TableActions>
        )}
      </TableCardHead>
      {selection && !cards && selecting.bar}
      <TableRemoveContext.Provider value={selection?.onDelete ? selecting.remove : null}>
      <TableRowIdContext.Provider value={selection?.onDelete ? (selection.rowId as (row: unknown) => string) : null}>
      {cards && placeholder ? (
        <PlaceholderRegion kind="table"><PlaceholderPhoneCards rows={placeholderRows} /></PlaceholderRegion>
      ) : cards ? (
        <ul className="table-phone-cards">
          {pageRows.map((row) => (
            <li key={row.id} tabIndex={onRow ? 0 : undefined}
              {...(rowHref ? rowLinkProps(rowHref(row.original), () => onRow?.(row.original))
                : onRow ? rowOpenProps(() => onRow(row.original)) : {})}
              className={["table-phone-card", onRow ? "table-row-openable" : "", rowClassName?.(row.original) ?? "", createdClass(row.original)].filter(Boolean).join(" ")}>
              {cards(row.original)}
            </li>
          )).flatMap((card, index) => {
            const detail = rowDetail?.(pageRows[index].original);
            return detail == null ? [card] : [card, <li key={`${pageRows[index].id}-detail`} className="table-phone-card-detail">{detail}</li>];
          })}
        </ul>
      ) : <TableScroll>
        <table ref={tableRef} className={[onResize && "table-with-resize", stickyFirstColumn && "table-sticky-first", fits && "table-fit"].filter(Boolean).join(" ") || undefined}>
          <thead className={headerHidden ? "sr-only" : undefined}>
            <tr>
              {table.getHeaderGroups()[0].headers.map((h) => {
                const meta = h.column.columnDef.meta;
                const label = headerText(h.column.columnDef.header, copyKey, meta as ColumnMeta<unknown, unknown> | undefined) ??
                  flexRender(h.column.columnDef.header, h.getContext());
                const content = h.column.getCanSort() ? (
                  <button onClick={h.column.getToggleSortingHandler()}>
                    <span id={`${headerId}-${h.index}`}>{label}</span>
                    <ArrowUpDown size={12} />
                    {h.column.getIsSorted() === "asc"
                      ? " ↑"
                      : h.column.getIsSorted() === "desc"
                        ? " ↓"
                        : ""}
                  </button>
                ) : (
                  <span id={`${headerId}-${h.index}`}>{label}</span>
                );
                return (
                  <th
                    key={h.id}
                    aria-labelledby={`${headerId}-${h.index}`}
                    style={meta?.width ? { width: meta.width, minWidth: meta.width } : undefined}
                    className={onResize ? "column-resizable" : undefined}
                    data-numeric={numericColumns.has(h.column.id) || undefined}
                    data-align={alignOf(meta as ColumnMeta<unknown, unknown> | undefined, numericColumns.has(h.column.id))}
                    data-actions={h.column.id === "actions" || undefined}
                    data-grow={meta?.grow || undefined}
                  >
                    {columnHeader ? columnHeader(h.column.id, content) : content}
                    {onResize && <ColumnResizeHandle
                      label={meta?.header ?? (typeof h.column.columnDef.header === "string" ? h.column.columnDef.header : h.column.id)}
                      onResize={(width) => onResize(h.column.id, width)}
                    />}
                  </th>
                );
              })}
            </tr>
          </thead>
          {placeholder ? <PlaceholderBody columns={Math.max(1, table.getVisibleLeafColumns().length)} rows={placeholderRows}
            height={placeholderRowHeight(tableKey)}
            editable={table.getVisibleLeafColumns().map((column) => Boolean(column.columnDef.meta?.edit && column.columnDef.meta.edit !== "none" && column.columnDef.meta.onEdit))} /> : <tbody {...selecting.bodyProps}>
            {pageRows.map((row, index) => {
              const detail = rowDetail?.(row.original);
              return <Fragment key={row.id}>
              <tr
                {...selecting.rowProps(index)}
                /* A click anywhere on the row opens it, except on a
                   control in a cell (or in a dropdown menu it opened). */
                {...(rowHref ? rowLinkProps(rowHref(row.original), () => onRow?.(row.original))
                  : onRow ? rowOpenProps(() => onRow(row.original)) : {})}
                className={[selecting.rowProps(index).className, onRow ? "table-row-openable" : "", rowClassName?.(row.original) ?? "", createdClass(row.original)].filter(Boolean).join(" ") || undefined}
              >
                {row.getVisibleCells().map((cell, i) => (
                  <td key={cell.id} data-numeric={numericColumns.has(cell.column.id) || undefined} data-actions={cell.column.id === "actions" || undefined}
                    data-grow={cell.column.columnDef.meta?.grow || undefined}
                    data-align={alignOf(cell.column.columnDef.meta as ColumnMeta<unknown, unknown> | undefined, numericColumns.has(cell.column.id))}
                    data-long-text={cell.column.columnDef.meta?.longText}
                    title={cellTitle(cell)}
                    style={cell.column.columnDef.meta?.longText && cell.column.columnDef.meta.width
                      ? { "--column-width": `${cell.column.columnDef.meta.width}px` } as CSSProperties : undefined}>
                    <CellCut cut={cell.column.columnDef.meta?.longText === "cut"}>
                    {cell.column.columnDef.meta?.edit && cell.column.columnDef.meta.edit !== "none" && cell.column.columnDef.meta.onEdit &&
                      (cell.column.columnDef.meta.canEdit?.(row.original) ?? true) ? (
                      <EditableCell
                        value={cell.column.columnDef.meta.editValue?.(row.original) ?? cell.getValue()} row={row.original}
                        edit={cell.column.columnDef.meta.edit}
                        options={typeof cell.column.columnDef.meta.editOptions === "function"
                          ? cell.column.columnDef.meta.editOptions(row.original)
                          : cell.column.columnDef.meta.editOptions}
                        save={cell.column.columnDef.meta.onEdit}
                        create={cell.column.columnDef.meta.editCreate}
                        multiple={cell.column.columnDef.meta.editMultiple}
                        displayText={cell.column.columnDef.meta.editDisplay?.(row.original)}
                      />
                    ) : i === 0 && rowHref && !cell.column.columnDef.meta?.opensRecord ? (
                      /* A real link, so the browser opens it in a new
                         tab on Ctrl/Cmd-click or a middle-click. */
                      <Link className="table-link" to={rowHref(row.original)}>
                        <InsideRecordLink><CellBody render={cell.column.columnDef.cell} context={cell.getContext()} /></InsideRecordLink>
                      </Link>
                    ) : i === 0 && onRow && !cell.column.columnDef.meta?.opensRecord ? (
                      /* With no Open column a first cell that isn't an
                         inline editor opens the record (so does a plain cell). */
                      <button
                        className="table-link"
                        aria-expanded={rowDetail ? detail != null : undefined}
                        onClick={(event) => { if (!fromRowControl(event)) onRow(row.original); }}
                      >
                        <InsideRecordLink><CellBody render={cell.column.columnDef.cell} context={cell.getContext()} /></InsideRecordLink>
                      </button>
                    ) : (
                      <CellBody render={cell.column.columnDef.cell} context={cell.getContext()} />
                    )}
                    </CellCut>
                  </td>
                ))}
              </tr>
              {detail != null && (
                <tr className="table-row-detail">
                  <td colSpan={row.getVisibleCells().length}>{detail}</td>
                </tr>
              )}
              </Fragment>;
            })}
          </tbody>}
        </table>
      </TableScroll>}
      </TableRowIdContext.Provider>
      </TableRemoveContext.Provider>
      {!placeholder && !total && !arriving && (searching || filtered
        ? <EmptyState icon={Search}
          title={<T id="shared.data-table.no-match" values={{ label }}>{"No {label} match these filters."}</T>}
          action={onClearFilters && { label: <T id="shared.data-table.clear-filters">Clear Filters</T>, onClick: onClearFilters }} />
        : <EmptyState {...tableEmpty(empty)} />)}
      {selecting.toast}
      {!allRows && <PagerPlace hidden={placeholder}><TablePager pageIndex={pageIndex} pageSize={pageSize} total={total} label={label}
        more={more} nextDisabled={nextWanted || (arriving && settled && pageIndex + 1 >= pageCount)} onPageSize={(size) => { setPageSize(size); setPageIndex(0); }}
        onPrevious={() => table.previousPage()}
        onNext={() => (table.getCanNextPage() ? table.nextPage() : setNextWanted(true))} /></PagerPlace>}
    </div>
  );
}
// The pager keeps its place, unseen, while the first load's grey rows show.
function PagerPlace({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return hidden ? <div className="placeholder-pager" aria-hidden="true">{children}</div> : <>{children}</>;
}
// A form's centered card sizes. md (560px) for most forms, lg
// (760px) for forms with two columns or tables, xl (960px) for imports with a
// drop zone and a review table.
export type FormCardSize = "md" | "lg" | "xl";

// A side drawer (record previews opened from a table row), or with `card` a
// form's centered card: the same head, scrolling body and pinned
// footer, centered over the dimmed page, at most 90% of the window high, and
// the whole screen on a phone. Esc, the ✕ and a click on the dimmed page close
// either; a card that was typed in asks first ("Discard your unsaved
// changes?"). Submitting its form counts as saved; `failed` (the save's error)
// makes the card ask again. Cancel and a successful save close at once.
// With `sheet` it is a phone sheet: "bottom" rises from the bottom
// of the screen with a grip in place of the ✕ (a swipe down on its head closes
// it, as Esc does); "full" takes the whole screen.
export function DetailDrawer({
  open,
  onClose,
  title,
  description,
  children,
  wide = false,
  footer,
  card,
  failed,
  sheet,
  titleHint,
  unsaved = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  // A note behind ⓘ beside the title (an add form has no line under it).
  titleHint?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  // The drawer's own footer (Cancel, then the primary button on the
  // right), pinned under the scrolling body.
  footer?: ReactNode;
  card?: FormCardSize;
  failed?: ReactNode;
  sheet?: "bottom" | "full";
  // The card holds work typing alone doesn't show (rows made by a paste).
  unsaved?: boolean;
}) {
  const previousFocus = useRef<HTMLElement | null>(
    document.activeElement as HTMLElement,
  );
  const content = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ pointer: number; from: number; by: number } | null>(null);
  const dirty = useRef(false);
  const dirtyAtSubmit = useRef(false);
  const asking = useRef(false);
  useEffect(() => {
    if (failed && dirtyAtSubmit.current) dirty.current = true;
  }, [failed]);
  const requestClose = () => {
    if (!card || !(dirty.current || unsaved)) return onClose();
    if (asking.current) return;
    asking.current = true;
    void discardChanges().then((discard) => {
      asking.current = false;
      if (discard) onClose();
    });
  };
  const typed = () => { dirty.current = true; };
  // A bottom sheet follows a finger dragging its head down, and closes when
  // let go far enough down; otherwise it springs back.
  const follow = (by: number) => { if (content.current) content.current.style.transform = by ? `translateY(${by}px)` : ""; };
  const swipeDown = sheet === "bottom" ? {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      swipe.current = { pointer: event.pointerId, from: event.clientY, by: 0 };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = swipe.current;
      if (!drag || drag.pointer !== event.pointerId) return;
      drag.by = Math.max(0, event.clientY - drag.from);
      follow(drag.by);
    },
    onPointerUp: () => {
      const by = swipe.current?.by ?? 0;
      swipe.current = null;
      follow(0);
      if (by > 72) requestClose();
    },
    onPointerCancel: () => { swipe.current = null; follow(0); },
  } : {};
  const kind = sheet ? `drawer drawer-sheet drawer-sheet--${sheet}` : card ? `drawer form-card form-card-${card}` : `drawer ${wide ? "wide" : ""}`;
  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && requestClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={card ? "dialog-overlay form-card-scrim" : "dialog-overlay"} />
        <Dialog.Content
          ref={content}
          onOpenAutoFocus={(event) => {
            // React autoFocus fields may focus before Radix emits this event.
            // Retain the render-time opener when focus is already in the drawer.
            if (
              !(event.target as HTMLElement).contains(document.activeElement)
            ) {
              previousFocus.current = document.activeElement as HTMLElement;
            }
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            previousFocus.current?.focus();
          }}
          onInteractOutside={ignoreActionBar}
          className={kind}
          {...(card ? {
            onInput: typed,
            onChange: typed,
            onSubmit: () => { dirtyAtSubmit.current = dirty.current; dirty.current = false; },
          } : {})}
          // A drawer that passes no description shows none.
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="drawer-head" {...swipeDown}>
            {sheet === "bottom" && <span className="drawer-sheet-grip" aria-hidden="true" />}
            <div>
              {titleHint
                ? <div className="drawer-title"><Dialog.Title>{title}</Dialog.Title><HintTip field={title}>{titleHint}</HintTip></div>
                : <Dialog.Title>{title}</Dialog.Title>}
              {description && <Dialog.Description>{description}</Dialog.Description>}
            </div>
            {sheet !== "bottom" && (
              <Button variant="ghost" size="icon" aria-label="Close Dialog" onClick={requestClose}>
                <X size={20} />
              </Button>
            )}
          </div>
          <div className="drawer-body">{children}</div>
          {footer && <div className="drawer-foot form-actions">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
// A drawer footer's contents: a note on the left, Cancel, then the
// primary button that submits the form `form` (its id). For DetailDrawer's
// `footer` when a drawer can't use FormDrawer.
// `added`: the record was just created, so the primary button shows a green
// check with "Added" (keeping its width) until the form closes.
export function DrawerFooter({ form, note, onCancel, cancelLabel, saveLabel, saveDisabled, added = false, usage }: {
  form: string;
  note?: ReactNode;
  onCancel: () => void;
  cancelLabel: ReactNode;
  saveLabel: ReactNode;
  saveDisabled?: boolean;
  added?: boolean;
  // The save button's recording name for App usage analytics.
  usage?: UsageControl;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    if (added && primary.current) setWidth(primary.current.getBoundingClientRect().width);
  }, [added]);
  return <>
    {note && <span className="form-actions__note">{note}</span>}
    <Button variant="outline" type="button" onClick={onCancel} disabled={added}>{cancelLabel}</Button>
    <Button ref={primary} type="submit" form={form} shortcut="save" disabled={saveDisabled && !added} aria-disabled={added || undefined} data-usage={usage}
      className={added ? "btn-added" : undefined} style={added && width ? { minWidth: width } : undefined}>
      {added ? <><Check size={16} strokeWidth={3} className="btn-added__check" /><T id="shared.form-drawer.added">Added</T></> : saveLabel}
    </Button>
  </>;
}
// How long after its onSubmit a form's save waits for an error to show
// before it plays the save sound.
const SAVE_SETTLE_MS = 60;
// A create/edit form, a centered card since the card, a form whose submit calls
// onSubmit with the form element, an error line above the fields, and Cancel /
// Save. `before` renders above the error line (e.g. a stale-save conflict).
// Every create drawer shares one footer, pinned to the drawer's
// bottom: an optional note on the left, then Cancel, then the primary button.
// The buttons sit outside the <form> and submit it through its id.
// `add` makes it an add form ("New <record>"): no line under the title, and
// its fields' hints sit behind ⓘ (./add-form.tsx).
export function FormDrawer({
  onClose,
  title,
  description,
  add = false,
  wide,
  size,
  onSubmit,
  error,
  before,
  saving,
  saveDisabled,
  saveLabel,
  cancelLabel,
  className,
  noValidate = true,
  footerNote,
  titleHint,
  usage,
  unsaved,
  onCancel = onClose,
  children,
}: {
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  add?: boolean;
  // A note behind ⓘ beside the title.
  titleHint?: ReactNode;
  // The card's width; `wide` is lg.
  wide?: boolean;
  size?: FormCardSize;
  onSubmit: (form: HTMLFormElement) => unknown;
  error?: ReactNode;
  before?: ReactNode;
  saving?: boolean;
  saveDisabled?: boolean;
  saveLabel: ReactNode;
  cancelLabel: ReactNode;
  className?: string;
  noValidate?: boolean;
  // A short line at the left of Cancel and Save (e.g. what is still required).
  footerNote?: ReactNode;
  // The save button's recording name for App usage analytics.
  usage?: UsageControl;
  // Work the form can't see by itself, asked about on ✕ and Esc (DetailDrawer).
  unsaved?: boolean;
  // Cancel, when it does more than close.
  onCancel?: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  // An add form whose onSubmit returns created(...): the check on the
  // button, then the form closes and the record is announced (./created.ts).
  const [added, setAdded] = useState(false);
  // While onSubmit runs, the button is disabled and a second press or Enter
  // does nothing, so one press saves once. The ref catches a second submit
  // that comes before the disabled button has rendered.
  const pending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  // A save that shows no error plays the save sound once the form has
  // settled (SAVE_SETTLE_MS); a failed one plays the error sound with its
  // error line.
  const shownError = useRef(error);
  shownError.current = error;
  const submit = async (form: HTMLFormElement) => {
    if (added || pending.current) return;
    pending.current = true;
    setSubmitting(true);
    try {
      const result = await onSubmit(form);
      if (isCreated(result)) finishCreate(result, setAdded);
      else window.setTimeout(() => {
        // Still open with an error, a missing-field banner, or (an add form)
        // nothing created: nothing was saved.
        const open = form.isConnected;
        if (shownError.current || (open && (add || form.querySelector("[role='alert']")))) return;
        playSound("save");
      }, SAVE_SETTLE_MS);
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  };
  return (
    <DetailDrawer open onClose={onClose} title={title} titleHint={titleHint} description={add ? undefined : description}
      card={size ?? (wide ? "lg" : "md")} failed={error} unsaved={unsaved}
      footer={<DrawerFooter form={formId} note={footerNote} onCancel={onCancel} cancelLabel={cancelLabel}
        saveLabel={saveLabel} saveDisabled={Boolean(saveDisabled || saving || submitting)} added={added} usage={usage} />}>
      <form
        id={formId}
        className={className}
        noValidate={noValidate}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(e.currentTarget);
        }}
      >
        {before}
        <ErrorText message={error} />
        {add ? <AddFormScope>{children}</AddFormScope> : children}
      </form>
    </DetailDrawer>
  );
}
// A destructive confirm: the centered Dialog, not a drawer. A confirm that
// goes through plays the delete sound, one that fails the error sound.
export function ConfirmationDialog({
  open,
  onClose,
  onConfirm,
  title,
  children,
  confirmLabel = <T id="shared.confirmation-dialog.confirm">Confirm</T>,
  cancelLabel = <T id="shared.confirmation-dialog.cancel">Cancel</T>,
  description,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: ReactNode;
  children: ReactNode;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  description?: ReactNode;
}) {
  const [error, setError] = useState("");
  useErrorSound(error);
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      tone="danger"
      size="sm"
      actions={<>
        <Button variant="outline" onClick={onClose}>
          {cancelLabel}
        </Button>
        <Button
          variant="destructive"
          ownSound
          onClick={async () => {
            try {
              await onConfirm();
              playSound("delete");
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          {confirmLabel}
        </Button>
      </>}
    >
      <p>{children}</p>
      {error && <p role="alert">{error}</p>}
    </AppDialog>
  );
}
export function FormField({
  label,
  children,
  hint,
}: {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
}) {
  // In an add form the hint sits behind ⓘ beside the label, outside the
  // <label> so the field's name stays the label alone.
  if (useInAddForm() && hint)
    return (
      <div className="form-field form-field--tipped">
        <label>
          <span>{label}</span>
          {children}
        </label>
        <HintTip field={label}>{hint}</HintTip>
      </div>
    );
  return (
    <label className="form-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Tabs({
  tabs,
  value,
  onChange,
  copyKey = "shared.tabs",
  sub = false,
  label,
}: {
  tabs: string[];
  value: string;
  onChange: (v: string) => void;
  // Prefix of the tab names' text keys: <copyKey>.tab.<name>.
  copyKey?: string;
  // A second row of tabs inside a tab's page (Company settings › Company's
  // Company, Defaults and SMS): smaller pills, their own ids and
  // panel (`sub-panel`).
  sub?: boolean;
  // The tab list's accessible name, when a page has two rows of tabs.
  label?: string;
}) {
  const prefix = sub ? "subtab" : "tab";
  return (
    <div className={sub ? "tabs tabs--sub" : "tabs"} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t}
          id={`${prefix}-${t}`}
          role="tab"
          aria-selected={value === t}
          aria-controls={sub ? "sub-panel" : "record-panel"}
          onClick={() => onChange(t)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              const next =
                tabs[
                  (tabs.indexOf(t) +
                    (e.key === "ArrowRight" ? 1 : tabs.length - 1)) %
                    tabs.length
                ];
              onChange(next);
              document.getElementById(`${prefix}-${next}`)?.focus();
            }
          }}
        >
          <T id={`${copyKey}.tab.${copySlug(t)}`}>{t}</T>
        </button>
      ))}
    </div>
  );
}
// A role (or user status) as screens show it, editable live.
export function RoleText({ role, id = "labels.role" }: { role: string; id?: string }) {
  return <LabelT id={id} value={role}>{roleLabel(role)}</LabelT>;
}

// A card with a title. `collapsible` adds the fold arrow at its top right:
// folded, only the title bar shows. `defaultOpen` is how it starts
// until the person folds or unfolds it, which this device then remembers.
// Inside <FoldableSections> both default to the group's.
export function FoldableSections({ defaultOpen, children }: { defaultOpen: boolean; children: ReactNode }) {
  return <SectionFoldContext.Provider value={{ defaultOpen }}>{children}</SectionFoldContext.Provider>;
}
export function Section({
  title,
  children,
  action,
  collapsible: collapsibleProp,
  defaultOpen: defaultOpenProp,
  titleAside,
  editing = false,
}: {
  title: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  // After the title in its heading, e.g. a count (Marketing › Overview's cards).
  titleAside?: ReactNode;
  // Its fields are boxes of the page's Edit: the card is outlined in green.
  editing?: boolean;
}) {
  const blockId = useLayoutBlockId();
  const titleProps = isValidElement<{ id?: string; children?: ReactNode }>(title) ? title.props : null;
  const label = typeof title === "string" ? title : typeof titleProps?.children === "string" ? titleProps.children : "Section";
  const headerKey = titleProps?.id ?? `${blockId ?? "section"}.${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "title"}`;
  const fold = useCardFolding({ label, cardKey: headerKey, collapsible: collapsibleProp, defaultOpen: defaultOpenProp });
  const { collapsible, folded, keepSpace, arrow } = fold;
  // The heading's buttons are row items. In a built-in
  // card of parts the Admin can move one into the card's body.
  const pageLayout = usePageLayoutContext();
  const inParts = useInPartsCard();
  const [headingAction, cardAction] = splitHeadingActions(action, pageLayout?.doc?.rows?.[`${headerKey}.actions`]?.items, inParts);
  const actions = headingAction ? <LayoutRow rowKey={`${headerKey}.actions`}>{headingAction}</LayoutRow> : null;
  return (
    <section className={folded && !keepSpace ? "panel panel--folded" : "panel"} data-editing={editing || undefined}>
      <LayoutHeader headerKey={headerKey} name={`${label} Header`}>
        <div className="section-heading"><h2>{title}{titleAside}</h2>{collapsible ? <span className="section-heading-actions">{actions}{arrow}</span> : actions}</div>
      </LayoutHeader>
      {/* a built-in card's parts are layout items.
          a table in it takes the heading as its name. */}
      <CardTitleContext.Provider value={label === "Section" && typeof title !== "string" ? "" : label}>
        <FoldBody fold={fold}><CardParts rowKey={`${headerKey}.parts`} lead={cardAction}>{children}</CardParts></FoldBody>
      </CardTitleContext.Provider>
    </section>
  );
}

// A Section's body is its own parts row, so a block's parts row
// leaves it whole.
Object.assign(Section, { ownsParts: true });
Object.assign(FoldableSections, { ownsParts: true });

type CardFolding = { collapsible: boolean; folded: boolean; keepSpace: boolean; bodyId: string; arrow: ReactNode };

// A card's folding: the arrow, its remembered state, Expand all /
// Collapse all and the page grid's folded rows.
// On a page grid the outermost card in a block (it gets the block's fold
// reporter) has the arrow when the Admin's setting on the block allows it,
// or, with no setting, when the page's cards fold (`cardCanFold`: every page
// but a single-row one). The setting also says how it starts, until the
// person folds or unfolds it. A card drawn on another page (a dashboard's)
// folds as that page's cards do. Off the grid the screen decides.
// `own`: the block's own fold (OrganizerFold), which folds only while no card
// inside has claimed the block.
export function useCardFolding({
  label,
  cardKey,
  collapsible: collapsibleProp,
  defaultOpen: defaultOpenProp,
  own,
}: {
  label: string;
  cardKey: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  own?: boolean;
}): CardFolding {
  const group = useContext(SectionFoldContext);
  const config = useContext(BlockFoldConfigContext);
  const reportFold = useContext(BlockFoldContext);
  const inBlock = reportFold !== null;
  const { actor } = usePermissions();
  const pageLayout = usePageLayoutContext();
  const pageKey = pageLayout?.pageKey ?? "page";
  const onHostPage = useContext(HostPageFoldsContext);
  const onGrid = cardCanFold(onHostPage ? undefined : pageLayout?.pageKey, config);
  const collapsible = own !== undefined ? own && onGrid : inBlock ? onGrid : config ? config.allowed : (collapsibleProp ?? group !== null);
  const defaultOpen = config ? config.start === "open" : (defaultOpenProp ?? group?.defaultOpen ?? true);
  // Live edit keeps the authored sizes whatever is folded: rows
  // grow to their content, so a folded card there keeps its body's
  // space, unseen, instead of collapsing.
  const keepSpace = Boolean(pageLayout?.editing);
  const [foldedState, toggle, setFolded] = useCardFold({
    userId: actor?.userId ?? null,
    pageKey,
    cardKey,
    defaultOpen,
    stamp: config?.stamp,
  });
  const folded = collapsible && foldedState;
  const bodyId = useId();
  const registerFold = useContext(FoldAllContext)?.register;
  useEffect(() => {
    if (!collapsible || !registerFold) return;
    registerFold(bodyId, { folded, set: setFolded });
    return () => registerFold(bodyId, null);
  }, [bodyId, collapsible, folded, registerFold, setFolded]);
  // Tell the page grid's block whether this card is folded. A layout
  // effect, so the block is marked folded before the browser lays out the
  // hidden body: otherwise the grid notes the shrunken card as its open height
  // and the row loses the space it keeps for its open neighbours.
  // This card takes its block's fold setting, so the block's own
  // fold (a Notes block's) stays out of the way.
  // So does any card that folds in a block, so the block draws no
  // fold head of its own.
  const claimFold = useContext(BlockFoldClaimContext);
  const claims = own === undefined && (Boolean(config) || inBlock);
  useLayoutEffect(() => {
    if (claims) claimFold?.();
  }, [claims, claimFold]);
  useLayoutEffect(() => {
    if (!collapsible || !reportFold) return;
    reportFold(bodyId, folded);
    return () => reportFold(bodyId, null);
  }, [bodyId, collapsible, folded, reportFold]);
  const foldLabel = useCopy("shared.section.fold", "Fold {title}", { title: label });
  const unfoldLabel = useCopy("shared.section.unfold", "Unfold {title}", { title: label });
  const arrow = collapsible ? (
    <button
      type="button"
      className="section-fold"
      aria-expanded={!folded}
      aria-controls={bodyId}
      aria-label={folded ? unfoldLabel : foldLabel}
      onClick={toggle}
    >
      {folded ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
    </button>
  ) : null;
  return { collapsible, folded, keepSpace, bodyId, arrow };
}

// A card's body: hidden while folded. Cards nested inside don't inherit the
// screen's or the block's fold settings.
export function FoldBody({ fold, children }: { fold: CardFolding; children: ReactNode }) {
  const { collapsible, folded, keepSpace, bodyId } = fold;
  return (
    <SectionFoldContext.Provider value={null}>
      <BlockFoldConfigContext.Provider value={null}>
        <BlockFoldClaimContext.Provider value={null}>
        <BlockFoldContext.Provider value={null}>
          {collapsible ? (
            <div id={bodyId} hidden={folded && !keepSpace} className={folded && keepSpace ? "section-body--folded" : undefined} aria-hidden={folded && keepSpace ? true : undefined}>
              {children}
            </div>
          ) : children}
        </BlockFoldContext.Provider>
        </BlockFoldClaimContext.Provider>
      </BlockFoldConfigContext.Provider>
    </SectionFoldContext.Provider>
  );
}
export function KpiCard({
  label,
  value,
  icon,
  comparison,
  tip,
  onClick,
}: {
  label: ReactNode;
  value: string | number;
  icon: ReactNode;
  comparison: ReactNode;
  // A short explanation of the number, shown on hover (and read by
  // screen readers) from a small info icon beside the label.
  tip?: string;
  // Opens what the number counts. Without it the tile is a plain figure.
  onClick?: () => void;
}) {
  const Tile = onClick ? "button" : "div";
  return (
    <Tile className={onClick ? "kpi-card" : "kpi-card kpi-card--static"} onClick={onClick}>
      <div className="kpi-top">
        <span>
          {label}
          {tip && (
            <span className="kpi-tip" role="img" aria-label={tip} title={tip}>
              <Info size={13} aria-hidden="true" />
            </span>
          )}
        </span>
        <span className="kpi-icon">{icon}</span>
      </div>
      <strong>{value}</strong>
      <div className="kpi-bottom">
        <span>{comparison}</span>
        {onClick && <ArrowUpRight size={16} />}
      </div>
    </Tile>
  );
}
