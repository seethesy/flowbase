import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  hashKey,
  keepPreviousData,
  useQuery,
  type QueryKey,
} from "@tanstack/react-query";
import { askedFor, BACKGROUND_FLOOR_MS, loadingFor, noteRefetch } from "./refetch-causes";
import { useLoadMeta } from "./background-data";
import { DEFAULT_STALE_MS, queryClient, REFERENCE_STALE_MS } from "./queryClient";
import { showSaved } from "./saved-value";
import { ApiRequestError } from "../services/core";

export type ResourceOptions<T = unknown> = {
  // A list several forms on one page use (clients, venues, sections): reused
  // for a few minutes instead of fetched again by each form.
  reference?: boolean;
  // Keep showing the last result while a new key loads (a search as you type).
  // Off by default, so a page never shows one record while loading another.
  keepPrevious?: boolean;
  enabled?: boolean;
  // Data that goes bad at a known time, e.g. signed download links:
  // returns when the loaded data expires. The data is renewed shortly before
  // then while the page is visible, and at once when a page that was hidden
  // past it is shown again. Nothing runs while the page is hidden or after the
  // screen unmounts.
  expiresAt?: (data: T) => string | null | undefined;
  // A copy already known to be out of date when the screen opens isn't shown: the
  // screen loads as if there were none. Without it such a copy shows until the
  // answer replaces it.
  skipOutdated?: boolean;
};

// Renew expiring data this long before it expires, so a link is never handed
// out in its last seconds.
export const RENEW_BEFORE_MS = 30_000;
// A renewal that comes back already inside the renewal window (the device
// clock is off, or the server handed out short links) tries again after a
// pause that starts at BACKGROUND_FLOOR_MS and doubles each time, up to this.
export const RENEW_MAX_PAUSE_MS = 5 * 60_000;

const subscribeVisibility = (listener: () => void) => {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
};
const pageVisible = () => document.visibilityState !== "hidden";
export const usePageVisible = () => useSyncExternalStore(subscribeVisibility, pageVisible, () => true);

// Whether a refetch of data already on screen shows (the table's refresh bar,
// a failure): only for the person's own fetches, i.e. a new search or filter
// (the previous result kept meanwhile) or a reload they asked for. A
// background refetch keeps what is on screen and shows nothing, failures
// included; the next one tries again.
export const shownRefresh = (hash: string, placeholder: boolean) => placeholder || askedFor(hash);

// Data the reader may no longer see: after an access change or
// another user's archive, a refetch answers 403 or 404, and the copy loaded
// before must not stay on screen.
export const isRefused = (error: unknown) =>
  error instanceof ApiRequestError &&
  (error.status === 403 || error.status === 404);

// TanStack Query refuses undefined as a result; loaders that have nothing to
// fetch return undefined, stored as this marker.
const nothing = Symbol("nothing");

// Milliseconds until data that ends at `at` should be renewed; undefined when it
// doesn't end.
export const renewalDue = (at: string | null | undefined) =>
  at ? Math.max(0, Date.parse(at) - RENEW_BEFORE_MS - Date.now()) : undefined;

// Loads data from the API for a screen (ADR-01). `key` names the data
// — the same key anywhere on the page shares one request and one cached copy —
// so it must include every input `load` uses.
export function useResource<T>(
  key: QueryKey,
  load: () => Promise<T>,
  options: ResourceOptions<T> = {},
) {
  const { expiresAt } = options;
  const hash = hashKey(key);
  const meta = useLoadMeta();
  // Milliseconds until the loaded data should be renewed; undefined when it
  // doesn't expire.
  const renewIn = (stored: unknown) => {
    if (!expiresAt || stored === undefined || stored === nothing) return;
    return renewalDue(expiresAt(stored as T));
  };
  // Typed loosely: TanStack passes its Query, whose cached data may be `nothing`.
  type Cached = { state: { data: unknown } };
  const query = useQuery(
    {
      queryKey: key,
      queryFn: async () => {
        const data = await loadingFor(hash, load);
        return data === undefined ? nothing : data;
      },
      staleTime: expiresAt
        ? (cached: Cached) => renewIn(cached.state.data) ?? DEFAULT_STALE_MS
        : options.reference
          ? REFERENCE_STALE_MS
          : // Spelled out: an explicit undefined would override the client's
            // default and make the data stale at once.
            DEFAULT_STALE_MS,
      placeholderData: options.keepPrevious ? keepPreviousData : undefined,
      enabled: options.enabled,
      meta,
    },
    queryClient,
  );
  // The copy there was when the screen opened: whether it was out of date, and
  // whether it had expired.
  const opened = useRef<{ hash: string; outdated: number | null; expired: number | null }>({ hash: "", outdated: null, expired: null });
  if (opened.current.hash !== hash) {
    const state = options.skipOutdated || expiresAt ? queryClient.getQueryState(key) : undefined;
    const at = expiresAt && state?.data !== undefined && state.data !== nothing ? expiresAt(state.data as T) : null;
    opened.current = {
      hash,
      outdated: options.skipOutdated && state?.isInvalidated ? state.dataUpdatedAt : null,
      expired: state && at && Date.parse(at) <= Date.now() ? state.dataUpdatedAt : null,
    };
  }
  // Only its first renewal is waited for, so what a screen opened with it stays.
  if (!query.isFetching || query.dataUpdatedAt !== opened.current.expired) opened.current.expired = null;
  // When the load fails, the copy there is shows after all.
  const skipped = !query.isError && query.dataUpdatedAt === opened.current.outdated;
  useRenewal(expiresAt ? hash : null, query.dataUpdatedAt, options.enabled !== false, () => renewIn(query.data), (loadedAt) => {
    // Another screen on the same data renewed it already, or is renewing it.
    const state = queryClient.getQueryState(key);
    if (state && (state.fetchStatus === "fetching" || state.dataUpdatedAt !== loadedAt)) return;
    noteRefetch(hash, "renewal");
    void query.refetch({ cancelRefetch: false });
  });
  const unwrap = (stored: unknown) =>
    stored === nothing ? undefined : (stored as T | undefined);
  const data = isRefused(query.error) || skipped ? undefined : unwrap(query.data);
  const shownChange = shownRefresh(hash, query.isPlaceholderData);
  // `loading` is only the first load (nothing to show yet); loading
  // again with data on screen (a reload, a kept previous result) is
  // `refreshing`, so a screen keeps what it shows instead of a spinner.
  const shown = query.data !== undefined && !skipped;
  // The failed load's HTTP status and request reference, so a record
  // page can tell "you can't open this" (403) from other errors.
  // A failed background refetch keeps the data and shows nothing.
  const error = query.error && (!shown || shownChange || isRefused(query.error)) ? query.error : null;
  const failure = error instanceof ApiRequestError ? error : null;
  return {
    data,
    error: error?.message,
    errorStatus: failure?.status,
    errorReference: failure?.requestId ?? undefined,
    // The lead an event's address names (the API's 404 carries it).
    errorLeadId: failure?.leadId ?? undefined,
    loading:
      !shown && (query.isFetching || (query.isPending && options.enabled !== false)),
    refreshing: shown && query.isFetching && shownChange,
    // The data there when the screen opened has expired, and new data is on its way.
    renewing: opened.current.expired !== null,
    reload: () => {
      noteRefetch(hash, "asked");
      void query.refetch();
    },
    // Loads the data again and returns it, joining a load already under way
    // instead of starting another. Throws when the load fails.
    refresh: async () => {
      noteRefetch(hash, "asked");
      const cached = queryClient.getQueryCache().get(hash);
      const result = await query.refetch({ cancelRefetch: false });
      if (cached?.state.fetchStatus !== "fetching") {
        if (result.error) throw result.error;
        return unwrap(result.data);
      }
      // A save stopped that load and started a new one: its answer is the one to
      // wait for. Joined on the data itself, as the screen may show another record by now.
      while (cached.state.fetchStatus === "fetching") await cached.fetch().catch(() => undefined);
      if (cached.state.error) throw cached.state.error;
      return unwrap(cached.state.data as Awaited<typeof result>["data"]);
    },
    // Shows a value the API just returned (after a save). It refetches only when
    // a load was under way, whose answer may be older (saved-value.ts).
    replace: (value: T) => {
      showSaved(key, value === undefined ? nothing : value);
    },
    // Changes part of the copy there is when it is called, which may be newer
    // than the `data` a handler started from. Changes nothing before the first
    // load, which starts again so that it brings what was saved.
    update: (change: (current: T) => T) => {
      showSaved(key, (stored: unknown) => (stored === undefined || stored === nothing ? stored : change(stored as T)));
    },
  };
}

// Renews expiring data shortly before it expires while the page is visible,
// and at once when a page hidden past that is shown again. A renewal that
// comes back still due waits BACKGROUND_FLOOR_MS, then twice that, and so on up
// to RENEW_MAX_PAUSE_MS, so a wrong device clock never makes it refetch every
// second. `hash` is null for data that doesn't expire.
export function useRenewal(
  hash: string | null,
  loadedAt: number,
  enabled: boolean,
  wait: () => number | undefined,
  renew: (loadedAt: number) => void,
) {
  const visible = usePageVisible();
  const state = useRef<{ hash: string | null; tries: number; lastAt?: number }>({ hash, tries: 0 });
  const latest = useRef({ wait, renew });
  latest.current = { wait, renew };
  useEffect(() => {
    if (!hash || !enabled || !visible || !loadedAt) return;
    if (state.current.hash !== hash) state.current = { hash, tries: 0 };
    const current = state.current;
    const due = latest.current.wait();
    if (due === undefined) return;
    if (due > 0) current.tries = 0;
    // Still due after the last load: pause, longer each time.
    const pause = Math.min(BACKGROUND_FLOOR_MS * 2 ** current.tries, RENEW_MAX_PAUSE_MS);
    const delay = due > 0 ? due : Math.max(0, (current.lastAt ?? loadedAt) + pause - Date.now());
    const timer = setTimeout(() => {
      if (due === 0) current.tries += 1;
      current.lastAt = Date.now();
      latest.current.renew(loadedAt);
    }, delay);
    return () => clearTimeout(timer);
  }, [hash, loadedAt, enabled, visible]);
}
