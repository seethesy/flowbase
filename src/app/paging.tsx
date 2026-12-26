import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  hashKey,
  keepPreviousData,
  useInfiniteQuery,
  type InfiniteData,
  type QueryKey,
} from "@tanstack/react-query";
import type { Page } from "../services/core";
import { Button } from "../components/shared";
import { useLoadMeta } from "./background-data";
import { DEFAULT_STALE_MS, queryClient } from "./queryClient";
import { isRefused, renewalDue, shownRefresh, usePageVisible, useRenewal } from "./useResource";
import { backgroundDueAt, changedSince, loadingFor, loadMark, noteRefetch } from "./refetch-causes";
import { mapRecords } from "./optimistic";
import { showSaved } from "./saved-value";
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
//
// `expiresAt` (see useResource) is for rows with signed file links: the loaded
// pages, and no others, load again shortly before their first link ends.
// `ownRows`: another list's rows never stand in while this one's first page
// loads, for a list that is one record's (an album, a gallery). `pages` are the
// loaded answers, for a list whose pages say more than their rows.
export function usePagedList<T, Answer = unknown>(
  key: QueryKey,
  load: (cursor?: string) => Promise<Page<T> & Answer>,
  { expiresAt, ownRows = false, enabled = true }: { expiresAt?: (rows: T[]) => string | null | undefined; ownRows?: boolean; enabled?: boolean } = {},
) {
  const hash = hashKey(key);
  const meta = useLoadMeta();
  const rowsOf = (data: InfiniteData<Page<T>, unknown> | undefined) => data?.pages.flatMap((page) => page.rows) ?? [];
  const query = useInfiniteQuery(
    {
      queryKey: key,
      queryFn: ({ pageParam }) => loadingFor(hash, () => load(pageParam)),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (last: Page<T> & Answer) => last.next ?? undefined,
      placeholderData: ownRows ? undefined : keepPreviousData,
      staleTime: (cached) => (expiresAt && renewalDue(expiresAt(rowsOf(cached.state.data)))) ?? DEFAULT_STALE_MS,
      enabled,
      meta,
    },
    queryClient,
  );
  useRenewal(expiresAt ? hash : null, query.dataUpdatedAt, enabled, () => renewalDue(expiresAt?.(rowsOf(query.data))), () => {
    noteRefetch(hash, "renewal");
    void query.refetch({ cancelRefetch: false });
  });
  const current = useRef(hash);
  current.current = hash;
  const [waiting, setWaiting] = useState(false);
  // Loads the next page and answers every row loaded then, for a screen that goes
  // on from them. It waits for a load of the list that is under way instead of
  // cutting it off, which would lose the change that load was to bring. Throws when
  // the page doesn't load; stops when the screen has gone on to another list.
  const loadNext = async (): Promise<T[]> => {
    const pages = () => queryClient.getQueryData<InfiniteData<Page<T>, unknown>>(key)?.pages.length ?? 0;
    const before = pages();
    setWaiting(true);
    try {
      while (current.current === hash) {
        const { data, error, hasNextPage, isFetchNextPageError } = await query.fetchNextPage({ cancelRefetch: false });
        if (error && (isFetchNextPageError || isRefused(error))) throw error;
        if (!error && (!hasNextPage || pages() > before)) return rowsOf(data);
      }
      return [];
    } finally {
      setWaiting(false);
    }
  };
  const shown = query.data !== undefined;
  const shownChange = shownRefresh(hash, query.isPlaceholderData);
  // A failed next page shows its error; a failed background refetch doesn't.
  const failed = query.error && (!shown || shownChange || query.isFetchNextPageError || isRefused(query.error));
  const reload = () => {
    noteRefetch(hash, "asked");
    void query.refetch();
  };
  return {
    data: isRefused(query.error)
      ? undefined
      : query.data?.pages.flatMap((page) => page.rows),
    pages: isRefused(query.error) ? undefined : query.data?.pages,
    loading: query.isFetching && !query.isFetchingNextPage && !shown,
    refreshing: query.isFetching && !query.isFetchingNextPage && shown && shownChange,
    loadingMore: query.isFetchingNextPage || waiting,
    error: failed ? query.error?.message : undefined,
    listKey: hash,
    hasMore: query.hasNextPage,
    loadMore: () => {
      // A failure shows as `error`.
      if (query.hasNextPage && !query.isFetchingNextPage && !waiting) void loadNext().catch(() => undefined);
    },
    loadNext,
    reload,
    // Loads the loaded pages again and answers their rows, joining a load already
    // under way. Throws when the load fails.
    refresh: async (): Promise<T[]> => {
      noteRefetch(hash, "asked");
      const { data, error } = await query.refetch({ cancelRefetch: false });
      if (error) throw error;
      return rowsOf(data);
    },
    // Shows a row the API just returned (after a save) in place of the loaded
    // one, then loads the list again. A second save on the row, made before the
    // list is in, starts from the saved version, so the API doesn't refuse it.
    saved: (row: T & { id: string }) => {
      showSaved(key, (data: unknown) => mapRecords(data, new Set([row.id]), () => row), { loadsAgain: true });
      reload();
    },
    // Every row matching the current filters, fetched page by page.
    loadAll: (onProgress?: (rows: number) => void) =>
      loadEveryPage(load, onProgress),
  };
}

// A list a screen needs whole (it counts, filters, sorts or exports every row)
// that is too long for one answer: the first portion shows at once, and each
// next one is asked for as soon as the one before is in, without a click.
//
// `hasMore` says rows are still to come. The next portion waits for any other
// fetch of the list, so a reload is never cut off. One that fails leaves the rows
// with its error (`failed`) and isn't asked for again by itself: Load More under
// the rows asks, and so does the next successful load of the list; the rest then
// follows. A refusal clears the rows. A change that came while the rows were
// arriving loads the list once more when the last are in.
//
// Give a table the list as its `paging`, and name in `listKey` what the page
// filters by. `expiresAt`: see useResource.
export function useWholeList<T>(
  key: QueryKey,
  load: (cursor?: string) => Promise<Page<T>>,
  options: { expiresAt?: (rows: T[]) => string | null | undefined } = {},
) {
  type Portion = Page<T> & { mark: number };
  const { expiresAt } = options;
  const hash = hashKey(key);
  const meta = useLoadMeta();
  const visible = usePageVisible();
  const rowsOf = (data: InfiniteData<Portion, unknown> | undefined) => data?.pages.flatMap((page) => page.rows) ?? [];
  const query = useInfiniteQuery(
    {
      queryKey: key,
      queryFn: async ({ pageParam }): Promise<Portion> => {
        const mark = loadMark();
        return { ...(await loadingFor(hash, () => load(pageParam))), mark };
      },
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (last: Portion) => last.next ?? undefined,
      placeholderData: keepPreviousData,
      staleTime: (cached) => (expiresAt && renewalDue(expiresAt(rowsOf(cached.state.data)))) ?? DEFAULT_STALE_MS,
      meta,
    },
    queryClient,
  );
  const { data, isError, fetchNextPage, refetch } = query;
  const refused = isRefused(query.error);
  const shown = data !== undefined;
  const idle = query.fetchStatus === "idle";
  const hasMore = query.hasNextPage && !refused;
  const failed = hasMore && isError;
  // Every row is in, and they are this list's own.
  const complete = shown && !query.isPlaceholderData && !hasMore && !refused;

  // Whether portions came in since the list last caught up on changes.
  const arrived = useRef(false);
  useEffect(() => {
    if (!hasMore || !idle || isError) return;
    arrived.current = true;
    void fetchNextPage({ cancelRefetch: false });
  }, [hasMore, idle, isError, data, fetchNextPage]);
  const mark = data?.pages[0]?.mark;
  useEffect(() => {
    if (!complete || !idle || isError || !visible || mark === undefined || !changedSince(hash, mark)) return;
    const wait = arrived.current ? 0 : Math.max(0, backgroundDueAt(hash) - Date.now());
    const timer = setTimeout(() => {
      arrived.current = false;
      noteRefetch(hash, "ping");
      void refetch({ cancelRefetch: false });
    }, wait);
    return () => clearTimeout(timer);
  }, [complete, idle, isError, visible, mark, hash, refetch]);
  useRenewal(expiresAt ? hash : null, query.dataUpdatedAt, true, () => renewalDue(expiresAt?.(rowsOf(data))), () => {
    noteRefetch(hash, "renewal");
    void refetch({ cancelRefetch: false });
  });

  const rows = useMemo(() => (refused ? undefined : data?.pages.flatMap((page) => page.rows)), [data, refused]);
  const shownChange = shownRefresh(hash, query.isPlaceholderData);
  return {
    data: rows,
    loading: query.isFetching && !shown,
    refreshing: query.isFetching && !query.isFetchingNextPage && shown && shownChange,
    error: isError && (!shown || refused || failed || shownChange) ? query.error?.message : undefined,
    complete,
    hasMore,
    failed,
    loadingMore: hasMore && (!isError || query.isFetching),
    automatic: true as const,
    listKey: hash,
    loadMore: () => {
      if (!failed || query.isFetching) return;
      if (query.isFetchNextPageError) {
        arrived.current = true;
        void fetchNextPage({ cancelRefetch: false });
        return;
      }
      // The list itself failed to load again: its rows first, then the rest.
      noteRefetch(hash, "asked");
      void refetch({ cancelRefetch: false });
    },
    reload: () => {
      noteRefetch(hash, "asked");
      void refetch();
    },
  };
}

// "Load more" under a paged list; nothing when the list is complete.
export function LoadMore({
  list,
  label = <T id="paging.load-more.load-more">Load More</T>,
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
