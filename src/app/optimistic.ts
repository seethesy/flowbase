import type { Query, QueryClient, QueryFilters, QueryKey } from "@tanstack/react-query";
import { queryClient } from "./queryClient";

// Optimistic writes: a click shows its result at once instead of
// waiting for the server and a reload.
//
//   1. `apply` changes the cached data of every query `queries` picks, the moment
//      the person clicks (a load under way for them is stopped, so it can't
//      overwrite the change, and runs again after the save).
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

type Touched = { key: QueryKey; before: unknown; after: unknown };
// The data a query holds that `apply` and `commit` don't handle (no data yet, or
// useResource's marker for "nothing") is left alone: they get only objects.
const usable = (data: unknown) => data !== null && typeof data === "object";

const queues = new Map<string, { tail: Promise<unknown>; pending: number }>();

export type OptimisticWrite<R> = {
  queries: QueryFilters;
  apply: (data: unknown, key: QueryKey) => unknown;
  save: () => Promise<R>;
  commit?: (data: unknown, result: R, key: QueryKey) => unknown;
  reconcile?: boolean;
  queue?: string;
  client?: QueryClient;
};

export async function optimistic<R>({
  queries,
  apply,
  save,
  commit,
  reconcile = false,
  queue,
  client = queryClient,
}: OptimisticWrite<R>): Promise<R> {
  const cache = client.getQueryCache();
  const matching = cache.findAll(queries);
  // Stopped loads restart after the save; until then the change stays on screen.
  // A stopped load puts back what the query held before it began, so the
  // change is applied once it has stopped.
  const stopped = matching.filter((query) => query.state.fetchStatus === "fetching").map((query) => query.queryKey);
  if (stopped.length)
    await Promise.all(stopped.map((key) => client.cancelQueries({ queryKey: key, exact: true })));
  const touched: Touched[] = [];
  for (const query of matching as Query[]) {
    const before = query.state.data;
    if (!usable(before)) continue;
    const after = apply(before, query.queryKey);
    if (after === before) continue;
    client.setQueryData(query.queryKey, after);
    // As stored (structural sharing may keep unchanged parts of the old data).
    touched.push({ key: query.queryKey, before, after: client.getQueryData(query.queryKey) });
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
  // Loads these queries again (those on view; the rest when next opened).
  const refetch = (keys: QueryKey[]) => {
    for (const key of new Set(keys)) void client.invalidateQueries({ queryKey: key, exact: true, refetchType: "active" });
  };

  let result: R;
  try {
    result = await run;
  } catch (error) {
    const last = settled();
    const again = [...stopped];
    for (const entry of touched) {
      const now = client.getQueryData(entry.key);
      if (last && now === entry.after) client.setQueryData(entry.key, entry.before);
      else again.push(entry.key);
    }
    refetch(again);
    throw error;
  }
  const last = settled();
  const again = [...stopped];
  if (last) {
    // Every query `queries` picked, not only those `apply` changed: a save that
    // shows nothing at once (adding a record that needs the server's id) still
    // puts the server's answer on screen.
    if (commit)
      for (const query of matching) {
        const now = client.getQueryData(query.queryKey);
        if (!usable(now)) continue;
        // Left alone when the answer changes nothing there (keeps it marked stale).
        const next = commit(now, result, query.queryKey);
        if (next !== now) client.setQueryData(query.queryKey, next);
      }
    if (reconcile) again.push(...touched.map((entry) => entry.key));
  }
  refetch(again);
  return result;
}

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
