import { useSyncExternalStore } from "react";
import { richTextExcerpt } from "../../../shared/rich-text-plain";
import type { Guide, GuideTarget } from "../../../shared/help-guides";

// Help guides in the app: the state of the on-page walkthrough that
// Try it out and Show me start, and of the Admin editor's Pick on page. Both
// outlive a page change (a step on another page, the page being picked on), so
// the state is kept in sessionStorage. The app shell loads the overlay
// (guide-tour.tsx) only while one is running, to keep it out of the app chunk.

export type TourStep = { title: string; text: string; target: GuideTarget | null };
export type TourState =
  | { kind: "tour"; guideId: string; steps: TourStep[]; index: number }
  | { kind: "pick"; returnTo: string; stepIndex: number };
export type PickedTarget = { guideKey: string; stepIndex: number; target: GuideTarget };

const STATE_KEY = "flowbase.help-guide.overlay";
export const PICKED_KEY = "flowbase.help-guide.picked";
export const DRAFT_KEY = "flowbase.help-guide.draft";

export const readJson = <T,>(key: string): T | null => {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};
export const writeJson = (key: string, value: unknown) => {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode without storage: the overlay still works on this page.
  }
};

let current: TourState | null = typeof window === "undefined" ? null : readJson<TourState>(STATE_KEY);
const listeners = new Set<() => void>();
export function setOverlay(next: TourState | null) {
  current = next;
  writeJson(STATE_KEY, next);
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => current;
export const useGuideOverlay = () => useSyncExternalStore(subscribe, snapshot, () => null);

// Try it out (index 0) and Show me (that step's index).
export function startTour(guide: Pick<Guide, "id" | "steps">, index = 0) {
  setOverlay({
    kind: "tour",
    guideId: guide.id,
    index: Math.max(0, Math.min(index, guide.steps.length - 1)),
    steps: guide.steps.map((step) => ({ title: step.title, text: richTextExcerpt(step.content, 240), target: step.target })),
  });
}
export const endOverlay = () => setOverlay(null);

// Pick on page: the editor keeps its unsaved guide (`draft`) while the Admin
// picks, and reads the picked button back with peekPicked when it returns.
export function startPick(options: { guideKey: string; returnTo: string; stepIndex: number; draft: unknown }) {
  writeJson(PICKED_KEY, null);
  writeJson(DRAFT_KEY, { guideKey: options.guideKey, draft: options.draft });
  setOverlay({ kind: "pick", returnTo: options.returnTo, stepIndex: options.stepIndex });
}
// Read without removing (a render may run twice); clearRestored removes them
// once the editor has used them.
export function peekDraft<T>(guideKey: string): T | null {
  const saved = readJson<{ guideKey: string; draft: T }>(DRAFT_KEY);
  return saved?.guideKey === guideKey ? saved.draft : null;
}
export function peekPicked(guideKey: string): PickedTarget | null {
  const picked = readJson<PickedTarget>(PICKED_KEY);
  return picked?.guideKey === guideKey ? picked : null;
}
export function clearRestored() {
  writeJson(DRAFT_KEY, null);
  writeJson(PICKED_KEY, null);
}

