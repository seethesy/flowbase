import { useCallback, useEffect, useState, useSyncExternalStore, type InputHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import { useAuth } from "../app/auth";
import { T, useCopy } from "../app/copy";
import { FactDot, FactText } from "./shared/facts";
import { filterValueActive, tableFilterValueSchema, type TableFilterValue } from "../../shared/table-filters";
import { formatBusinessDate } from "../../shared/time";
import { plainWords, useFilterWords } from "./filter-words";
import { pickedFor, setPickedFor, usePickedVersion } from "./table-filters";
import { Button } from "./ui/button";
import { Dropdown, type DropdownOption, type DropdownProps } from "./ui/Dropdown";

// A Table organizer's filter row: search and filters, Clear, then
// the table's actions on the right (Saved views, Columns, Export CSV). The
// filter bar sits inside its table's organizer, so they move, fold and style
// together; the row wraps on narrow widths.

// ---- The filters a page keeps, as one value ----------------------------------
// What Clear resets and a saved view stores: each filter's value, its setter
// and its value when nothing is set. `also`: filters in the bar that Clear and
// saved views leave alone (the Calendar's layers); one the Admin takes off the
// bar still goes back to its default.
export type FilterState = {
  also?: FilterState;
  value: Record<string, unknown>;
  empty: Record<string, unknown>;
  apply: (value: Record<string, unknown>) => void;
};
type Field = readonly [value: unknown, set: (value: never) => void, empty: unknown];
export function useFilterSet(fields: Record<string, Field>): FilterState {
  const value = Object.fromEntries(Object.entries(fields).map(([key, [current]]) => [key, current]));
  const empty = Object.fromEntries(Object.entries(fields).map(([key, [, , none]]) => [key, none]));
  return {
    value,
    empty,
    apply: (next) => {
      for (const [key, [, set, none]] of Object.entries(fields)) (set as (value: unknown) => void)(key in next ? next[key] : none);
    },
  };
}
// Filters kept in the address (`?status=a,b`): each key's text, "" when unset.
export function paramFilters(
  keys: readonly string[],
  params: URLSearchParams,
  setParams: (next: (previous: URLSearchParams) => URLSearchParams, options: { replace: boolean }) => void,
): FilterState {
  return {
    value: Object.fromEntries(keys.map((key) => [key, params.get(key) ?? ""])),
    empty: Object.fromEntries(keys.map((key) => [key, ""])),
    apply: (value) => setParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const key of keys) {
        const text = value[key];
        if (typeof text === "string" && text) next.set(key, text);
        else next.delete(key);
      }
      return next;
    }, { replace: true }),
  };
}
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const filterStateSet = (state: FilterState | undefined) => Boolean(state && !same(state.value, state.empty));

// ---- Where a table's actions go ----------------------------------------------
// A filter row names the table whose actions sit at its right; that table's
// DataTable draws its Columns editor and Export CSV there instead of a toolbar
// of its own.
const slots = new Map<string, HTMLElement>();
const slotListeners = new Set<() => void>();
let slotVersion = 0;
const slotsChanged = () => {
  slotVersion += 1;
  for (const listener of slotListeners) listener();
};
function setSlot(table: string, element: HTMLElement | null) {
  if (element) slots.set(table, element);
  else slots.delete(table);
  slotsChanged();
}
// The ref of the element a table's actions are drawn in.
export const useSlotRef = (table: string | undefined) => useCallback((element: HTMLElement | null) => {
  if (table) setSlot(table, element);
}, [table]);
// On a phone the filter row also takes the table's own Search box, beside its
// Filters button: a slot of the same kind.
export const searchSlotOf = (table: string) => `${table}#search`;
// How many of a table's own actions are on the page now, so a phone's filter row
// with no filters offers its button only when there is something behind it.
const actionCounts = new Map<string, number>();
export function useTableHasActions(table: string | undefined): boolean {
  useFilterRowSlot(table);
  return table ? (actionCounts.get(table) ?? 0) > 0 : false;
}
export function useFilterRowSlot(table: string | undefined): HTMLElement | null {
  useSyncExternalStore(
    (listener) => {
      slotListeners.add(listener);
      return () => slotListeners.delete(listener);
    },
    () => slotVersion,
    () => slotVersion,
  );
  return table ? (slots.get(table) ?? null) : null;
}

// Whether a table's filter row has any filter set, so an empty table
// says "no rows match" only then, and otherwise what belongs in it.
const filtering = new Set<string>();
const filteringListeners = new Set<() => void>();
let filteringVersion = 0;
function setFiltering(table: string, on: boolean) {
  if (on === filtering.has(table)) return;
  if (on) filtering.add(table);
  else filtering.delete(table);
  filteringVersion += 1;
  for (const listener of filteringListeners) listener();
}
export function useTableFiltering(table: string | undefined): boolean {
  useSyncExternalStore(
    (listener) => {
      filteringListeners.add(listener);
      return () => filteringListeners.delete(listener);
    },
    () => filteringVersion,
    () => filteringVersion,
  );
  return table ? filtering.has(table) : false;
}
// Each filter row's Clear, by its table, so the table's own empty
// look can offer "Clear filters" too.
const clearers = new Map<string, () => void>();
export function clearTableFilters(table: string) {
  clearers.get(table)?.();
}

// A table's Columns editor and Export CSV: in its filter row's actions when it
// has one, else a toolbar above the table. `inline`: else in place,
// in the line it sits in (a table card's head).
export function TableActions({ table, inline = false, children }: { table?: string; inline?: boolean; children: ReactNode }) {
  const slot = useFilterRowSlot(table);
  useEffect(() => {
    if (!table) return;
    const count = (by: number) => {
      actionCounts.set(table, (actionCounts.get(table) ?? 0) + by);
      slotsChanged();
    };
    count(1);
    return () => count(-1);
  }, [table]);
  return slot ? createPortal(children, slot) : inline ? <>{children}</> : <div className="table-toolbar">{children}</div>;
}

// ---- Clear, Saved views and the actions slot -----------------------------------
// Whether any filter of a row is set, and its Clear, both told to its table too
// (its own empty look). `picks`: the layout table whose added filters it holds.
export function useFilterRowState({ table, picks: picksTable, state }: { table?: string; picks?: string; state?: FilterState }) {
  usePickedVersion();
  const picks = picksTable ? pickedFor(picksTable).filter(filterValueActive) : [];
  const active = filterStateSet(state) || picks.length > 0;
  useEffect(() => {
    if (!table) return;
    setFiltering(table, active);
    return () => setFiltering(table, false);
  }, [table, active]);
  const clear = () => {
    if (state) state.apply(state.empty);
    if (picksTable) setPickedFor(picksTable, []);
  };
  useEffect(() => {
    if (!table) return;
    clearers.set(table, clear);
    return () => {
      if (clearers.get(table) === clear) clearers.delete(table);
    };
  });
  return { active, clear };
}
export function FilterRowEnd({
  table,
  picks: picksTable,
  state,
  views = true,
  savedViews: ownViews,
  actions,
  twoRows = false,
}: {
  // The table the row filters: its saved views and actions.
  table?: string;
  // The layout table whose added filters the row holds.
  picks?: string;
  state?: FilterState;
  // Saved views, kept per table (false: the page has its own).
  views?: boolean;
  // The page's own Saved Views menu, in their place.
  savedViews?: ReactNode;
  // The page's own actions for this table (its main button).
  actions?: ReactNode;
  // FilterBar twoRows: Clear only while a filter is set, and the
  // page's actions last, after Saved views and the table's own.
  twoRows?: boolean;
}) {
  const { active, clear } = useFilterRowState({ table, picks: picksTable, state });
  const slot = useSlotRef(table);
  const clearLabel = useCopy("shared.filter-row.clear-all", "Clear All Filters");
  const savedViews = ownViews ?? (views && table && state ? <SavedViews table={table} picks={picksTable} state={state} /> : null);
  return (
    <>
      {(state || picksTable) && (!twoRows || active) && (
        <button type="button" className="filter-row-clear" disabled={!active} aria-label={clearLabel} onClick={clear}>
          <T id="shared.filter-row.clear">Clear</T>
        </button>
      )}
      {twoRows ? (
        <span className="filter-row-actions">
          {savedViews}
          <span className="filter-row-slot" ref={slot} />
          {actions && <span className="filter-row-primary">{actions}</span>}
        </span>
      ) : (
        <span className="filter-row-actions">
          {actions}
          {savedViews}
          <span className="filter-row-slot" ref={slot} />
        </span>
      )}
    </>
  );
}

// ---- Saved views, per person and table -------------------------------------------
type SavedView = { id: string; name: string; value: Record<string, unknown>; picks: TableFilterValue[] };
export const savedViewsKey = (userId: string, table: string) => `flowbase.saved-views.${userId}.${table}`;
function readViews(key: string): SavedView[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((view) => {
      if (!view || typeof view !== "object") return [];
      const { id, name, value, picks } = view as Partial<SavedView>;
      if (typeof id !== "string" || typeof name !== "string" || !value || typeof value !== "object") return [];
      const valid = Array.isArray(picks) ? picks.flatMap((pick) => tableFilterValueSchema.safeParse(pick).data ?? []) : [];
      return [{ id, name, value, picks: valid }];
    });
  } catch {
    return [];
  }
}
export function SavedViews({ table, picks: picksTable, state }: { table: string; picks?: string; state: FilterState }) {
  const userId = useAuth()?.user.id ?? "anonymous";
  const key = savedViewsKey(userId, table);
  const [views, setViews] = useState(() => readViews(key));
  useEffect(() => setViews(readViews(key)), [key]);
  usePickedVersion();
  const picks = picksTable ? pickedFor(picksTable).filter(filterValueActive) : [];
  const write = (next: SavedView[]) => {
    setViews(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage full or blocked: the views last until the page reloads.
    }
  };
  // A filter the page no longer has says nothing about the rows, so a view that
  // names one is still the one shown.
  const known = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([key]) => key in state.value));
  const current = views.find((view) => same(known(view.value), state.value) && same(view.picks, picks));
  return (
    <SavedViewsMenu views={views} current={current?.id}
      onSave={(name) => {
        const view: SavedView = { id: `view-${Date.now().toString(36)}`, name: name.slice(0, 80), value: state.value, picks };
        write([...views.filter((each) => each.name !== view.name), view]);
        return view.id;
      }}
      onPick={(id) => {
        const view = views.find((each) => each.id === id);
        if (!view) return;
        state.apply(view.value);
        if (picksTable) setPickedFor(picksTable, view.picks);
      }}
      onDelete={(id) => write(views.filter((view) => view.id !== id))} />
  );
}

// The Saved views menu (Leads' look): pick a view, "Save view"
// names the current filters, and the trash button deletes the view shown.
// Team tasks and the Sales tracker keep their views on the server
// and use this same menu.
export function SavedViewsMenu({ views, current, onPick, onSave, onDelete }: {
  views: { id: string; name: string }[];
  current?: string;
  onPick: (id: string) => void;
  onSave: (name: string) => string | void | Promise<string | void>;
  onDelete: (id: string) => void;
}) {
  const label = useCopy("shared.filter-row.saved-views", "Saved Views");
  const namePlaceholder = useCopy("shared.filter-row.view-name", "Name this view");
  const options: DropdownOption[] = views.map((view) => ({ value: view.id, label: view.name }));
  const shown = views.find((view) => view.id === current);
  return (
    <span className="saved-views">
      <Dropdown
        variant="filter"
        aria-label={label}
        placeholder={label}
        value={shown?.id ?? ""}
        options={options}
        creatable={{
          label: <T id="shared.filter-row.save-view">Save View</T>,
          placeholder: namePlaceholder,
          onCreate: onSave,
        }}
        onValueChange={onPick}
      />
      {shown && (
        <Button variant="destructive-ghost" size="icon" className="saved-views__delete" aria-label={`Delete View ${shown.name}`} title={`Delete View ${shown.name}`}
          onClick={() => onDelete(shown.id)}>
          <Trash2 size={14} aria-hidden="true" />
        </Button>
      )}
    </span>
  );
}

// ---- A date filter -----------------------------------------------------------------
// A date in a filter bar is a pill like the other filters, its
// label inside it ("From Dec 1, 2026"), never an uppercase form label.
export function DateFilter({ label, ...input }: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  useFilterWords(() => plainWords(formatBusinessDate(String(input.value ?? ""))));
  return <label className="filter-date-pill"><span>{label}</span><input type="date" {...input} /></label>;
}

// ---- A multi-select filter ----------------------------------------------------------
// "Status · 2": a multi-select filter's trigger once it has choices.
export const filterCount = (label: ReactNode, value: readonly unknown[]) =>
  value.length ? <FactText>{label}<FactDot /><b>{value.length}</b></FactText> : undefined;
// "Status" when nothing is chosen, "Status · 2" once it has choices; the list
// has a checkbox per option and a search box, which filters the options, or asks
// the server for them (`found` and `onQueryChange`, as in Dropdown).
export function MultiFilter({
  label,
  options,
  value,
  onChange,
  ...search
}: {
  label: string;
  options: DropdownOption[];
  value: string[];
  onChange: (value: string[]) => void;
} & Pick<DropdownProps, "found" | "onQueryChange">) {
  return (
    <Dropdown
      multiple
      checkboxes
      searchable
      variant="filter"
      aria-label={label}
      className={value.length ? "is-filtering" : undefined}
      placeholder={label}
      summary={filterCount(label, value) ?? label}
      options={options}
      value={value}
      onValueChange={onChange}
      {...search}
    />
  );
}
// Options from a value → label map, for a MultiFilter.
export const optionsOf = (labels: Record<string, ReactNode>, order: readonly string[] = Object.keys(labels)): DropdownOption[] =>
  order.map((value) => ({ value, label: labels[value] }));
