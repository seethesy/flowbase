import { useEffect, useRef, useState } from "react";

// The large view of a list that loads a page at a time: which item is open, and
// the steps from it. Next on the last loaded item loads the next page first.
// Previous is off on the first item (`first`) until the list is loaded to its
// end; then the two ends meet.
export function useViewedItem<T extends { id: string }>({ rows, hasMore, loadNext }: {
  // The loaded items, in the order the view goes through them.
  rows: readonly T[];
  hasMore: boolean;
  // Loads the next page and answers every item loaded then.
  loadNext: () => Promise<readonly T[]>;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  // An item kept open after it left the list, and the place it had there.
  const [kept, setKept] = useState<{ item: T; at: number } | null>(null);
  const index = rows.findIndex((row) => row.id === openId);
  const away = index < 0 && kept?.item.id === openId ? kept : null;
  const at = away ? away.at : index;
  const latest = useRef(openId);
  latest.current = openId;
  const loading = useRef(false);
  const first = at === 0 && hasMore;

  const step = async (by: 1 | -1) => {
    if (at < 0 || !rows.length || (by === -1 && first)) return;
    // Where an item has left, the one after it stands in its place.
    const next = away && by === 1 ? at : at + by;
    if (next < rows.length || !hasMore) {
      setOpenId(rows[(next + rows.length) % rows.length].id);
      return;
    }
    if (loading.current) return;
    loading.current = true;
    try {
      const loaded = await loadNext();
      const from = loaded.findIndex((row) => row.id === openId);
      const after = loaded[from < 0 ? next : from + 1];
      // Unless the person closed the view or stepped back meanwhile.
      if (after && latest.current === openId) setOpenId(after.id);
    } catch {
      // The list says why its page didn't load.
    } finally {
      loading.current = false;
    }
  };
  return {
    current: away ? away.item : index >= 0 ? rows[index] : undefined,
    // Its place among the loaded items, from 0.
    index: at,
    first,
    open: (id: string) => {
      setKept(null);
      setOpenId(id);
    },
    close: () => setOpenId(null),
    step: (by: 1 | -1) => void step(by),
    // Keeps the open item on view as it was just saved, also when its new place is
    // beyond the loaded items.
    keep: (item: T) => setKept({ item, at }),
  };
}

// The arrow keys of a large view. On the window, not the dialog: a button that
// turns disabled drops focus to the body, and the keys must keep working.
export function useStepKeys(active: boolean, onStep: (by: 1 | -1) => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("input, textarea, video, [role='combobox'], [role='listbox']")) return;
      if (event.key === "ArrowRight") { event.preventDefault(); onStep(1); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); onStep(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}
