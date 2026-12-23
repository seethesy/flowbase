import type { CopyOverrides } from "../../../shared/copy";
import { asLatest } from "../../../shared/page-grid";
import { navHidden } from "../../../shared/nav-visibility";
import { savedNavigationLayout } from "../navigation";
import { draftKey, pendingCount, type Staged } from "../copy";

// Recover unsaved live-edit changes. While an Admin edits, the
// session's pending changes (wording, page layouts, the menu, the saved
// colors; table filters are part of a page's layout) are kept in this
// device's browser storage, with the saved versions they were made against.
// On the next Edit page, the Admin can pick them up or throw them away.
// Nothing reaches the server until Save. Storage errors (private windows)
// fail silently: editing still works.

export const DRAFT_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

// What the edits were made against: each page's saved layout (its updatedAt,
// null for the code default), each edited wording's saved text (null for the
// default), and the menu's saved state (a hash).
export type DraftBases = { layouts: Record<string, string | null>; copy: Record<string, string | null>; nav: string };
export type LiveEditDraft = {
  version: 1;
  savedAt: number;
  staged: Staged;
  bases: DraftBases;
  // Each edited page's name, for the notice.
  names: Record<string, string>;
};

export function readDraft(userId: string, now = Date.now()): LiveEditDraft | null {
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as LiveEditDraft;
    const valid = draft?.version === 1 && typeof draft.savedAt === "number" && draft.staged && typeof draft.staged === "object" && draft.bases;
    // Older than 7 days, or unreadable: dropped.
    if (!valid || now - draft.savedAt > DRAFT_MAX_AGE || !pendingCount(draft.staged)) {
      window.localStorage.removeItem(draftKey(userId));
      return null;
    }
    // A page kept by an older version of the app reads as a saved one does.
    const layoutPending = Object.fromEntries(Object.entries(draft.staged.layoutPending).map(([pageKey, layout]) => [pageKey, layout && asLatest(layout)]));
    return { ...draft, staged: { ...draft.staged, layoutPending } };
  } catch {
    return null;
  }
}

export function writeDraft(userId: string, draft: LiveEditDraft) {
  try {
    window.localStorage.setItem(draftKey(userId), JSON.stringify(draft));
  } catch {
    // Private windows and full storage: editing still works, without recovery.
  }
}

// A short fingerprint of the menu as saved: who sees each heading and tab, and
// the arrangement.
export function navBase(): string {
  const text = JSON.stringify([navHidden(), savedNavigationLayout() ?? null]);
  let hash = 5381;
  for (let index = 0; index < text.length; index++) hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  return String(hash >>> 0);
}

// What another Admin saved since the draft was made: each page by its name,
// then "Wording" and "Menu", in that order.
export function draftChanges(
  draft: LiveEditDraft,
  now: { layouts: Record<string, string | null>; copy: CopyOverrides; nav: string },
): string[] {
  const pages = Object.keys(draft.staged.layoutPending)
    .filter((pageKey) => pageKey in now.layouts && (draft.bases.layouts[pageKey] ?? null) !== now.layouts[pageKey])
    .map((pageKey) => draft.names[pageKey] ?? pageKey);
  const wording = Object.keys(draft.staged.pending).some((key) => key in draft.bases.copy && draft.bases.copy[key] !== (now.copy[key] ?? null));
  const menu = Boolean(draft.staged.navPending || draft.staged.navLayoutPending) && Boolean(draft.bases.nav) && draft.bases.nav !== now.nav;
  return [...new Set(pages), ...(wording ? ["Wording"] : []), ...(menu ? ["Menu"] : [])];
}

// "4 unsaved changes".
export const changesText = (count: number) => `${count} unsaved change${count === 1 ? "" : "s"}`;
