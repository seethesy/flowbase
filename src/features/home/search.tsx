import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import {
  SEARCH_MIN_LENGTH,
  searchResultTypeLabels,
  type SearchResult,
} from "../../../shared/search";
import { searchApi } from "../../services/search";
import { EmptyState, ErrorText, LoadingSkeleton, SearchInput } from "../../components/shared";
import { T, useCopy, LabelT, useLiveEdit } from "../../app/copy";
import { useNavigationVersion } from "../../app/navigation";
import { matchPages, searchablePages } from "../../app/page-search";
import { usePermissions } from "../../app/permissions";
import "./search.css";

// Waits for typing to pause before asking the API.
const DEBOUNCE_MS = 250;

// Global search: the app's pages, and clients, leads, events, venues, inventory
// items, vendors and recipes from one box, fuzzy enough to forgive a typo, and
// limited to what the user may see. Pages are matched here, so they show from
// the first two letters while the records are still being asked for. The arrow
// keys move between the box and the results, and Enter in the box opens the first.
export function GlobalSearch({ onOpen }: { onOpen: (path: string) => void }) {
  const searchClientsLeadsEventsVenuesPlaceholder = useCopy("search.global-search.search-clients-leads-events-venues.placeholder", "Search pages, clients, leads, events, venues, items, vendors, recipes…");
  const [search, setSearch] = useState("");
  const [state, setState] = useState<{
    query: string;
    results: SearchResult[];
    error?: string;
    loading: boolean;
  }>({ query: "", results: [], loading: false });
  const term = search.trim();
  useEffect(() => {
    if (term.length < SEARCH_MIN_LENGTH) {
      setState({ query: term, results: [], loading: false });
      return;
    }
    let active = true;
    setState((current) => ({ ...current, loading: true }));
    const timer = setTimeout(() => {
      searchApi.search(term).then(
        (results) => active && setState({ query: term, results, loading: false }),
        (error: Error) =>
          active &&
          setState({ query: term, results: [], error: error.message, loading: false }),
      );
    }, DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [term]);
  const { actor } = usePermissions();
  const { overrides, canEditLayout } = useLiveEdit();
  const version = useNavigationVersion();
  // `version`: the saved arrangement and who sees what, read inside.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const all = useMemo(() => searchablePages(actor, overrides, canEditLayout), [actor?.userId, actor?.role, actor?.roleKey, overrides, canEditLayout, version]);
  const pages = useMemo(() => matchPages(all, term), [all, term]);
  const wrap = useRef<HTMLDivElement>(null);
  const open = (path: string) => {
    onOpen(path);
    setSearch("");
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const inBox = event.target instanceof HTMLInputElement;
    const results = [...(wrap.current?.querySelectorAll<HTMLButtonElement>(".search-result") ?? [])];
    if (event.key === "Enter") {
      if (!inBox || !results.length) return;
      event.preventDefault();
      results[0].click();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const at = results.indexOf(document.activeElement as HTMLButtonElement);
    if (!inBox && at < 0) return;
    event.preventDefault();
    const next = at + (event.key === "ArrowDown" ? 1 : -1);
    if (next === -1) wrap.current?.querySelector("input")?.focus();
    else results[next]?.focus();
  };
  const ready = term.length >= SEARCH_MIN_LENGTH && state.query === term && !state.loading;
  return (
    <div ref={wrap} onKeyDown={onKeyDown}>
      <SearchInput
        value={search}
        onChange={setSearch}
        placeholder={searchClientsLeadsEventsVenuesPlaceholder} copyId="search.global-search.search-clients-leads-events-venues.placeholder"
      />
      {pages.length > 0 && (
        <section className="search-pages" aria-labelledby="search-pages-heading">
          <h3 id="search-pages-heading" className="search-heading"><T id="search.global-search.pages">Pages</T></h3>
          {pages.map((page) => (
            <button key={page.to} className="search-result" onClick={() => open(page.to)}>
              <div><strong>{page.name}</strong><span className="search-place"> · {page.place}</span></div>
              <ArrowUpRight size={17} />
            </button>
          ))}
        </section>
      )}
      {ready && <ErrorText message={state.error} />}
      {ready && pages.length > 0 && state.results.length > 0 && (
        <h3 className="search-heading"><T id="search.global-search.records">Records</T></h3>
      )}
      {term.length >= SEARCH_MIN_LENGTH && !ready && <LoadingSkeleton />}
      {ready &&
        state.results.map((result) => (
          <button
            key={`${result.type}-${result.id}`}
            className="search-result"
            onClick={() => open(result.path)}
          >
            <div>
              <strong>{result.title}</strong>
              <small>
                <LabelT id="labels.search-result-type" value={result.type}>{searchResultTypeLabels[result.type]}</LabelT>
                {result.subtitle && ` · ${result.subtitle}`}
              </small>
            </div>
            <ArrowUpRight size={17} />
          </button>
        ))}
      {(term.length < SEARCH_MIN_LENGTH || (ready && !state.error && !state.results.length && !pages.length)) && (
        <EmptyState icon={Search}
          title={term.length < SEARCH_MIN_LENGTH ? <T id="search.global-search.everything-in-one-place">Everything, in one place</T> : <T id="search.global-search.no-matching-records">No matching pages or records</T>}
        />
      )}
    </div>
  );
}
