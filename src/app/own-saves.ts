import { useEffect } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { ChangeArea } from "../../shared/realtime";
import { affectedBy } from "./queryAreas";
import { queryClient } from "./queryClient";
import { noteRefetch } from "./refetch-causes";

// This tab's own saves, caught up on by the screens on view. A save marks what
// it changed stale (markStale) and the screen it was made on shows it; the
// other screens on view load it again when the save's own ping comes back
// (liveUpdates.ts). Something drawn over the page, such as the action bar's
// menu and popups, doesn't wait for that ping: the page under it shows the
// change at once.

type Areas = readonly ChangeArea[] | null;
const listeners = new Set<(areas: Areas) => void>();
// Called by the API client after each save, with the areas it changed (null:
// anything).
export function noteOwnSave(areas: Areas) {
  for (const listener of listeners) listener(areas);
}

// Loads again what these areas left stale on view. What the save itself
// already put on screen isn't stale any more, so it isn't loaded twice, and a
// load under way is joined.
export function refetchOwnSave(client: QueryClient, areas: Areas) {
  const predicate = (query: { queryKey: readonly unknown[]; state: { isInvalidated: boolean; fetchStatus: string } }) =>
    query.state.isInvalidated && query.state.fetchStatus !== "fetching" && affectedBy(query.queryKey, areas);
  for (const query of client.getQueryCache().findAll({ type: "active", predicate })) noteRefetch(query.queryHash, "own-save", areas);
  void client.refetchQueries({ type: "active", predicate }, { cancelRefetch: false });
}

// Saves made close together are caught up on once.
const SETTLE_MS = 250;

// While mounted, every save this tab makes shows at once on the page underneath.
export function useOwnSavesShown() {
  useEffect(() => {
    let saved: Set<ChangeArea> | null | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      clearTimeout(timer);
      if (saved === undefined) return;
      const areas = saved && [...saved];
      saved = undefined;
      refetchOwnSave(queryClient, areas);
    };
    const note = (areas: Areas) => {
      saved = areas && saved !== null ? new Set([...(saved ?? []), ...areas]) : null;
      clearTimeout(timer);
      timer = setTimeout(show, SETTLE_MS);
    };
    listeners.add(note);
    return () => {
      listeners.delete(note);
      show();
    };
  }, []);
}
