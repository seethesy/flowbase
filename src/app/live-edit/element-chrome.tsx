import { elementName } from "./element-kinds";
import { Stepper, TextStyleControls, textSizeActions } from "./inspector-controls";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Eye, EyeOff, Palette, Pencil, PanelTop, Type } from "lucide-react";
import type { SourceKey } from "../../../shared/fields";
import { layoutItemGone, layoutTables, splitSharedTable, TABLE_PAGE_SIZES, type BlockStyle, type ColumnConfig, type LayoutDoc, type LayoutRow, type TableConfig } from "../../../shared/layout";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { tableFilterBuiltins } from "../../components/table-filters";
import { DEFAULT_PAGE_SIZE } from "../../components/shared/page-size";
import type { PageLayout } from "./layout-context";
import { useEditor, type MiniAction } from "./editor-context";
import { DeleteLayoutButton, headingLabel, useDeletion } from "./layout-deletion";
import { arrangedRow, useInPartsCard } from "./layout-row";
import { StylePanel } from "./layout-style";
import { MiniToolbar } from "./mini-toolbar";
import { InspectorCheck, InspectorPortal, VisibilityPanel, VisibleToChecks } from "./inspector-tabs";
import { ColumnsSection } from "./table-columns-editor";
import { FiltersList } from "./table-filters-editor";
import type { CodeColumn } from "./table-layout";
import { useCrmName } from "../crm-name";

// The mini toolbar and inspector tabs of the elements inside a block:
// headings and static text, buttons and other row items,
// filter bars and layout-aware tables. Loaded only while one is
// selected in live edit. They replace the inline heading controls,
// the row item controls, the Columns and Filters popovers and the
// heading's Style popover; every capability they had is here. Edit chrome:
// its wording isn't wrapped in <T>.

const icon = { size: 14, "aria-hidden": true } as const;

// Opens the wording editor on the element's first words (the chip
// editor); false when it has none of its own (a custom card's title).
function editWords(selectionKey: string) {
  const words = document.querySelector<HTMLElement>(`[data-selectable="${CSS.escape(selectionKey)}"] [data-copy-id]`);
  // On the page, words open on a double click.
  words?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  return Boolean(words);
}

function useAfterRemoval() {
  const editor = useEditor();
  // The element is gone: its block (or nothing) is selected instead.
  return () => editor?.select(editor.selection?.parent ?? null);
}

// ---- Headings and static text --------------------------------------------------

export function HeaderChrome({
  layout,
  headerKey,
  name,
  selectionKey,
  text = false,
}: {
  layout: PageLayout;
  headerKey: string;
  // "Notes header", "Page heading", "Page subtitle".
  name: string;
  selectionKey: string;
  // Static text (the page subtitle) rather than a heading.
  text?: boolean;
}) {
  const editor = useEditor();
  const deletion = useDeletion();
  const removed = useAfterRemoval();
  const label = headingLabel(name);
  const state = layout.doc?.headers?.[headerKey];
  const change = (values: { style?: BlockStyle; visibleTo?: string[]; deleted?: ReturnType<typeof deletion> }) =>
    layout.update((doc) => ({ ...doc, headers: { ...doc.headers, [headerKey]: { ...doc.headers?.[headerKey], ...values } } }));
  const remove = () => {
    change({ deleted: deletion(name) });
    removed();
  };
  const words = () => {
    if (!editWords(selectionKey)) editor?.announce("These words are the card's heading: change them in the card's Content tab.", true);
  };
  const kind = text ? "text" : "heading";
  const noun = text ? "text" : "heading";
  const style = state?.style;
  // The page subtitle is a subheading; S/M/L on the toolbar.
  const textKind = text ? "subheading" : "heading";
  const actions: MiniAction[] = [
    { id: "words", label: "Edit words", name: `Edit words: ${label}`, icon: <Type {...icon} />, onClick: words },
    ...(text ? [] : [{ id: "style", label: "Style", name: `Style ${label}`, icon: <Palette {...icon} />, onClick: () => editor?.showInspector("style") }]),
    ...textSizeActions(textKind, label, style, (next) => change({ style: next })),
  ];
  return (
    <>
      <MiniToolbar kind={kind} name={label} actions={actions} extra={<DeleteLayoutButton name={name} onDelete={remove} />} />
      <InspectorPortal kind={kind}
        name={label}
        removal={{ name, onDelete: remove }}
        tabs={{
          content: (
            <>
              <Button variant="outline" onClick={words}>
                Edit words
              </Button>
              <p className="muted layout-inspector-hint">Live values show as chips; Insert value puts one back.</p>
              <TextStyleControls kind={textKind} style={style} onChange={(next) => change({ style: next })} />
              <DeleteLayoutButton name={name} onDelete={remove} label={`Delete this ${noun}`} />
            </>
          ),
          ...(text ? {} : { style: <StylePanel kind="inline" style={style} onChange={(next) => change({ style: next })} /> }),
          visibility: text ? (
            <VisibilityPanel name={label} note="The page subtitle shows to everyone who sees this page." />
          ) : (
            <VisibleToChecks visibleTo={state?.visibleTo} onChange={(visibleTo) => change({ visibleTo })} />
          ),
        }}
      />
    </>
  );
}

// ---- Buttons and other row items -------------------------------------------------

const rowChange = (layout: PageLayout, rowKey: string, edit: (row: LayoutRow) => LayoutRow) =>
  layout.update((doc: LayoutDoc) => ({ ...doc, rows: { ...doc.rows, [rowKey]: edit(doc.rows?.[rowKey] ?? {}) } }));
type ItemState = NonNullable<LayoutRow["items"]>[string];

export function RowItemChrome({
  layout,
  rowKey,
  item,
  order,
  live,
  selectionKey,
  part,
}: {
  layout: PageLayout;
  rowKey: string;
  item: { id: string; name: string };
  // Every item id in the row in its current order, and the ones still shown.
  order: string[];
  live: string[];
  selectionKey: string;
  // A built-in card's part: moved up or down within its
  // card; `acts` when pressing it does something, which deleting it stops.
  part?: { acts: boolean };
}) {
  const editor = useEditor();
  const crmName = useCrmName();
  const deletion = useDeletion();
  const removed = useAfterRemoval();
  const state = layout.doc?.rows?.[rowKey]?.items?.[item.id];
  const setItem = (values: Partial<ItemState>) =>
    rowChange(layout, rowKey, (row) => ({ ...row, items: { ...row.items, [item.id]: { ...row.items?.[item.id], ...values } } }));
  const position = live.indexOf(item.id);
  const move = (step: -1 | 1) => {
    const other = live[position + step];
    if (!other) return;
    const next = [...order];
    const a = next.indexOf(item.id);
    const b = next.indexOf(other);
    [next[a], next[b]] = [next[b], next[a]];
    rowChange(layout, rowKey, (row) => ({ ...row, order: next }));
    editor?.announce(`${item.name} moved ${part ? (step < 0 ? "up" : "down") : step < 0 ? "left" : "right"}.`);
  };
  const hide = () => {
    setItem({ hidden: true });
    removed();
  };
  const remove = () => {
    setItem({ deleted: deletion(item.name) });
    removed();
  };
  // A heading's button in a built-in card of parts moves into the
  // card's body (its first part) and back; its look comes with it.
  const inParts = useInPartsCard();
  const headingKey = rowKey.endsWith(".actions") ? rowKey.slice(0, -".actions".length) : rowKey.endsWith(".parts") ? rowKey.slice(0, -".parts".length) : null;
  const actionsKey = headingKey && `${headingKey}.actions`;
  const fromHeading = Boolean(part && actionsKey && layout.doc?.rows?.[actionsKey]?.items?.[item.id]?.inCard);
  const moveAcross = (intoCard: boolean) => {
    if (!headingKey || !actionsKey) return;
    const partsKey = `${headingKey}.parts`;
    layout.update((doc: LayoutDoc) => {
      const actionsRow = doc.rows?.[actionsKey] ?? {};
      const partsRow = doc.rows?.[partsKey] ?? {};
      const look = { ...(intoCard ? actionsRow : partsRow).items?.[item.id] };
      delete look.inCard;
      return {
        ...doc,
        rows: {
          ...doc.rows,
          [actionsKey]: { ...actionsRow, items: { ...actionsRow.items, [item.id]: intoCard ? { ...look, inCard: true } : look } },
          [partsKey]: intoCard
            ? { ...partsRow, order: [item.id, ...(partsRow.order ?? []).filter((id) => id !== item.id)], items: { ...partsRow.items, [item.id]: look } }
            : { ...partsRow, order: partsRow.order?.filter((id) => id !== item.id), items: Object.fromEntries(Object.entries(partsRow.items ?? {}).filter(([id]) => id !== item.id)) },
        },
      };
    });
    editor?.select(null);
    editor?.announce(intoCard ? `${item.name} moved into the card.` : `${item.name} moved back to the card's heading.`);
  };
  const across: MiniAction[] = inParts && !part && rowKey.endsWith(".actions")
    ? [{ id: "into-card", label: "Move into card", name: `Move ${item.name} into the card`, icon: <ArrowDown {...icon} />, onClick: () => moveAcross(true) }]
    : fromHeading ? [{ id: "to-heading", label: "Move to heading", name: `Move ${item.name} to the card's heading`, icon: <PanelTop {...icon} />, onClick: () => moveAcross(false) }]
    : [];
  const [back, forward] = part ? ["up", "down"] : ["left", "right"];
  const where = part ? "card" : "row";
  // Deleting a part that acts says what stops working.
  const warning = part?.acts ? `This removes ${item.name} from this card: what it does stops working here until you restore it.` : undefined;
  const actions: MiniAction[] = [
    { id: "edit", label: "Edit", name: `Edit ${item.name}`, icon: <Pencil {...icon} />, onClick: () => editor?.showInspector("content") },
    { id: "left", label: `Move ${back}`, name: `Move ${item.name} ${back}`, icon: part ? <ArrowUp {...icon} /> : <ChevronLeft {...icon} />, disabled: position <= 0 ? `It is already first in its ${where}.` : undefined, onClick: () => move(-1) },
    { id: "right", label: `Move ${forward}`, name: `Move ${item.name} ${forward}`, icon: part ? <ArrowDown {...icon} /> : <ChevronRight {...icon} />, disabled: position < 0 || position >= live.length - 1 ? `It is already last in its ${where}.` : undefined, onClick: () => move(1) },
    ...across,
    { id: "hide", label: "Hide", name: `Hide ${item.name}`, icon: <EyeOff {...icon} />, onClick: hide },
    ...textSizeActions("label", item.name, state?.style, (style) => setItem({ style })),
  ];
  return (
    <>
      <MiniToolbar kind="button" name={item.name} actions={actions} extra={<DeleteLayoutButton name={item.name} onDelete={remove} warning={warning} />} />
      <InspectorPortal kind="button"
        name={item.name}
        removal={{ name: item.name, onDelete: remove, warning }}
        tabs={{
          content: (
            <>
              <h4 className="layout-inspector-subhead">{part ? "Words" : "Button text"}</h4>
              <Button variant="outline" onClick={() => {
                if (!editWords(selectionKey)) editor?.announce(`${item.name}'s words are set by the page.`, true);
              }}>
                Edit words
              </Button>
              <TextStyleControls kind="label" style={state?.style} onChange={(style) => setItem({ style })} />
              <h4 className="layout-inspector-subhead">What it does</h4>
              <p className="muted">{part
                ? `Set by ${crmName}. ${warning ?? "Hiding or deleting it hides this part of the card only."} Who may do this is set in Roles and permissions.`
                : `Set by ${crmName}. Hiding or deleting it hides the button only: who may do this is set in Roles and permissions.`}</p>
            </>
          ),
          style: <StylePanel kind="button" style={state?.style} onChange={(style) => setItem({ style })} />,
          visibility: (
            <VisibilityPanel name={item.name} visibleTo={state?.visibleTo} onVisibleTo={(visibleTo) => setItem({ visibleTo })} onHide={hide} onDelete={remove} deleteWarning={warning} />
          ),
        }}
      />
    </>
  );
}

// ---- Filter bars ------------------------------------------------------------------

export function FilterBarChrome({
  layout,
  rowKey,
  items = [],
  table,
}: {
  layout: PageLayout;
  // The bar's row: "<block>.filters", or "<table>.filters" for a table's bar.
  rowKey: string;
  // A bar of row items: its items in code order.
  items?: { id: string; name: string }[];
  // A table's filter bar.
  table?: { key: string; source: SourceKey | null; builtins: { id: string; name: string }[] };
  selectionKey: string;
}) {
  const editor = useEditor();
  const removed = useAfterRemoval();
  const row = layout.doc?.rows?.[rowKey];
  const name = elementName("filters");
  const hide = () => {
    rowChange(layout, rowKey, (current) => ({ ...current, hidden: true }));
    removed();
  };
  const actions: MiniAction[] = [
    { id: "edit", label: "Edit", name: `Edit ${name}`, icon: <Pencil {...icon} />, onClick: () => editor?.showInspector("content") },
    { id: "hide", label: "Hide", name: `Hide ${name}`, icon: <EyeOff {...icon} />, onClick: hide },
  ];
  const deletion = useDeletion();
  const order = arrangedRow(row?.order, items.map((item) => item.id));
  const nameOf = (id: string) => items.find((each) => each.id === id)!.name;
  const isGone = (id: string) => layoutItemGone(row?.items?.[id] ?? {});
  const live = order.filter((id) => !isGone(id));
  const gone = order.filter((id) => row?.items?.[id]?.deleted && !row.items[id].removed);
  const moveItem = (id: string, step: -1 | 1) => {
    const other = live[live.indexOf(id) + step];
    if (!other) return;
    const next = order.map((each) => (each === id ? other : each === other ? id : each));
    rowChange(layout, rowKey, (current) => ({ ...current, order: next }));
  };
  const setItem = (id: string, values: Partial<ItemState>) =>
    rowChange(layout, rowKey, (current) => ({ ...current, items: { ...current.items, [id]: { ...current.items?.[id], ...values } } }));
  return (
    <>
      <MiniToolbar kind="filters" name={name} actions={actions} />
      <InspectorPortal kind="filters"
        name={name}
        tabs={{
          content: table ? (
            <FiltersList table={table.key} source={table.source} builtins={table.builtins} />
          ) : (
            <div className="table-filters-editor" role="group" aria-label="Filters">
            <ul className="layout-bar-items" aria-label="Filters in this bar">
              {live.map((id, index) => {
                const item = { name: nameOf(id) };
                const hidden = Boolean(row?.items?.[id]?.hidden);
                return (
                  <li key={id} className={hidden ? "is-hidden" : undefined}>
                    <span>{item.name}</span>
                    <span className="table-filters-actions">
                      <button type="button" aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => moveItem(id, -1)}>
                        <ArrowUp size={13} />
                      </button>
                      <button type="button" aria-label={`Move ${item.name} down`} disabled={index === live.length - 1} onClick={() => moveItem(id, 1)}>
                        <ArrowDown size={13} />
                      </button>
                      <button type="button" aria-label={`${hidden ? "Show" : "Hide"} ${item.name}`} onClick={() => setItem(id, { hidden: hidden ? undefined : true })}>
                        {hidden ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <DeleteLayoutButton name={item.name} onDelete={() => setItem(id, { deleted: deletion(item.name) })} />
                    </span>
                  </li>
                );
              })}
            </ul>
            {/* A deleted one goes back where it was (not one deleted forever). */}
            {gone.length > 0 && (
              <Dropdown aria-label="Add filter" value=""
                onChange={(event) => event.target.value && setItem(event.target.value, { hidden: undefined, deleted: undefined })}>
                <option value="">Add filter…</option>
                {gone.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
              </Dropdown>
            )}
            </div>
          ),
          style: <StylePanel kind="inline" style={row?.style} onChange={(style) => rowChange(layout, rowKey, (current) => ({ ...current, style }))} />,
          visibility: <VisibilityPanel name={name} onHide={hide} note="The filter bar shows to everyone who sees this page; each filter in it can be limited to some roles." />,
        }}
      />
    </>
  );
}

// ---- Tables -------------------------------------------------------------------------

export function TableChrome({
  layout,
  tableKey,
  configKey = tableKey,
  name,
  title,
  columns,
  codeColumns,
  custom,
  config,
  paged,
  onColumns,
  onChange,
  onReset,
}: {
  layout: PageLayout;
  tableKey: string;
  // Where its settings are saved: its block's own key when several
  // blocks hold the table.
  configKey?: string;
  name: string;
  // The header bar's saved name, its default, whether it shows and
  // whether it shows when nothing is saved; whether its card's
  // heading names it instead.
  title: { value: string; fallback: string; shown: boolean; shownByDefault: boolean; inCard: boolean };
  columns: ColumnConfig[];
  codeColumns: CodeColumn[];
  custom: boolean;
  config: TableConfig | undefined;
  // A DataTable, whose pager takes the rows per page default.
  paged: boolean;
  onColumns: (columns: ColumnConfig[]) => void;
  onChange: (values: Partial<TableConfig>) => void;
  onReset: () => void;
}) {
  const editor = useEditor();
  const deletion = useDeletion();
  const removed = useAfterRemoval();
  const source = layoutSource(tableKey);
  const builtins = tableFilterBuiltins.get(tableKey);
  const hide = () => {
    onChange({ hidden: true });
    removed();
  };
  const remove = () => {
    layout.update((saved) => {
      const doc = splitSharedTable(saved, layout.pageKey, tableKey);
      return { ...doc, tables: { ...doc.tables, [configKey]: { ...(doc.tables[configKey] ?? { columns }), deleted: deletion(`${tableKey} table`) } } };
    });
    removed();
  };
  const actions: MiniAction[] = [
    { id: "edit", label: "Edit", name: `Edit ${name}`, icon: <Pencil {...icon} />, onClick: () => editor?.showInspector("content") },
    { id: "hide", label: "Hide", name: `Hide ${name}`, icon: <EyeOff {...icon} />, onClick: hide },
  ];
  // The header bar's name (rules: blank is its default
  // name, and no other organizer or table on the page has it) and switch.
  const otherTitles = [
    ...(layout.doc?.blocks ?? []).flatMap((block) => (block.kind === "card" && !layoutItemGone(block) ? [block.card.title] : [])),
    ...Object.entries(layout.doc?.tables ?? {}).flatMap(([key, table]) => (key !== configKey && table.title?.trim() && !layoutItemGone(table) ? [table.title] : [])),
  ].map((other) => other.trim().toLowerCase());
  const titleTaken = title.value.trim() !== "" && otherTitles.includes(title.value.trim().toLowerCase());
  const setShown = (shown: boolean) => onChange({ titleHidden: shown === title.shownByDefault ? undefined : !shown });
  const showHeader = <InspectorCheck label="Show header" checked={title.shown} onChange={setShown} />;
  return (
    <>
      <MiniToolbar kind="table" name={name} actions={actions} extra={<DeleteLayoutButton name={`${tableKey} table`} onDelete={remove} />} />
      <InspectorPortal kind="table"
        name={name}
        removal={{ name: `${tableKey} table`, onDelete: remove }}
        tabs={{
          content: (
            <div className="layout-table-inspector">
              {/* its Title and Show header first, as an organizer's
                ; in a card whose heading names it, that heading. */}
              {title.inCard ? (
                <p className="muted layout-fixed-reason">{`Its card's title names this table: rename “${title.fallback}” with the card's Title.`}</p>
              ) : (
                <div className="layout-card-heading">
                  <label className="form-field">
                    <span>Title</span>
                    <input
                      value={title.value}
                      maxLength={120}
                      placeholder={title.fallback}
                      aria-label="Title"
                      aria-invalid={titleTaken ? true : undefined}
                      aria-describedby={titleTaken ? "table-title-help table-title-error" : "table-title-help"}
                      onChange={(event) => onChange({ title: event.target.value.trim() ? event.target.value : undefined })}
                    />
                    <small className="layout-field-help" id="table-title-help">{`Empty: ${title.fallback}.`}</small>
                  </label>
                  {titleTaken && (
                    <p className="live-copy-error" id="table-title-error" role="alert">
                      {`Another organizer or table is named “${title.value.trim()}”. Give this one its own name.`}
                    </p>
                  )}
                  {showHeader}
                </div>
              )}
              <section aria-label="Columns">
                <h4 className="layout-inspector-subhead">Columns</h4>
                <ColumnsSection tableKey={tableKey} columns={columns} codeColumns={codeColumns} custom={custom} onChange={onColumns} onReset={onReset} />
              </section>
              <section aria-label="Filters">
                <h4 className="layout-inspector-subhead">Filters</h4>
                {builtins ? (
                  <FiltersList table={tableKey} source={source} builtins={builtins} />
                ) : (
                  <p className="muted">This table has no filter bar on this page.</p>
                )}
              </section>
              <section aria-label="Rows">
                <h4 className="layout-inspector-subhead">Rows</h4>
                {paged && (
                  <label className="form-field">
                    <span>Rows per page</span>
                    <Stepper label="Rows per page default" value={config?.pageSize ?? 0}
                      choices={[{ value: 0, label: `Default (${DEFAULT_PAGE_SIZE})` }, ...TABLE_PAGE_SIZES.map((size) => ({ value: size, label: String(size) }))]}
                      onChange={(value) => onChange({ pageSize: value ? value as TableConfig["pageSize"] : undefined })} />
                    <small className="layout-field-help">What everyone starts with; a person's own choice on their device still wins.</small>
                  </label>
                )}
                <InspectorCheck label="Show the header row" checked={!config?.headerHidden} onChange={(shown) => onChange({ headerHidden: shown ? undefined : true })} />
              </section>
            </div>
          ),
          style: <div className="layout-style-panel">{title.inCard ? null : showHeader}</div>,
          visibility: <VisibilityPanel name={name} onHide={hide} onDelete={remove} note={`${name} shows to everyone who can read its records.`} />,
        }}
      />
    </>
  );
}

// A table's source, for its filters.
const layoutSource = (tableKey: string) => layoutTables[tableKey]?.source ?? null;
