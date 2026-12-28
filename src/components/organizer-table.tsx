import { lazy, type ReactNode } from "react";
import type { ColumnDef } from "./shared/table-features";
import { copySlug } from "../../shared/copy";
import { canReadField, fieldDef, fieldRegistry, type SourceKey } from "../../shared/fields";
import type { ColumnConfig, LayoutDoc } from "../../shared/layout";
import { usePermissions } from "../app/permissions";
import { usePageLayoutContext } from "../app/live-edit/layout-state";
import { Selectable } from "../app/live-edit/selectable";
import { DataTable } from "./shared";
import { patchColumn, withColumnSettings } from "./shared/column-settings";
import { clampColumnWidth } from "./shared/table-widths";
import { registryColumn } from "./layout-fields";

const ColumnChrome = lazy(() => import("../app/live-edit/column-chrome").then((module) => ({ default: module.ColumnChrome })));

// A Table organizer's rows: the same table as the built-in ones
// (DataTable), with sortable headers, rows per page, the Search box and Export
// CSV. Its columns are the organizer's (`card.display.columns`), each with its
// own settings: header, width, alignment and long text, the same
// for every viewer. In live edit a click on a header selects that column;
// its changes are saved in the organizer's block. A viewer gets only the
// columns whose field they may read.

type Row = Record<string, unknown>;

// The organizer's columns set in the page's document: a custom card's own, or
// a built-in card's saved override.
export const withOrganizerColumns = (doc: LayoutDoc, cardId: string, columns: ColumnConfig[]): LayoutDoc => ({
  ...doc,
  blocks: doc.blocks.map((block) =>
    block.id !== cardId
      ? block
      : block.kind === "card"
        ? { ...block, card: { ...block.card, display: { type: "table", columns } } }
        : block.kind === "builtin" && block.data
          ? { ...block, data: { ...block.data, display: { type: "table", columns } } }
          : block,
  ),
});

export function OrganizerTable({
  source,
  cardId,
  title,
  columns: configs,
  rows,
  preview = false,
}: {
  source: SourceKey;
  cardId: string;
  title: string;
  columns: ColumnConfig[];
  rows: Row[];
  // The card builder's preview: never selectable.
  preview?: boolean;
}) {
  const { actor } = usePermissions();
  const layout = usePageLayoutContext();
  const shown = configs.filter((config) => actor !== null && canReadField(actor, source, config.key));
  const columns: ColumnDef<Row, unknown>[] = shown.flatMap((config) => {
    const def = fieldDef(source, config.key);
    // The field labels keep their wording keys (as FieldLabel does).
    return def ? [withColumnSettings(registryColumn<Row>(source, def, `fields.${source}.${copySlug(def.key)}`), config)] : [];
  });
  const route = fieldRegistry[source].recordRoute;
  // Rows open their record: real links when every row has a page.
  const linked = rows.length > 0 && rows.every((row) => Boolean(route(row)));
  const editing = Boolean(layout?.editing && !preview);
  const setColumns = (next: ColumnConfig[]) => layout?.update((doc) => withOrganizerColumns(doc, cardId, next));
  const changeColumn = (key: string, patch: Partial<Omit<ColumnConfig, "key">>) =>
    setColumns(configs.map((config) => (config.key === key ? patchColumn(config, patch) : config)));
  const labelOf = (config: ColumnConfig) => `${config.header?.trim() || fieldDef(source, config.key)?.label || config.key} Column`;
  const columnHeader = (key: string, content: ReactNode) => {
    const config = configs.find((each) => each.key === key);
    if (!config || !layout) return content;
    const label = labelOf(config);
    // Moves and Hide go by the organizer's own column list (a column this
    // viewer can't read keeps its place).
    const index = configs.indexOf(config);
    const required = Boolean(fieldDef(source, key)?.required);
    const move = (step: -1 | 1) => {
      const next = [...configs];
      [next[index], next[index + step]] = [next[index + step], next[index]];
      setColumns(next);
    };
    return (
      <Selectable
        as="span"
        kind="column"
        selectionKey={`column:${layout.pageKey}:${cardId}:${key}`}
        label={label}
        className="layout-column-selectable"
        data={{ "data-layout-column": key }}
        chrome={
          <ColumnChrome
            label={label}
            defaultHeader={fieldDef(source, key)?.label ?? key}
            config={config}
            onChange={(patch) => changeColumn(key, patch)}
            moves={{
              left: index === 0 ? "It is already the first column." : undefined,
              right: index === configs.length - 1 ? "It is already the last column." : undefined,
              onMove: move,
            }}
            onHide={() => setColumns(configs.filter((each) => each.key !== key))}
            hideDisabled={required ? "This table always shows this column." : configs.length === 1 ? "A table shows at least one column." : undefined}
          />
        }
      >
        {content}
      </Selectable>
    );
  };
  return (
    <DataTable<Row>
      organizer
      tableKey={`organizer.${cardId}`}
      data={rows}
      columns={columns}
      exportName={title || "table"}
      {...(linked ? { rowHref: (row: Row) => route(row)! } : {})}
      columnHeader={editing ? columnHeader : undefined}
      onColumnResize={editing ? (key, width) => changeColumn(key, { width: clampColumnWidth(width) }) : undefined}
    />
  );
}
