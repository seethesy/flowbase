// The last few things opened, in the order each was first opened. Opening one more
// than there is room for lets the one opened first go, even when it was looked at
// again since: looking again doesn't change the order.
export function lastOpened<Kept>(room: number, release: (kept: Kept, key: string) => void) {
  const kept = new Map<string, Kept>();
  const drop = (key: string) => {
    const gone = kept.get(key);
    if (gone === undefined) return;
    kept.delete(key);
    release(gone, key);
  };
  return {
    open(key: string, make: () => Kept) {
      if (kept.has(key)) return;
      kept.set(key, make());
      // A Map keeps the order its keys came in.
      while (kept.size > room) drop(kept.keys().next().value!);
    },
    get: (key: string) => kept.get(key),
    keys: () => [...kept.keys()],
    clear: () => { for (const key of [...kept.keys()]) drop(key); },
  };
}
