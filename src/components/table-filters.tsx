import { isValidElement, lazy, useEffect, useRef, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { canReadField, fieldDef, type SourceKey } from "../../shared/fields";
import { layoutTables, type LayoutDoc } from "../../shared/layout";
import { filterControl, tableWhereParam, type TableFilterItem, type TableFilterValue } from "../../shared/table-filters";
import { T, useCopy } from "../app/copy";
import { usePageLayoutContext } from "../app/live-edit/layout-context";
import { FilterItem, flatten, rowItemOut, shownRowItems, type FilterItemProps } from "../app/live-edit/layout-row";
import { shownTo, useViewerRole } from "../app/live-edit/viewer-role";
import { Selectable } from "../app/live-edit/selectable";
import { styleClass, styleVars } from "../app/live-edit/layout-style-view";
import { usePermissions } from "../app/permissions";
import type { Actor } from "../../shared/access";
import { formatBusinessDate } from "../../shared/time";
import { useResource } from "../app/useResource";
import { staffApi } from "../services/staff";
import { Dropdown } from "./ui/Dropdown";
import { PeoplePicker } from "./ui/people-picker";
import { FieldLabel } from "./layout-fields";
import { plainWords, useFilterWords, type FilterWords } from "./filter-words";
import type { FilterState } from "./filter-row";

// A table's filter bar as the Admin set it up in live edit: the
// code's filters (each a <FilterItem>) in the saved order, minus hidden ones,
// plus added filters on registry fields, each with a control for its type.
// Every filter in a bar is a FilterItem (tests/settings/layout-row-coverage
// .test.ts); what isn't one (a result count) stays before or after them. With
// no saved setup the bar is exactly the code's.

// ---- What each viewer picked, per table (not saved to the layout) ----------------
const picked = new Map<string, TableFilterValue[]>();
const listeners = new Set<() => void>();
let version = 0;
function setPicked(table: string, field: string, value: TableFilterValue | null) {
  const rest = (picked.get(table) ?? []).filter((each) => each.field !== field);
  picked.set(table, value ? [...rest, value] : rest);
  version += 1;
  for (const listener of listeners) listener();
}
// A table's picks as a whole, for its Clear and Saved views.
export const pickedFor = (table: string): TableFilterValue[] => picked.get(table) ?? [];
export function setPickedFor(table: string, values: TableFilterValue[]) {
  if (!values.length && !picked.get(table)?.length) return;
  picked.set(table, values);
  version += 1;
  for (const listener of listeners) listener();
}
export function usePickedVersion() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
    () => version,
  );
}
// The viewer's picks for a table's added filters, only on filters that are
// still on the bar.
export function useTableFilterValues(table: string | undefined): TableFilterValue[] {
  usePickedVersion();
  const layout = usePageLayoutContext();
  if (!table) return [];
  const items = layout?.doc?.tableFilters?.[table] ?? [];
  const fields = new Set(items.filter((item) => item.field && !item.hidden && !item.deleted && !item.removed).map((item) => item.field!));
  return (picked.get(table) ?? []).filter((value) => fields.has(value.field));
}
// The `tableWhere=` a paged table adds to its list request.
export const useTableWhere = (table: string) => tableWhereParam(useTableFilterValues(table));

export { FilterItem };
const isItem = (child: unknown): child is ReactElement<FilterItemProps> => isValidElement(child) && (child.type as unknown) === FilterItem;

// The filters in force: the saved order, with the built-ins it doesn't list
// (the code added them since) where the code has them: right after the built-in
// before them, at the front when there is none, or at the end when only earlier
// ones are listed.
export function arrangedFilters(saved: TableFilterItem[] | undefined, builtins: { id: string; name: string }[]): TableFilterItem[] {
  const ids = builtins.map((builtin) => builtin.id);
  const items = (saved ?? []).filter((item) => item.field || ids.includes(item.id));
  const listed = new Set(items.map((item) => item.id));
  const lastListed = ids.findLastIndex((id) => listed.has(id));
  ids.forEach((id, k) => {
    if (listed.has(id)) return;
    const before = items.findIndex((item) => item.id === ids[k - 1]);
    items.splice(lastListed >= 0 && k > lastListed ? items.length : before + 1, 0, { id });
  });
  return items;
}

// The FilterState keys of the filters in a bar that the Admin hid, deleted or
// limited to other roles.
export function filterKeysOff(children: ReactNode, doc: LayoutDoc | null | undefined, bar: { table?: string; rowKey?: string }, role?: string): string[] {
  if (!doc) return [];
  const off = (id: string) => {
    if (bar.table) return rowItemOut(doc.tableFilters?.[bar.table]?.find((item) => item.id === id));
    const state = bar.rowKey ? doc.rows?.[bar.rowKey]?.items?.[id] : undefined;
    return rowItemOut(state) || !shownTo(state?.visibleTo, role);
  };
  return flatten(children).filter(isItem).filter((item) => off(item.props.id)).flatMap((item) => item.props.keys ?? [item.props.id]);
}
// A filter off its bar stops filtering: whatever it was set to (from the
// address, a saved view, or before it was hidden) goes back to its default.
export function useFiltersOff(state: FilterState | undefined, children: ReactNode, bar: { table?: string; rowKey?: string }) {
  const layout = usePageLayoutContext();
  const role = useViewerRole();
  const off = state ? filterKeysOff(children, layout?.doc, bar, layout?.editing ? undefined : role) : [];
  const stuckIn = (each: FilterState) =>
    off.filter((key) => key in each.value && JSON.stringify(each.value[key]) !== JSON.stringify(each.empty[key]));
  const sets = [state, state?.also].filter((each) => each !== undefined).map((each) => ({ each, keys: stuckIn(each) }));
  const reset = useRef(() => {});
  reset.current = () => {
    for (const { each, keys } of sets)
      if (keys.length) each.apply({ ...each.value, ...Object.fromEntries(keys.map((key) => [key, each.empty[key]])) });
  };
  const stuck = sets.flatMap(({ keys }) => keys).join(",");
  useEffect(() => {
    if (stuck) reset.current();
  }, [stuck]);
}

const FilterBarChrome = lazy(() => import("../app/live-edit/element-chrome").then((module) => ({ default: module.FilterBarChrome })));

// The built-in filters each table's bar has, as its last render listed them:
// the table's inspector lists them with the added ones.
export const tableFilterBuiltins = new Map<string, { id: string; name: string }[]>();
// The row key that holds a table's filter bar as a whole (hidden, its look).
export const filterBarRowKey = (table: string) => `${table}.filters`;

// One thing a filter bar shows, in the bar's order: a filter, with the values it
// sets in the bar's FilterState (`field`: an added one, whose value is a pick),
// or what isn't one (a result count, a button).
export type BarPart = {
  key: string;
  node: ReactNode;
  filter?: { id: string; name: string; keys: readonly string[]; view?: boolean; field?: string };
};
const barFilter = ({ id, name, keys = [id], view }: FilterItemProps) => ({ id, name, keys, view });

// A table's filters in force: the code's and the added ones, without those off
// the bar or on a field this person can't read.
function tableBarFilters(table: string, items: ReactElement<FilterItemProps>[], saved: TableFilterItem[] | undefined, actor: Actor | null): BarPart[] {
  const source = layoutTables[table]?.source ?? null;
  return arrangedFilters(saved, items.map((item) => ({ id: item.props.id, name: item.props.name }))).flatMap((item): BarPart[] => {
    if (item.hidden || item.deleted || item.removed) return [];
    const slot = (node: ReactNode) => <FilterSlot key={item.id} id={item.id}>{node}</FilterSlot>;
    if (!item.field) {
      const builtin = items.find((each) => each.props.id === item.id);
      return builtin ? [{ key: item.id, node: slot(builtin.props.children), filter: barFilter(builtin.props) }] : [];
    }
    if (!source || !actor || !canReadField(actor, source, item.field)) return [];
    return [{
      key: item.id, node: slot(<AddedFilter table={table} source={source} item={item} />),
      filter: { id: item.id, name: item.label ?? fieldDef(source, item.field)?.label ?? item.field, keys: [], field: item.field },
    }];
  });
}
// What isn't a filter stays before or after the filters, as the code has it.
function aroundFilters(all: ReactNode[]): { before: ReactNode[]; after: ReactNode[] } {
  const first = all.findIndex(isItem);
  return first === -1 ? { before: all, after: [] } : { before: all.slice(0, first), after: all.slice(first).filter((child) => !isItem(child)) };
}

// The parts of a filter bar as this person has it outside live edit, for a
// phone's filter row, which draws them its own way (phone-filters.tsx). None
// once the Admin hid the bar.
export function useBarParts({ table, rowKey, children }: { table?: string; rowKey?: string; children: ReactNode }): BarPart[] {
  const doc = usePageLayoutContext()?.doc;
  const { actor } = usePermissions();
  const role = useViewerRole();
  const row = doc?.rows?.[table ? filterBarRowKey(table) : rowKey ?? ""];
  if (row?.hidden) return [];
  if (table) {
    const all = flatten(children);
    const { before, after } = aroundFilters(all);
    const plain = (place: string) => (node: ReactNode, index: number): BarPart => ({ key: `${place}-${index}`, node });
    return [...before.map(plain("before")), ...tableBarFilters(table, all.filter(isItem), doc?.tableFilters?.[table], actor), ...after.map(plain("after"))];
  }
  return shownRowItems(children, row, role).map(({ child, look }, index) => ({
    key: isItem(child) ? child.props.id : `part-${index}`,
    node: look ? <span className={`layout-row-item ${styleClass(look, "label")}`} style={styleVars(look, "label")}>{child}</span> : child,
    filter: isItem(child) ? barFilter(child.props) : undefined,
  }));
}

export function LayoutFilterBar({ table, children }: { table: string; children: ReactNode }) {
  const layout = usePageLayoutContext();
  const { actor } = usePermissions();
  const source = layoutTables[table]?.source ?? null;
  const all = flatten(children);
  const items = all.filter(isItem);
  const saved = layout?.doc?.tableFilters?.[table];
  const editing = Boolean(layout?.editing);
  const bar = layout?.doc?.rows?.[filterBarRowKey(table)];
  const builtins = items.map((item) => ({ id: item.props.id, name: item.props.name }));
  // Another page with the same table and no filter bar lists none.
  useEffect(() => {
    tableFilterBuiltins.set(table, builtins);
    return () => void tableFilterBuiltins.delete(table);
  });
  // Hidden from the page (Hidden items brings it back).
  if (bar?.hidden) return null;
  const look = bar?.style;
  const className = `filter-bar ${styleClass(look)}`;
  if (!saved && !editing && !look) return <div className="filter-bar">{children}</div>;
  tableFilterBuiltins.set(table, builtins);
  const { before, after } = aroundFilters(all);
  const body = <>{before}{tableBarFilters(table, items, saved, actor).map((part) => part.node)}{after}</>;
  if (!editing || !layout)
    return <div className={className} style={styleVars(look)} data-table-filters={table}>{body}</div>;
  // Selected as a whole in live edit; its inspector holds the filters.
  const key = `filters:${layout.pageKey}:${table}`;
  return (
    <Selectable as="div" kind="filters" selectionKey={key} label="Filter Bar" press="background" className={className} style={styleVars(look)}
      data={{ "data-table-filters": table }}
      chrome={<FilterBarChrome layout={layout} rowKey={filterBarRowKey(table)} table={{ key: table, source, builtins }} selectionKey={key} />}>
      {body}
    </Selectable>
  );
}
const FilterSlot = ({ id, children }: { id: string; children: ReactNode }) => (
  <span className="filter-slot" data-filter-id={id}>{children}</span>
);

// An added filter's control, from its field's type.
export function AddedFilter({ table, source, item }: { table: string; source: SourceKey; item: TableFilterItem }) {
  usePickedVersion();
  const field = item.field!;
  const def = fieldDef(source, field);
  const value = (picked.get(table) ?? []).find((each) => each.field === field);
  const set = (next: TableFilterValue | null) => setPicked(table, field, next);
  const label = item.label ?? def?.label ?? field;
  if (!def) return null;
  const control = filterControl(def.type);
  return (
    <span className="added-filter" data-filter-field={field}>
      <FilterControlFor control={control} label={label} source={source} field={field} options={def.options?.labels} value={value} set={set} />
    </span>
  );
}

export function FilterControlFor({
  control,
  label,
  source,
  field,
  options,
  value,
  set,
}: {
  control: ReturnType<typeof filterControl>;
  label: string;
  source: SourceKey;
  field: string;
  options?: Record<string, string>;
  value: TableFilterValue | undefined;
  set: (next: TableFilterValue | null) => void;
}) {
  const fromLabel = useCopy("shared.table-filter.from", "{label} From", { label });
  const toLabel = useCopy("shared.table-filter.to", "{label} to", { label });
  const containsPlaceholder = useCopy("shared.table-filter.contains", "{label} contains…", { label });
  const name = <FieldLabel source={source} field={field} />;
  useFilterWords(() => typedWords(value));
  if (control === "choices")
    return (
      <Dropdown multiple checkboxes searchable variant="filter" aria-label={label} placeholder={<>{label}</>}
        value={value && "in" in value ? value.in : []}
        onValueChange={(values) => set(values.length ? { field, in: values } : null)}
        options={Object.entries(options ?? {}).map(([key, text]) => ({ value: key, label: text, text }))} />
    );
  if (control === "yes-no")
    return (
      <Dropdown variant="filter" aria-label={label} value={value && "yesNo" in value ? value.yesNo : ""}
        onValueChange={(next) => set(next ? { field, yesNo: next as "yes" | "no" | "unset" } : null)}
        options={[
          { value: "", label: <><span>{label}: </span><T id="shared.table-filter.any">any</T></>, text: `${label}: any` },
          { value: "yes", label: <><span>{label}: </span><T id="shared.table-filter.yes">yes</T></>, text: `${label}: yes` },
          { value: "no", label: <><span>{label}: </span><T id="shared.table-filter.no">no</T></>, text: `${label}: no` },
          { value: "unset", label: <><span>{label}: </span><T id="shared.table-filter.not-set">not set</T></>, text: `${label}: not set` },
        ]} />
    );
  if (control === "people") return <PeopleFilter label={label} field={field} value={value} set={set} />;
  if (control === "dates" || control === "numbers") {
    const range = value && "from" in value ? value : { field };
    const type = control === "dates" ? "date" : "number";
    const update = (key: "from" | "to", next: string) => {
      const merged = { ...range, [key]: next === "" ? undefined : control === "numbers" ? Number(next) : next };
      set(merged.from === undefined && merged.to === undefined ? null : merged);
    };
    return (
      <span className="range-filter">
        <small>{name}</small>
        <input type={type} aria-label={fromLabel} value={range.from ?? ""} onChange={(event) => update("from", event.target.value)} />
        <span aria-hidden="true">–</span>
        <input type={type} aria-label={toLabel} value={range.to ?? ""} onChange={(event) => update("to", event.target.value)} />
      </span>
    );
  }
  return (
    <input type="search" className="text-filter" aria-label={label} placeholder={containsPlaceholder}
      value={value && "text" in value ? value.text : ""}
      onChange={(event) => set(event.target.value ? { field, text: event.target.value } : null)} />
  );
}

// A range or a text, in words; the dropdowns report their own choices.
function typedWords(value: TableFilterValue | undefined): FilterWords | null {
  if (!value) return null;
  if ("text" in value) return plainWords(value.text);
  if ("in" in value || "yesNo" in value) return null;
  const end = (each: string | number | undefined) => (typeof each === "string" ? formatBusinessDate(each) : each === undefined ? "" : String(each));
  return plainWords([end(value.from), end(value.to)].join(" – ").trim());
}

function PeopleFilter({ label, field, value, set }: { label: string; field: string; value: TableFilterValue | undefined; set: (next: TableFilterValue | null) => void }) {
  const staff = useResource(["staff", "people-filter"], () => staffApi.list(), { reference: true });
  return (
    <PeoplePicker staff={staff.data ?? []} kind="assignees" label={label}
      value={value && "in" in value ? value.in : []}
      onChange={(ids) => set(ids.length ? { field, in: ids } : null)} />
  );
}
