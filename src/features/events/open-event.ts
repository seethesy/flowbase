import { useEffect, useSyncExternalStore } from "react";
import { alsoClear } from "../../app/queryClient";

// The event whose two pages stay loaded (LoadedEventPages): the last one opened.
let open: string | null = null;
const listeners = new Set<() => void>();
export function setOpenEvent(id: string | null) {
  if (open === id) return;
  open = id;
  for (const listener of listeners) listener();
}
// Nothing outlives the person signed in or a change of what they may see; an
// event page still on screen then names its event again.
alsoClear(() => setOpenEvent(null));

export const useOpenEventId = () => useSyncExternalStore(
  (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  () => open,
);

// Called by an event's pages once their event has loaded.
export function useOpenEvent(id: string | null) {
  const current = useOpenEventId();
  useEffect(() => {
    if (id && current !== id) setOpenEvent(id);
  }, [id, current]);
}
