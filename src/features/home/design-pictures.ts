import { useEffect, useSyncExternalStore } from "react";
import type { CanvaDesign } from "../../../shared/marketing";
import { alsoClear } from "../../app/queryClient";
import { marketingApi } from "../../services/marketing";

// The Canva designs' preview pictures, which no list carries. One is asked for once
// for each change of its design (the row's `updatedAt`) and kept until the tab
// closes or the person signs out. They stay outside the query cache, which asks
// again on every refresh that names no area and drops what no screen shows.
const kept = new Map<string, { preview: string | null }>();
let cleared = 0;

const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

alsoClear(() => {
  kept.clear();
  cleared += 1;
  emit();
});

async function ask(id: string, version: string) {
  if (kept.has(version)) return;
  const picture = { preview: null as string | null };
  kept.set(version, picture);
  try {
    picture.preview = await marketingApi.designPicture(id);
    emit();
  } catch {
    // The tile stays on the Canva icon, and the next one to show the design asks.
    if (kept.get(version) === picture) kept.delete(version);
  }
}

// A design's picture once it is here, asked for when `seen`; null shows the Canva
// icon.
export function useDesignPicture(design: Pick<CanvaDesign, "id" | "updatedAt" | "hasPreview"> | null, seen = true): string | null {
  const id = design?.hasPreview ? design.id : null;
  const version = `${id} ${design?.updatedAt}`;
  const round = useSyncExternalStore(subscribe, () => cleared);
  useEffect(() => { if (id && seen) void ask(id, version); }, [id, version, seen, round]);
  return useSyncExternalStore(subscribe, () => (id && kept.get(version)?.preview) || null);
}
