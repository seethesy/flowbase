import type { Location } from "react-router-dom";
import type { Staged } from "../copy";

// Moving between pages while an Admin edits. The sidebar is gone,
// nothing on the canvas acts (edit-guard.ts), and no route change can start
// from the page: the editor's Page menu is the way to another page, Back and
// Forward move inside the editor, and a redirect (a replace) still lands.
// Changes stay staged across pages: one Save or Cancel covers all of them.

// The Page menu's own move, and the redirects it sets off right after.
let allowedUntil = 0;
export function allowEditorMove(now = Date.now()) {
  allowedUntil = now + 1500;
}
export const editorMoveAllowed = (now = Date.now()) => now < allowedUntil;

// Whether the editor stops a move: a push to another page that the Page menu
// didn't make. Same page with another ?view= (a page's own tabs) goes on.
export function blocksEditorMove(
  { currentLocation, nextLocation, historyAction }: { currentLocation: Location; nextLocation: Location; historyAction: string },
  now = Date.now(),
) {
  if (currentLocation.pathname === nextLocation.pathname) return false;
  if (historyAction !== "PUSH") return false;
  return !editorMoveAllowed(now);
}

// Which page each staged change was made on, so the top bar can say "3 pages
// changed". A page layout belongs to its own page key; other changes (wording,
// the menu, colors) to the page they were made on. Entries no longer staged
// drop out.
export type ChangedPages = Record<string, string>;
export const stagedKeys = (staged: Staged): string[] => [
  ...Object.keys(staged.pending).map((id) => `copy:${id}`),
  ...Object.keys(staged.layoutPending).map((pageKey) => `layout:${pageKey}`),
  ...(staged.navPending ? ["nav"] : []),
  ...(staged.navLayoutPending ? ["nav-layout"] : []),
  ...(staged.palettePending ? ["palette"] : []),
];
export function trackChangedPages(previous: ChangedPages, staged: Staged, page: string): ChangedPages {
  const next: ChangedPages = {};
  for (const key of stagedKeys(staged))
    next[key] = previous[key] ?? (key.startsWith("layout:") ? key.slice("layout:".length) : page);
  const same = Object.keys(next).length === Object.keys(previous).length && Object.entries(next).every(([key, at]) => previous[key] === at);
  return same ? previous : next;
}
export const changedPageCount = (pages: ChangedPages) => new Set(Object.values(pages)).size;
