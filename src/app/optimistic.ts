import { hashKey, type Query, type QueryClient, type QueryFilters, type QueryKey } from "@tanstack/react-query";
import { queryClient } from "./queryClient";
import { holdLoads, showSaved } from "./saved-value";

// Optimistic writes: a click shows its result at once instead of
// waiting for the server and a reload.
//
//   1. `apply` changes the cached data of every query `queries` picks, the moment
//      the person clicks. A load under way for them, or one that begins before
//      the save has landed, is stopped, so it can't bring the old value back,
//      and runs again after the last save on its way for them (saved-value.ts).
//   2. `save` sends the write. Saves that share a `queue` run one after another,
//      so a second click on the same line waits for the first instead of racing
//      it; the screen stays usable meanwhile.
//   3. When the save succeeds, `commit` puts the server's answer into the cached
//      data, or `reconcile` loads the touched queries on view again once (for a
//      change that can move a row in or out of a filtered list). A save with a
//      later save queued behind it leaves the screen to that later one.
//   4. When the save fails, each query gets back what it held before, unless
//      something else has changed it since (then it loads again), and the error
//      is thrown for the screen to show.
//
// The save's own "changed" ping doesn't load the data again (liveUpdates.ts):
// one click, at most one fetch.

type Touched = { query: Query; before: unknown; after: unknown };
// The data a query holds that `apply` and `commit` don't handle (no data yet, or
// useResource's marker for "nothing") is left alone: they get only objects.
const usable = (data: unknown) => data !== null && typeof data === "object";

const queues = new Map<string, { tail: Promise<unknown>; pending: number }>();

export type OptimisticWrite<R> = {
  queries: QueryFilters;
  apply: (data: unknown, key: QueryKey) => unknown;
  save: () => Promise<R>;
  commit?: (data: unknown, result: R, key: QueryKey) => unknown;
  // `commit` answers a query's whole data, so it fills one that holds none yet.
  whole?: boolean;
  reconcile?: boolean;
  queue?: string;
  client?: QueryClient;
};

export async function optimistic<R>({
  queries,
  apply,
  save,
  commit,
  whole = false,
  reconcile = false,
  queue,
  client = queryClient,
}: OptimisticWrite<R>): Promise<R> {
  const cache = client.getQueryCache();
  const matching = cache.findAll(queries);
  // Before `apply`: a stopped load puts back what the query held before it began.
  const landed = holdLoads(client, matching);
  const touched: Touched[] = [];
  for (const query of matching) {
    const before = query.state.data;
    if (!usable(before)) continue;
    const after = apply(before, query.queryKey);
    if (after === before) continue;
    client.setQueryData(query.queryKey, after);
    // As stored (structural sharing may keep unchanged parts of the old data).
    touched.push({ query, before, after: client.getQueryData(query.queryKey) });
  }

  const line = queue ? (queues.get(queue) ?? { tail: Promise.resolve(), pending: 0 }) : undefined;
  if (queue && line) {
    line.pending += 1;
    queues.set(queue, line);
  }
  const run = line ? line.tail.then(save, save) : save();
  if (line) line.tail = run.catch(() => undefined);
  const settled = () => {
    if (!queue || !line) return true;
    line.pending -= 1;
    if (line.pending === 0) queues.delete(queue);
    return line.pending === 0;
  };

  let result: R;
  try {
    result = await run;
  } catch (error) {
    const last = settled();
    const again = new Set<Query>();
    for (const { query, before, after } of touched) {
      if (last && client.getQueryData(query.queryKey) === after) client.setQueryData(query.queryKey, before);
      else again.add(query);
    }
    landed(again);
    throw error;
  }
  const last = settled();
  // Every query `queries` picked, not only those `apply` changed: a save that
  // shows nothing at once (adding a record that needs the server's id) still
  // puts the server's answer on screen.
  if (last && commit)
    for (const query of matching) {
      // Gone from the cache: someone signed out meanwhile.
      if (cache.get(query.queryHash) !== query) continue;
      const now = query.state.data;
      if (!usable(now) && !(whole && now === undefined)) continue;
      // Left alone when the answer changes nothing there (keeps it marked stale).
      const next = commit(now, result, query.queryKey);
      if (next !== now) showSaved(query.queryKey, next, { client });
    }
  // Those a screen opened meanwhile may be loading what was there before the save.
  holdLoads(client, cache.findAll(queries).filter((query) => !matching.includes(query)))();
  landed(new Set(last && reconcile ? touched.map((entry) => entry.query) : []));
  return result;
}

// Saves a setting that is all of the data under its key: `shown` changes the
// loaded setting at once, saves of the same setting run one after another, and
// the last one's answer takes its place.
export const optimisticSetting = <T extends object>(key: QueryKey, shown: (now: T) => T, save: () => Promise<T>) =>
  optimistic({
    queries: { queryKey: key, exact: true },
    apply: (now) => shown(now as T),
    save,
    commit: (_, saved) => saved,
    whole: true,
    queue: hashKey(key),
  });

// Changes, or removes (the change answers null), every object with one of these
// ids inside cached data of any shape: a list, a list's pages, a dashboard's
// sections. The cached copy is never mutated; untouched parts keep their identity.
export function mapRecords<T extends { id: string }>(
  data: unknown,
  ids: ReadonlySet<string>,
  change: (record: T) => T | null,
): unknown {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      let changed = false;
      const out: unknown[] = [];
      for (const entry of value) {
        if (entry && typeof entry === "object" && ids.has((entry as { id?: unknown }).id as string)) {
          changed = true;
          const next = change(entry as T);
          if (next) out.push(next);
          continue;
        }
        const next = walk(entry);
        if (next !== entry) changed = true;
        out.push(next);
      }
      return changed ? out : value;
    }
    if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
      let changed = false;
      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value)) {
        const next = walk(entry);
        if (next !== entry) changed = true;
        out[key] = next;
      }
      return changed ? out : value;
    }
    return value;
  };
  return walk(data);
}
