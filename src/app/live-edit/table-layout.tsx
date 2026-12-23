import { lazy, type ReactNode } from "react";
import { canReadField, fieldDef, fieldRegistry } from "../../../shared/fields";
import { blockTableKey, controlColumns, DELETE_COLUMN, layoutItemGone, layoutTables, splitSharedTable, tableConfigOf, type ColumnConfig, type TableConfig } from "../../../shared/layout";
import { useLayoutBlockId } from "./layout-deletion";
import { usePageLayoutContext } from "./layout-state";
import { usePermissions } from "../permissions";
import { useTableWidths, clampColumnWidth } from "../../components/shared/table-widths";
import { patchColumn } from "../../components/shared/column-settings";
import { Selectable } from "./selectable";
import { useTableTitle } from "./table-title";

const TableChrome = lazy(() => import("./element-chrome").then((module) => ({ default: module.TableChrome })));
const ColumnChrome = lazy(() => import("./column-chrome").then((module) => ({ default: module.ColumnChrome })));

// A table's columns: the saved column set of the surrounding page's
// layout, or the code's own columns when none is saved. A viewer never gets a
// registry column whose field they can't read; code-only columns keep their own
// rules. In live edit the table is selected like a block: its mini
// toolbar has Edit, Hide and Delete, and the inspector its columns,
// filters and rows per page in one place.

// hidden: left out until an Admin adds it in Columns. field: the
// registry field of the table's source it shows (its meta.field).
export type CodeColumn = { key: string; header: string; hidden?: boolean; field?: string };

// A table's name in the editor: "Events table", or "Table" with no source.
export const tableName = (tableKey: string) => {
  const source = layoutTables[tableKey]?.source;
  return source ? `${fieldRegistry[source].label} table` : "Table";
};


// Locked columns (row controls such as a task's Done check and its Pick Up,
// Drop and Delete icons) always show, whatever column set was saved: the code's first
// column stays first, its last stays last, and any other sits after the code
// column before it.
export function withLocked(columns: ColumnConfig[], locked: string[], codeColumns: CodeColumn[]): ColumnConfig[] {
  const keys = codeColumns.map((column) => column.key);
  const fixed = locked.filter((key) => keys.includes(key));
  if (!fixed.length) return columns;
  const first = fixed.filter((key) => keys.indexOf(key) === 0);
  const last = fixed.filter((key) => keys.indexOf(key) === keys.length - 1 && !first.includes(key));
  const middle = fixed.filter((key) => !first.includes(key) && !last.includes(key));
  const find = (key: string) => columns.find((column) => column.key === key) ?? { key };
  const result = columns.filter((column) => !first.includes(column.key) && !last.includes(column.key));
  for (const key of middle) {
    if (result.some((column) => column.key === key)) continue;
    const before = keys.slice(0, keys.indexOf(key)).reverse().find((other) => result.some((column) => column.key === other));
    result.splice(before ? result.findIndex((column) => column.key === before) + 1 : 0, 0, { key });
  }
  return [...first.map(find), ...result, ...last.map(find)];
}

// `paged`: a DataTable, whose pager takes the rows per page default.
// `title`: this table's default name where the code knows a better one than
// the table key's.
export function useTableLayout(tableKey: string, codeColumns: CodeColumn[], paged = false, title?: string) {
  const layout = usePageLayoutContext();

  const { actor } = usePermissions();
  const personal = useTableWidths(tableKey);
  const target = layoutTables[tableKey];
  // In a block of a page where several blocks hold this table, the
  // block's own settings (configKey), seeded from the shared ones.
  const pageKey = layout?.pageKey ?? "";
  const blockId = useLayoutBlockId();
  const configKey = blockTableKey(pageKey, tableKey, blockId);
  const config: TableConfig | undefined = target && layout?.doc ? tableConfigOf(layout.doc, pageKey, tableKey, blockId) : undefined;
  const saved = config?.columns;
  // A table with no source shows only its code's own columns.
  const readable = (key: string) =>
    // A field the table hides never shows, even from a saved set.
    !target?.hiddenFields?.includes(key) && (!target ||
    !target.source ||
    controlColumns.has(key) ||
    target.locked.includes(key) ||
    // The Delete column, on a table whose rows can be deleted.
    (key === DELETE_COLUMN && Boolean(target.deletable)) ||
    target.code.includes(key) ||
    (actor !== null && canReadField(actor, target.source, codeColumns.find((column) => column.key === key)?.field ?? key)));
  const columns: ColumnConfig[] = withLocked(
    (saved ?? codeColumns.filter((column) => !column.hidden).map((column) => ({ key: column.key }))).filter((column) =>
      readable(column.key),
    ),
    target?.locked ?? [],
    codeColumns,
  );
  // Changes the table's saved settings; the first change saves its columns as
  // they show now, so a rows-per-page or header change keeps them.
  const change = (values: Partial<TableConfig>) =>
    layout?.update((saved) => {
      const doc = splitSharedTable(saved, pageKey, tableKey);
      return { ...doc, tables: { ...doc.tables, [configKey]: { ...(doc.tables[configKey] ?? { columns }), ...values } } };
    });
  const setColumns = (next: ColumnConfig[]) => change({ columns: next });
  // Column width drag in edit mode: sets one column's width, saving
  // the table's column set the first time.
  // A table with no source may show a code column its saved set
  // doesn't list yet; resizing it adds it.
  const resizeColumn = (key: string, width: number) => {
    const clamped = clampColumnWidth(width);
    setColumns(
      columns.some((column) => column.key === key)
        ? columns.map((column) => (column.key === key ? { ...column, width: clamped } : column))
        : [...columns, { key, width: clamped }],
    );
  };
  // One column's settings, saved with the table's column set (a
  // code column of a sourceless table that the set doesn't list yet is added).
  const changeColumn = (key: string, patch: Partial<Omit<ColumnConfig, "key">>) =>
    setColumns(
      columns.some((column) => column.key === key)
        ? columns.map((column) => (column.key === key ? patchColumn(column, patch) : column))
        : [...columns, patchColumn({ key }, patch)],
    );
  // A table whose columns the Admin picks (a source, or codePicker) moves and
  // hides them; a locked column stays put.
  const picks = Boolean(target && (target.source || target.codePicker));
  const moveColumn = (key: string, step: -1 | 1) => {
    const from = columns.findIndex((column) => column.key === key);
    const to = from + step;
    if (from < 0 || to < 0 || to >= columns.length || target?.locked.includes(columns[to].key)) return;
    const next = [...columns];
    [next[from], next[to]] = [next[to], next[from]];
    setColumns(next);
  };
  const columnLabel = (key: string, header?: string) =>
    `${header?.trim() || codeColumns.find((column) => column.key === key)?.header || (target?.source ? fieldDef(target.source, key)?.label : undefined) || key} column`;
  const columnHeader = (key: string, content: ReactNode) => {
    if (!editing || !layout) return content;
    const config = columns.find((column) => column.key === key) ?? { key };
    const label = columnLabel(key, config.header);
    const index = columns.findIndex((column) => column.key === key);
    const locked = Boolean(target?.locked.includes(key));
    const blocked = (step: -1 | 1) => {
      const other = columns[index + step];
      if (!other) return step < 0 ? "It is already the first column." : "It is already the last column.";
      return target?.locked.includes(other.key) ? `${columnLabel(other.key, other.header)} stays where it is.` : undefined;
    };
    const required = Boolean(target?.source && fieldDef(target.source, key)?.required);
    return (
      <Selectable
        as="span"
        kind="column"
        selectionKey={`column:${layout.pageKey ?? "page"}:${tableKey}:${key}`}
        label={label}
        className="layout-column-selectable"
        data={{ "data-layout-column": key }}
        chrome={
          <ColumnChrome
            label={label}
            defaultHeader={columnLabel(key).replace(/ column$/, "")}
            config={config}
            onChange={(patch) => changeColumn(key, patch)}
            moves={picks && !locked && index >= 0 ? { left: blocked(-1), right: blocked(1), onMove: (step) => moveColumn(key, step) } : undefined}
            onHide={picks ? () => setColumns(columns.filter((column) => column.key !== key)) : undefined}
            hideDisabled={locked ? "A locked column always shows." : required ? "This table always shows this column." : undefined}
          />
        }
      >
        {content}
      </Selectable>
    );
  };
  const resetColumns = () =>
    layout?.update((saved) => {
      const doc = splitSharedTable(saved, pageKey, tableKey);
      const tables = { ...doc.tables };
      delete tables[configKey];
      return { ...doc, tables };
    });
  const editing = Boolean(target && layout?.editing);
  const name = tableName(tableKey);
  // The header bar (table-title.tsx).
  const bar = useTableTitle(tableKey, config, title);
  const selectionKey = `table:${layout?.pageKey ?? "page"}:${configKey}`;
  return {
    // Whether a column set is saved or staged; without one the table renders
    // exactly as its code does.
    deleted: Boolean(config && layoutItemGone(config)),
    // Hidden from the page; Hidden items brings it back.
    hidden: Boolean(config?.hidden),
    custom: saved !== undefined,
    columns,
    // The rows per page a person starts with, and the header row hidden.
    pageSize: config?.pageSize,
    headerHidden: Boolean(config?.headerHidden),
    // The header bar's name and whether it shows.
    title: bar.name,
    titleShown: bar.shown,
    personalWidths: layout?.editing ? {} : personal.widths,
    editable: editing,
    // In edit mode, a header's content made selectable as its column.
    columnHeader: editing ? columnHeader : undefined,
    // Only in edit mode, where a header's drag handle calls it.
    resize: target ? (layout?.editing ? resizeColumn : personal.resize) : undefined,
    // In edit mode, the table's tag in its toolbar: a press there selects it.
    editor: editing ? <span className="layout-select-tag" aria-hidden="true">{name}</span> : null,
    // In edit mode, the table as a selectable element with its chrome.
    wrap: (node: ReactNode) =>
      editing && layout ? (
        <Selectable
          as="div"
          kind="table"
          selectionKey={selectionKey}
          label={name}
          press="background"
          className="layout-table-selectable"
          data={{ "data-layout-table": tableKey, ...(configKey !== tableKey && { "data-layout-table-config": configKey }) }}
          owns
          chrome={
            <TableChrome
              layout={layout}
              tableKey={tableKey}
              configKey={configKey}
              name={name}
              title={{ value: config?.title ?? "", fallback: bar.fallback, shown: bar.shown, shownByDefault: bar.shownByDefault, inCard: bar.inCard }}
              columns={columns}
              codeColumns={codeColumns}
              custom={saved !== undefined}
              config={config}
              paged={paged}
              onColumns={setColumns}
              onChange={change}
              onReset={resetColumns}
            />
          }
        >
          {bar.titled(node)}
        </Selectable>
      ) : (
        bar.titled(node)
      ),
  };
}

// The hook as a component, for a page that renders its table inline.
export function TableLayout({
  tableKey,
  codeColumns,
  paged = false,
  title,
  children,
}: {
  tableKey: string;
  codeColumns: CodeColumn[];
  // A table with its own pager that reads the rows per page default.
  paged?: boolean;
  // The header bar's default name, where the code knows it.
  title?: string;
  children: (layout: ReturnType<typeof useTableLayout>) => ReactNode;
}) {
  const layout = useTableLayout(tableKey, codeColumns, paged, title);
  return layout.deleted || layout.hidden ? null : <>{layout.wrap(children(layout))}</>;
}
