import { useRef, useState } from "react";

// Undo and Redo of a document: what it was before each change since its editor opened.
// Changes of one kind that follow each other at once (typing) are one step.

const TOGETHER_MS = 700;
const KEPT = 300;

export class DocumentHistory<Doc> {
  private past: Doc[] = [];
  private future: Doc[] = [];
  private last: { step: string; at: number } | null = null;

  // A change was made to `before`. `step`: what kind, where it can join the one before.
  note(before: Doc, step?: string, now = Date.now()) {
    const joins = step !== undefined && this.last?.step === step && now - this.last.at < TOGETHER_MS;
    this.last = step === undefined ? null : { step, at: now };
    this.future = [];
    if (joins) return;
    this.past = [...this.past, before].slice(-KEPT);
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  // The document a step back from `now`, or forward; null: there is none.
  undo(now: Doc): Doc | null {
    const before = this.past.at(-1);
    if (before === undefined) return null;
    this.past = this.past.slice(0, -1);
    this.future = [...this.future, now];
    this.last = null;
    return before;
  }
  redo(now: Doc): Doc | null {
    const after = this.future.at(-1);
    if (after === undefined) return null;
    this.future = this.future.slice(0, -1);
    this.past = [...this.past, now];
    this.last = null;
    return after;
  }
}

// The same for an editor. `put` shows a document; `onto`: what of the present one an
// earlier one has to take over (a BEO's event may have changed since).
export function useDocumentHistory<Doc>(current: Doc | null, put: (doc: Doc) => void, onto: (earlier: Doc, now: Doc) => Doc = (earlier) => earlier) {
  const [kept] = useState(() => new DocumentHistory<Doc>());
  // The document as the last change left it, which the screen may not show yet.
  const now = useRef(current);
  now.current = current;
  const step = (by: "undo" | "redo") => () => {
    const other = now.current && kept[by](now.current);
    if (!other || !now.current) return;
    now.current = onto(other, now.current);
    put(now.current);
  };
  return {
    now,
    // A change someone made: Undo goes back to before it.
    change: (next: Doc, kind?: string) => {
      if (now.current) kept.note(now.current, kind);
      now.current = next;
      put(next);
    },
    controls: { canUndo: kept.canUndo, canRedo: kept.canRedo, undo: step("undo"), redo: step("redo") },
  };
}
