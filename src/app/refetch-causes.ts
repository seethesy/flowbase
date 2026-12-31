import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import type { ChangeArea } from "../../shared/realtime";
import { counted } from "../../shared/plural";
import { reportDiagnostic } from "../observability";

// Why each fetch of a cached query ran, and the guards that keep an idle
// screen from fetching again and again.
//
// - The person's own fetches (a reload, a refresh, a save on the screen, a new
//   search or filter) are "asked": they run at once, show the table's refresh
//   bar and show their errors.
// - Background fetches (a live-update ping, a reconnect, the fallback timer, a
//   renewal of expiring file links, the page shown again) are silent: no bar,
//   no dimming, no error, and the rows stay until the answer replaces them.
//   The same query refetches in the background at most once every
//   BACKGROUND_FLOOR_MS; a later request waits for the floor and runs then.
//
// A diagnostic, off by default, lists each fetch with its time, cause and
// request address in the browser console. It is switched on per browser with
// `localStorage.setItem("flowbase.refetchLog", "on")` and a reload; then
// `flowbaseRefetches()` in the console shows the last 50 for the current
// screen. It keeps addresses and causes only, never record content.

export type RefetchCause =
  // First load of the data: a screen opened, a new search or filter.
  | "load"
  // The person's own action on the screen.
  | "asked"
  // The next page of a paged list.
  | "next-page"
  // This tab's own save, caught up on by the screens it covers.
  | "own-save"
  // Background causes.
  | "ping"
  | "reconnect"
  | "fallback"
  | "renewal"
  | "focus"
  // Not named by the code that fetched (e.g. a stale screen opened again).
  | "other";

const BACKGROUND: ReadonlySet<RefetchCause> = new Set(["ping", "reconnect", "fallback", "renewal", "focus"]);
export const isBackground = (cause: RefetchCause) => BACKGROUND.has(cause);

export const BACKGROUND_FLOOR_MS = 10_000;

type Noted = { cause: RefetchCause; areas?: readonly ChangeArea[] | null; at: number };
// The cause of the fetch about to run, per query (its queryHash).
const pending = new Map<string, Noted>();
// Whether the latest fetch of a query was asked for by the person.
const asked = new Map<string, boolean>();
// When each query last fetched in the background.
const lastBackground = new Map<string, number>();

// Records why the next fetch of a query runs. Call it just before the fetch.
export function noteRefetch(hash: string, cause: RefetchCause, areas?: readonly ChangeArea[] | null) {
  const now = Date.now();
  pending.set(hash, { cause, areas, at: now });
  if (cause === "asked") asked.set(hash, true);
  else if (isBackground(cause) || cause === "own-save") asked.set(hash, false);
  if (isBackground(cause)) lastBackground.set(hash, now);
}

// Whether the latest fetch of the query was the person's own: a table shows
// its refresh bar and a failure only for those.
export const askedFor = (hash: string) => asked.get(hash) === true;

// When the query may next refetch in the background.
export const backgroundDueAt = (hash: string) => (lastBackground.get(hash) ?? -Infinity) + BACKGROUND_FLOOR_MS;

// Changes against loads, in the order they came, for a list that loads in
// portions (useWholeList): each portion that lands marks the list fresh, so the
// cache alone forgets a change that came while the list was loading.
let marks = 0;
export const loadMark = () => (marks += 1);
const changed = new Map<string, number>();
export function noteChange(client: QueryClient, predicate: (query: Query) => boolean) {
  const mark = (marks += 1);
  for (const query of client.getQueryCache().findAll({ predicate })) changed.set(query.queryHash, mark);
}
// Whether the query's data changed after the load that began at `mark`.
export const changedSince = (hash: string, mark: number) => (changed.get(hash) ?? 0) > mark;

type Deferred = Noted & { client: QueryClient; due: number };
const deferred = new Map<string, Deferred>();
let deferTimer: ReturnType<typeof setTimeout> | undefined;
let waitingForView = false;

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

function scheduleDeferred() {
  clearTimeout(deferTimer);
  deferTimer = undefined;
  if (!deferred.size) return;
  const due = Math.min(...[...deferred.values()].map((entry) => entry.due));
  deferTimer = setTimeout(flushDeferred, Math.max(0, due - Date.now()));
}

function flushDeferred() {
  deferTimer = undefined;
  if (hidden()) {
    // Nothing on view: run them when the page is shown again.
    if (!waitingForView) {
      waitingForView = true;
      const onShown = () => {
        if (hidden()) return;
        document.removeEventListener("visibilitychange", onShown);
        waitingForView = false;
        flushDeferred();
      };
      document.addEventListener("visibilitychange", onShown);
    }
    return;
  }
  const now = Date.now();
  for (const [hash, entry] of [...deferred]) {
    if (entry.due > now) continue;
    deferred.delete(hash);
    const query = entry.client.getQueryCache().get(hash);
    // Fetched meanwhile, or no longer on screen: it stays marked stale and
    // loads when a screen opens it.
    if (!query || !query.state.isInvalidated || !query.isActive() || query.state.fetchStatus === "fetching") continue;
    noteRefetch(hash, entry.cause, entry.areas);
    void entry.client.refetchQueries({ queryKey: query.queryKey, exact: true, type: "active" });
  }
  scheduleDeferred();
}

// Marks what `predicate` covers stale and refetches the queries on screen, in
// the background: each at most once per BACKGROUND_FLOOR_MS, a later one
// waiting for its turn.
export function refetchInBackground(
  client: QueryClient,
  predicate: (query: Query) => boolean,
  cause: RefetchCause,
  areas?: readonly ChangeArea[] | null,
) {
  noteChange(client, predicate);
  void client.invalidateQueries({ predicate, refetchType: "none" });
  const now = Date.now();
  const due = new Set<string>();
  for (const query of client.getQueryCache().findAll({ type: "active", predicate })) {
    if (query.isDisabled()) continue;
    const next = backgroundDueAt(query.queryHash);
    if (next <= now) {
      due.add(query.queryHash);
      deferred.delete(query.queryHash);
      noteRefetch(query.queryHash, cause, areas);
    } else if (!deferred.has(query.queryHash)) {
      deferred.set(query.queryHash, { client, cause, areas, at: now, due: next });
    }
  }
  scheduleDeferred();
  if (due.size) void client.refetchQueries({ type: "active", predicate: (query) => due.has(query.queryHash) });
}

// ---- The diagnostic -----------------------------------------------

const STORAGE_KEY = "flowbase.refetchLog";
const KEPT = 200;
const SHOWN = 50;
// More background fetches of one request than this within WARN_WINDOW_MS
// logs one warning.
const WARN_AFTER = 5;
const WARN_WINDOW_MS = 30_000;

export function refetchDiagnosticOn() {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export type RefetchEntry = { time: string; screen: string; cause: string; request: string };
const entries: RefetchEntry[] = [];
const addresses = new Map<string, string>();
const recent = new Map<string, { at: number; cause: string }[]>();
const warned = new Set<string>();
// The query whose load is running its synchronous part (see loadingFor).
let loadingHash: string | undefined;

const currentScreen = () => {
  if (typeof location === "undefined") return "";
  const route = location.hash.replace(/^#/, "").split("?")[0];
  return route || location.pathname;
};

// An address without its values: the path and the names of its parameters.
export function addressOnly(path: string) {
  const [route, search] = path.split("?");
  if (!search) return route;
  return `${route}?${[...new URLSearchParams(search).keys()].join("&")}`;
}

// A query key's plain name segments (never search text or other values).
const keyName = (key: QueryKey) => {
  const names: string[] = [];
  for (const part of key.slice(0, 2)) {
    if (typeof part !== "string" || !/^[a-z][a-z0-9-]*$/.test(part)) break;
    names.push(part);
  }
  return names.join(" ") || "(unnamed)";
};

// Runs a query's load so the requests it starts are credited to it.
export function loadingFor<T>(hash: string, load: () => T): T {
  const before = loadingHash;
  loadingHash = hash;
  try {
    return load();
  } finally {
    loadingHash = before;
  }
}

// Called by the API client for each request it sends.
export function noteRequest(path: string) {
  if (loadingHash && refetchDiagnosticOn()) addresses.set(loadingHash, addressOnly(path));
}

// The last SHOWN fetches on the current screen (all screens with `all`).
export function refetchEntries(all = false) {
  const screen = currentScreen();
  return (all ? entries : entries.filter((entry) => entry.screen === screen)).slice(-SHOWN);
}

function causeOf(query: Query, fetchMore: boolean): string {
  const noted = pending.get(query.queryHash);
  pending.delete(query.queryHash);
  if (fetchMore) return "next-page";
  if (noted && Date.now() - noted.at < 2_000) {
    if (noted.cause === "ping") return noted.areas ? `ping (${noted.areas.join(", ")})` : "ping (all areas)";
    return noted.cause;
  }
  return query.state.data === undefined ? "load" : "other";
}

function record(query: Query, fetchMore: boolean) {
  const cause = causeOf(query, fetchMore);
  const now = Date.now();
  // The address is known once the load has started; read it when shown.
  const hash = query.queryHash;
  const fallback = keyName(query.queryKey);
  const entry: RefetchEntry = { time: new Date(now).toISOString(), screen: currentScreen(), cause, request: fallback };
  Object.defineProperty(entry, "request", { enumerable: true, get: () => addresses.get(hash) ?? fallback });
  entries.push(entry);
  if (entries.length > KEPT) entries.splice(0, entries.length - KEPT);
  console.info(`[refetch] ${entry.time} ${cause} ${entry.request}`);
  const base = cause.split(" ")[0] as RefetchCause;
  if (!isBackground(base) && base !== "other") return;
  const list = (recent.get(hash) ?? []).filter((item) => now - item.at < WARN_WINDOW_MS);
  list.push({ at: now, cause });
  recent.set(hash, list);
  if (list.length > WARN_AFTER && !warned.has(hash)) {
    warned.add(hash);
    const causes = [...new Set(list.map((item) => item.cause))].join(", ");
    const message = `[refetch] ${entry.request} fetched ${counted(list.length, "time")} in 30 seconds without the person acting (${causes}) on ${entry.screen}`;
    console.warn(message);
    reportDiagnostic(message, { request: entry.request, screen: entry.screen, causes });
  }
}

// Starts the diagnostic when this browser has it switched on; returns a
// function that stops it.
export function startRefetchDiagnostic(client: QueryClient) {
  if (!refetchDiagnosticOn()) return () => {};
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "fetch") return;
    const meta = event.action.meta as { fetchMore?: unknown } | undefined;
    record(event.query, Boolean(meta?.fetchMore));
  });
  const show = () => console.table(refetchEntries());
  (globalThis as { flowbaseRefetches?: () => void }).flowbaseRefetches = show;
  console.info(`[refetch] Refetch log on. flowbaseRefetches() lists the last ${SHOWN} on this screen; localStorage.removeItem("${STORAGE_KEY}") and a reload turn it off.`);
  return () => {
    unsubscribe();
    delete (globalThis as { flowbaseRefetches?: () => void }).flowbaseRefetches;
  };
}

// Tests only.
export function resetRefetchCauses() {
  pending.clear();
  asked.clear();
  lastBackground.clear();
  deferred.clear();
  changed.clear();
  clearTimeout(deferTimer);
  deferTimer = undefined;
  entries.length = 0;
  addresses.clear();
  recent.clear();
  warned.clear();
}
