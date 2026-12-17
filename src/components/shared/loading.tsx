import { useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { QueryClientContext, useIsFetching } from "@tanstack/react-query";
import { queryClient } from "../../app/queryClient";
import { T } from "../../app/copy";
import "./loading.css";

// One loading indicator for the whole app. A thin bar across
// the top of the content area moves while anything on the page is loading
// (a lazy page, a record's data, a table, a document), and the part that is
// still loading shows a spinner with a short line ("Loading…", "Loading
// proposal…") in its place. Neither shows for loads faster than
// LOADING_DELAY_MS, so a fast page doesn't flash. Both stop moving for
// prefers-reduced-motion (loading.css).

export const LOADING_DELAY_MS = 200;

// True once `ms` has passed since the component mounted.
export function useDelayedFlag(ms = LOADING_DELAY_MS) {
  const [passed, setPassed] = useState(ms <= 0);
  useEffect(() => {
    if (ms <= 0) return;
    const timer = setTimeout(() => setPassed(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return passed;
}

// How many in-place indicators are on screen; the top bar runs while any is.
let mounted = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const loadingParts = () => mounted;

function useLoadingSignal() {
  useEffect(() => {
    mounted += 1;
    notify();
    return () => {
      mounted -= 1;
      notify();
    };
  }, []);
}

// The in-place indicator: a spinner and a line saying what is loading. Its
// accessible name stays "Loading records" (a stable name); it is a
// live region, so screen readers hear its text, "Loading…" by default, which is
// in the page from the start and shown after the delay.
export function LoadingIndicator({ label, compact = false }: { label?: ReactNode; compact?: boolean }) {
  useLoadingSignal();
  const shown = useDelayedFlag();
  return (
    <div
      className={`loading-indicator${compact ? " loading-indicator--compact" : ""}${shown ? " loading-indicator--shown" : ""}`}
      role="status"
      aria-label="Loading records"
      data-loading=""
    >
      {shown && <span className="loading-spinner" aria-hidden="true" />}
      <span className={shown ? "loading-text" : "sr-only"}>
        {label ?? <T id="shared.loading.default">Loading…</T>}
      </span>
    </div>
  );
}

// The top bar (in the app shell): runs while data the page asked for is still
// arriving or an in-place indicator is on screen, after the delay.
export function TopLoadingBar() {
  // Only first loads: a background refresh of data already on screen (a
  // renewed download link, a poll) doesn't run the bar.
  // The page's query client (the app's own when no provider is above).
  const client = useContext(QueryClientContext) ?? queryClient;
  const fetching = useIsFetching({ predicate: (query) => query.state.data === undefined }, client);
  const parts = useSyncExternalStore(subscribe, loadingParts, loadingParts);
  const busy = fetching > 0 || parts > 0;
  return busy ? <TopLoadingBarShown /> : null;
}

function TopLoadingBarShown() {
  const shown = useDelayedFlag();
  if (!shown) return null;
  return (
    <div className="top-loading-bar" data-loading-bar="" aria-hidden="true">
      <span className="top-loading-bar__runner" />
    </div>
  );
}

// A table loading again with rows on screen because the person asked
// (another filter or search, a reload) keeps its rows, dimmed (the table's
// aria-busy, loading.css), under this thin bar across its top, instead of the
// spinner. After the delay, so a fast refetch doesn't flash. A background
// refresh (a live update, the fallback timer) shows neither.
export function TableRefreshBar() {
  const shown = useDelayedFlag();
  if (!shown) return null;
  return (
    <div className="table-refresh-bar" data-refreshing="" aria-hidden="true">
      <span className="top-loading-bar__runner" />
    </div>
  );
}
