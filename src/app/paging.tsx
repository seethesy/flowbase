import { useEffect, useState, type ReactNode } from "react";
import {
  hashKey,
  keepPreviousData,
  useInfiniteQuery,
  type QueryKey,
} from "@tanstack/react-query";
import type { Page } from "../services/core";
import { Button } from "../components/shared";
import { useLoadMeta } from "./background-data";
import { queryClient } from "./queryClient";
import { isRefused, shownRefresh } from "./useResource";
import { loadingFor, noteRefetch } from "./refetch-causes";
import { T } from "./copy";

// Every row a list's `load` returns, walking its pages from the first (
// Export CSV writes the whole filtered list, not just the pages on screen). Each
// request is an ordinary page of the list endpoint, so none outgrows the Worker's
// CPU budget. onProgress gets the number of rows fetched so far. Any failed page
// rejects the whole walk.
export async function loadEveryPage<T>(
  load: (cursor?: string) => Promise<Page<T>>,
  onProgress?: (rows: number) => void,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await load(cursor);
    rows.push(...page.rows);
    onProgress?.(rows.length);
    if (!page.next) return rows;
    if (seen.has(page.next))
      throw new Error("The list kept returning the same page. Please retry.");
    seen.add(page.next);
    cursor = page.next;
  }
}

// A list screen's rows, one API page at a time, cached by TanStack
// Query. `key` names the list and must include every filter `load`
// sends; a new key loads its first page and loadMore appends the next. The rows
// for the previous filters stay on screen while the new first page loads, and a
// response for filters that have since changed never replaces the newer list.
// `loading` is only the first load (no rows yet); a re-fetch the person asked
// for with rows on screen (other filters, a search, a reload) is `refreshing`,
// which tables show by dimming their rows under a thin bar instead of a
// spinner. A background refetch (refetch-causes.ts) shows nothing: the rows
// stay at full strength until its answer replaces them, and a failure keeps
// them. `listKey` names the list, so a table starts again at page 1 only for
// a new list, not when a refresh changes its rows.
export function usePagedList<T>(
  key: QueryKey,
  load: (cursor?: string) => Promise<Page<T>>,
) {
  const hash = hashKey(key);
  const meta = useLoadMeta();
  const query = useInfiniteQuery(
    {
      queryKey: key,
      queryFn: ({ pageParam }) => loadingFor(hash, () => load(pageParam)),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (last: Page<T>) => last.next ?? undefined,
      placeholderData: keepPreviousData,
      meta,
    },
    queryClient,
  );
  const shown = query.data !== undefined;
  const shownChange = shownRefresh(hash, query.isPlaceholderData);
  // A failed next page shows its error; a failed background refetch doesn't.
  const failed = query.error && (!shown || shownChange || query.isFetchNextPageError || isRefused(query.error));
  return {
    data: isRefused(query.error)
      ? undefined
      : query.data?.pages.flatMap((page) => page.rows),
    loading: query.isFetching && !query.isFetchingNextPage && !shown,
    refreshing: query.isFetching && !query.isFetchingNextPage && shown && shownChange,
    loadingMore: query.isFetchingNextPage,
    error: failed ? query.error?.message : undefined,
    listKey: hash,
    hasMore: query.hasNextPage,
    loadMore: () => {
      if (query.hasNextPage && !query.isFetchingNextPage)
        void query.fetchNextPage();
    },
    reload: () => {
      noteRefetch(hash, "asked");
      void query.refetch();
    },
    // Every row matching the current filters, fetched page by page.
    loadAll: (onProgress?: (rows: number) => void) =>
      loadEveryPage(load, onProgress),
  };
}

// "Load more" under a paged list; nothing when the list is complete.
export function LoadMore({
  list,
  label = <T id="paging.load-more.load-more">Load more</T>,
}: {
  list: { hasMore: boolean; loadingMore: boolean; loadMore: () => void };
  label?: ReactNode;
}) {
  if (!list.hasMore) return null;
  return (
    <p className="load-more">
      <Button
        variant="outline"
        disabled={list.loadingMore}
        onClick={list.loadMore}
      >
        {list.loadingMore ? <T id="paging.load-more.loading">Loading…</T> : label}
      </Button>
    </p>
  );
}

// The value after it has stopped changing for `delay` ms, so typing into a
// search box sends one request rather than one per keystroke.
export function useDebounced<T>(value: T, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

// A paged table's Search box (DataTable's `search`) and the text to
// send its list route as `search` once typing pauses (undefined when empty),
// so the whole list is searched, not only the pages loaded. Not kept between
// visits.
export function usePagedSearch() {
  const [value, setValue] = useState("");
  const term = useDebounced(value.trim());
  return { search: { value, onChange: setValue }, term: term || undefined };
}
