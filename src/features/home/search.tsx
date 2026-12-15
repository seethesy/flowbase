import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import {
  SEARCH_MIN_LENGTH,
  searchResultTypeLabels,
  type SearchResult,
} from "../../../shared/search";
import { searchApi } from "../../services/search";
import { EmptyState, ErrorText, LoadingSkeleton, SearchInput } from "../../components/shared";
import { T, useCopy, LabelT } from "../../app/copy";
import "./search.css";

// Waits for typing to pause before asking the API.
const DEBOUNCE_MS = 250;

// Global search: clients, leads, events, venues, inventory items,
// vendors and recipes from one box, fuzzy enough to forgive a typo, and limited to
// what the user may see.
export function GlobalSearch({ onOpen }: { onOpen: (path: string) => void }) {
  const searchClientsLeadsEventsVenuesPlaceholder = useCopy("search.global-search.search-clients-leads-events-venues.placeholder", "Search clients, leads, events, venues, items, vendors, recipes…");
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
  const ready = term.length >= SEARCH_MIN_LENGTH && state.query === term && !state.loading;
  return (
    <>
      <SearchInput
        value={search}
        onChange={setSearch}
        placeholder={searchClientsLeadsEventsVenuesPlaceholder} copyId="search.global-search.search-clients-leads-events-venues.placeholder"
      />
      {ready && <ErrorText message={state.error} />}
      {term.length >= SEARCH_MIN_LENGTH && !ready && <LoadingSkeleton />}
      {ready &&
        state.results.map((result) => (
          <button
            key={`${result.type}-${result.id}`}
            className="search-result"
            onClick={() => {
              onOpen(result.path);
              setSearch("");
            }}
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
      {(term.length < SEARCH_MIN_LENGTH || (ready && !state.error && !state.results.length)) && (
        <EmptyState
          title={term.length < SEARCH_MIN_LENGTH ? <T id="search.global-search.everything-in-one-place">Everything, in one place</T> : <T id="search.global-search.no-matching-records">No matching records</T>}
          description={
            term.length < SEARCH_MIN_LENGTH
              ? <T id="search.global-search.type-a-name-email-phone">Type a name, email, phone number or item code to begin.</T>
              : <T id="search.global-search.try-another-spelling-or-part">Try another spelling, or part of the name.</T>
          }
        />
      )}
    </>
  );
}
