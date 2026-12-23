// Undo and Redo for the live-edit session: every staged change
// (wording, layout, navigation) records the state before it, until Save or
// Cancel. Typing into one field (the same key within a short time) is one
// step, not one per keystroke; a grid action is always a step of its own. Pure: CopyProvider keeps a History of its
// pending edits and calls these.

export type History<S> = {
  present: S;
  past: S[];
  future: S[];
  // The last change's key and time, to join a run of typing into one step.
  last?: { key: string; at: number };
};

// Changes to the same key within this many ms join the previous step.
export const JOIN_MS = 1000;
// At most this many steps back.
export const MAX_STEPS = 200;

export const startHistory = <S>(present: S): History<S> => ({ present, past: [], future: [] });

// A change to the present. One with the same key as the last, soon after it,
// joins that step; anything else is a new step and clears Redo. A change that
// leaves the state as it was records nothing.
export function record<S>(history: History<S>, next: S, key: string, now: number): History<S> {
  if (Object.is(next, history.present)) return history;
  const joins = history.last && history.last.key === key && now - history.last.at <= JOIN_MS && history.past.length > 0;
  const past = joins ? history.past : [...history.past, history.present].slice(-MAX_STEPS);
  return { present: next, past, future: [], last: { key, at: now } };
}

// Ends the last step: the next change is a step of its own, however soon.
export const endStep = <S>(history: History<S>): History<S> => (history.last ? { ...history, last: undefined } : history);

export function undo<S>(history: History<S>): History<S> {
  if (!history.past.length) return history;
  const previous = history.past[history.past.length - 1];
  return { present: previous, past: history.past.slice(0, -1), future: [history.present, ...history.future] };
}

export function redo<S>(history: History<S>): History<S> {
  if (!history.future.length) return history;
  const [next, ...future] = history.future;
  return { present: next, past: [...history.past, history.present], future };
}

// Save or Cancel: a fresh history at the given state.
export const resetHistory = <S>(present: S): History<S> => startHistory(present);
