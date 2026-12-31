import { isValidElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { UNSAFE_DataRouterContext as DataRouterContext, useBlocker, useLocation } from "react-router-dom";
import { MoreHorizontal, SlidersHorizontal, X } from "lucide-react";
import { filterValueActive } from "../../shared/table-filters";
import { keyHistoryEntry } from "../app/back-state";
import { T, useCopy } from "../app/copy";
import { useNavigate } from "../app/use-navigate";
import { filterStateSet, same, SavedViews, searchSlotOf, useFilterRowState, useSlotRef, useTableHasActions, type FilterState } from "./filter-row";
import { FilterWordsContext, listWords, type FilterWords } from "./filter-words";
import { DetailDrawer } from "./shared/detail-drawer";
import { pickedFor, setPickedFor, useBarParts, usePickedVersion, type BarPart } from "./table-filters";
import { Button } from "./ui/button";
import "./phone-filters.css";

// A filter row on a phone: the search box and one Filters button beside it with
// how many filters are in use, a chip for each of them in one row that scrolls
// sideways, then the page's own button. The Filters button opens a sheet with
// every filter one under the other, Saved Views, the table's Columns and Export
// CSV, Clear and Show Results. The list behind it follows each change. FilterBar
// draws it at phone width, so every page with a filter row has it.

type BarFilter = NonNullable<BarPart["filter"]>;
// The filter the page keeps its search in stays on the page, as the search box.
const isSearch = (filter: BarFilter) => filter.keys.includes("search");
// How many rows the filters leave ("40 ingredients").
const isCount = ({ node }: BarPart) => isValidElement<{ className?: string }>(node) && /\bresult-count\b/.test(node.props.className ?? "");

export function PhoneFilterRow({ table, rowKey, actionsOf, blockId, state, clear: clears, views, savedViews, actions, children }: {
  // The layout table whose added filters the bar holds, or the row its parts are kept under.
  table?: string;
  rowKey?: string;
  // The table whose actions and Saved Views it takes.
  actionsOf?: string;
  blockId?: string;
  state?: FilterState;
  clear: boolean;
  views: boolean;
  savedViews?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const parts = useBarParts({ table, rowKey, children });
  usePickedVersion();
  const picks = table ? pickedFor(table).filter(filterValueActive) : [];
  useFilterRowState({ table: actionsOf, picks: table, state: clears ? state : undefined });
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const [wordsOf, report] = useReportedWords();
  const button = useRef<HTMLButtonElement>(null);
  const actionsRef = useSlotRef(actionsOf);
  const searchRef = useSlotRef(actionsOf && searchSlotOf(actionsOf));
  const hasActions = useTableHasActions(actionsOf);
  const more = useCopy("shared.phone-filters.more", "More");

  const search = parts.filter((part) => part.filter && isSearch(part.filter));
  const filters = parts.flatMap((part) => (part.filter && !part.filter.view && !isSearch(part.filter) ? [{ ...part, filter: part.filter }] : []));
  const count = parts.filter(isCount);
  // Buttons and switches of view: not filters, so they stay on the page.
  const rest = parts.filter((part) => !isCount(part) && (!part.filter || part.filter.view));
  const viewsMenu = savedViews ?? (views && clears && actionsOf && state ? <SavedViews table={actionsOf} picks={table} state={state} /> : null);
  const filtered = filters.length > 0 || Boolean(viewsMenu);

  const inUse = filters.filter(({ filter }) => (filter.field
    ? picks.some((pick) => pick.field === filter.field)
    : state !== undefined && filter.keys.some((key) => !same(state.value[key], state.empty[key]))));
  const remove = (filter: BarFilter) => {
    if (filter.field && table) setPickedFor(table, pickedFor(table).filter((pick) => pick.field !== filter.field));
    else if (state) state.apply({ ...state.value, ...Object.fromEntries(filter.keys.map((key) => [key, state.empty[key]])) });
    button.current?.focus();
  };
  const clearAll = () => {
    if (state) state.apply(state.empty);
    if (table) setPickedFor(table, []);
  };
  const clearLabel = useCopy("shared.filter-row.clear-all", "Clear All Filters");
  const inUseLabel = useCopy("shared.phone-filters.in-use", "Filters in Use");

  // One copy of the filters: in the sheet while it is open, else out of sight,
  // where they still say what is chosen in them for the chips.
  const controls = (
    <>
      {filters.map(({ key, node, filter }) => (
        <div key={key} className="filter-sheet__filter"><ReportedFilter id={filter.id} report={report}>{node}</ReportedFilter></div>
      ))}
      {viewsMenu && <div className="filter-sheet__views">{viewsMenu}</div>}
      {actionsOf && <div className="filter-sheet__actions" ref={actionsRef} />}
    </>
  );
  return (
    <div className="filter-row filter-row--phone" data-filter-row={actionsOf} data-block={blockId}>
      <div className="phone-filters">
        {search.length > 0
          ? <div className="phone-filters__search">{search.map((part) => part.node)}</div>
          // The table's own Search box, when it has one.
          : actionsOf && <div className="phone-filters__search" ref={searchRef} />}
        {(filtered || hasActions) && (
          <Button ref={button} variant="outline" size={filtered ? "default" : "icon"} className="phone-filters__button" aria-label={filtered ? undefined : more}
            aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
            {filtered
              ? <><SlidersHorizontal size={16} aria-hidden="true" /><span><T id="shared.phone-filters.filters">Filters</T>{inUse.length > 0 && <> <b className="phone-filters__count">{inUse.length}</b></>}</span></>
              : <MoreHorizontal size={18} aria-hidden="true" />}
          </Button>
        )}
        {rest.length > 0 && <div className="phone-filters__views">{rest.map((part) => <span key={part.key} className="phone-filters__view">{part.node}</span>)}</div>}
      </div>
      {inUse.length > 0 && (
        <ul className="filter-chips" aria-label={inUseLabel}>
          {inUse.map(({ key, filter }) => <FilterChip key={key} name={filter.name} words={wordsOf(filter.id)} onRemove={() => remove(filter)} />)}
        </ul>
      )}
      {actions && <div className="phone-filters__actions">{actions}</div>}
      {open ? (
        <DetailDrawer open sheet="bottom" closeButton onClose={close}
          title={filtered ? <T id="shared.phone-filters.filters">Filters</T> : more}
          description={count.length ? count.map((part) => part.node) : undefined}
          footer={filtered && <>
            <Button variant="outline" aria-label={clearLabel} disabled={!filterStateSet(state) && !picks.length} onClick={clearAll}><T id="shared.filter-row.clear">Clear</T></Button>
            <Button onClick={close}><T id="shared.phone-filters.show-results">Show Results</T></Button>
          </>}>
          <div className="filter-sheet">{controls}</div>
          <BackCloses onBack={close} />
        </DetailDrawer>
      ) : <div hidden>{controls}</div>}
    </div>
  );
}

// ---- Chips --------------------------------------------------------------------
// What each filter's controls say is chosen, by filter.
type Reported = ReadonlyMap<string, ReadonlyMap<string, FilterWords>>;
type ReportWords = (filter: string, control: string, words: FilterWords | null) => void;
function useReportedWords(): [(filter: string) => FilterWords | null, ReportWords] {
  const [reported, setReported] = useState<Reported>(new Map());
  const report = useCallback<ReportWords>((filter, control, words) => setReported((current) => {
    if (!words && !current.get(filter)?.has(control)) return current;
    const controls = new Map(current.get(filter));
    if (words) controls.set(control, words);
    else controls.delete(control);
    return new Map(current).set(filter, controls);
  }), []);
  return [(filter) => listWords([...(reported.get(filter)?.values() ?? [])]), report];
}
function ReportedFilter({ id, report, children }: { id: string; report: ReportWords; children: ReactNode }) {
  const words = useCallback((control: string, said: FilterWords | null) => report(id, control, said), [id, report]);
  return <FilterWordsContext.Provider value={words}>{children}</FilterWordsContext.Provider>;
}

function FilterChip({ name, words, onRemove }: { name: string; words: FilterWords | null; onRemove: () => void }) {
  const remove = useCopy("shared.phone-filters.remove", "Remove {name} Filter", { name });
  // Some choices already name their filter ("Sort: Client").
  const named = words?.text.toLowerCase().startsWith(`${name.toLowerCase()}:`);
  return (
    <li className="filter-chip">
      <span className="filter-chip__words" title={words ? (named ? words.text : `${name}: ${words.text}`) : name}>
        {words ? <>{!named && <>{name}: </>}{words.node}</> : name}
      </span>
      <button type="button" className="filter-chip__remove" aria-label={remove} onClick={onRemove}><X size={14} aria-hidden="true" /></button>
    </li>
  );
}

// ---- Back ---------------------------------------------------------------------
// Back closes the open sheet and leaves the page as it is, its address with it.
// Outside the app's router (a page drawn alone in a test) there is no Back.
function BackCloses({ onBack }: { onBack: () => void }) {
  return useContext(DataRouterContext) ? <HeldBack onBack={onBack} /> : null;
}
function HeldBack({ onBack }: { onBack: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  // The tab's first page, or one opened by typing its address, has no step of the
  // app's before it, and Back out of the app can't be held: the page gets a step
  // of its own.
  const first = useRef(!((window.history.state as { idx?: number | null } | null)?.idx ?? 0));
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    keyHistoryEntry();
    navigate(location, { state: location.state });
  }, [navigate, location]);
  const back = useBlocker(({ historyAction }) => historyAction === "POP");
  useEffect(() => {
    if (back.state !== "blocked") return;
    back.reset();
    onBack();
  }, [back, onBack]);
  return null;
}
