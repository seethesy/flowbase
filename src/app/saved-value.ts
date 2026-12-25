import { notifyManager, type Query, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { queryClient } from "./queryClient";
import { noteRefetch } from "./refetch-causes";

// What a person just saved stays on screen. A load that began before the save
// may bring the value from before it, whenever it answers, so putting a saved
// value into the loaded data stops the load under way and starts one new load,
// which brings everything else the stopped one would have. With nothing
// loading, nothing is loaded.
//
// Every write to the query cache in src/ goes through here or through
// optimistic.ts, which holds the loads back until its save has landed (lint).

// The data with a save on its way: how many, and whether a load was stopped
// that has to run once the last of them has landed.
type Held = { saves: number; reload: boolean };
const held = new WeakMap<Query, Held>();

// Stops the query's load, if one runs, and says whether it did. Its data goes
// back to what it was before the load, with what was written since.
function stopLoad(query: Query) {
  if (query.state.fetchStatus === "idle") return false;
  void query.cancel({ revert: true });
  return true;
}

// Loads the query again: now, or when the last save on its way has landed. One
// no screen shows loads when a screen opens it.
function loadAgain(client: QueryClient, query: Query) {
  const hold = held.get(query);
  if (hold) {
    hold.reload = true;
    return;
  }
  if (query.isActive()) noteRefetch(query.queryHash, "own-save");
  void client.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: "active" });
}

type ShowOptions = {
  client?: QueryClient;
  // The caller loads the data again itself right after, so no load starts here.
  loadsAgain?: boolean;
};

// Puts a value the API just saved into the loaded data under `key`, or changes
// the data there (undefined: leave it as it is).
export function showSaved(key: QueryKey, value: unknown, { client = queryClient, loadsAgain = false }: ShowOptions = {}) {
  // Stopping, writing and loading again show as one change.
  notifyManager.batch(() => {
    const query = client.getQueryCache().find({ queryKey: key });
    const stopped = query !== undefined && stopLoad(query);
    client.setQueryData(key, value);
    if (!stopped) return;
    if (loadsAgain) void client.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" });
    else loadAgain(client, query);
  });
}

// For a value shown before its save has landed: stops the loads of these
// queries now, and answers what to call once the save has landed or failed. It
// stops the loads that began meanwhile and, after the last save on its way for
// a query, loads it again if a load was stopped or `again` names it.
export function holdLoads(client: QueryClient, queries: readonly Query[]) {
  notifyManager.batch(() => {
    for (const query of queries) {
      const hold = held.get(query) ?? { saves: 0, reload: false };
      hold.saves += 1;
      if (stopLoad(query)) hold.reload = true;
      held.set(query, hold);
    }
  });
  return (again: ReadonlySet<Query> = new Set()) =>
    notifyManager.batch(() => {
      for (const query of queries) {
        const hold = held.get(query);
        if (!hold) continue;
        if (stopLoad(query) || again.has(query)) hold.reload = true;
        hold.saves -= 1;
        if (hold.saves > 0) continue;
        held.delete(query);
        if (hold.reload) loadAgain(client, query);
      }
    });
}
