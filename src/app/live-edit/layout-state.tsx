import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
// The app's client, named so pages render without a QueryClientProvider too (tests mount pages bare).
import { useLoadMeta } from "../background-data";
import { queryClient } from "../queryClient";
import { emptyLayout, type LayoutDoc, type SavedLayout } from "../../../shared/layout";
import { codeColumnsGrid, codeDefaultGrid, slotOf, slotOrder, withCodeBlocks, type CodeColumns, type Slot } from "../../../shared/page-grid";
import { layoutApi } from "../../services/layout";
import { layoutQueryKey, useLiveEdit } from "../copy";
import { PageLayoutProvider, usePageLayoutContext, type PageLayout } from "./layout-context";

export { PageLayoutProvider, usePageLayoutContext, type PageLayout };

// A page's layout: the saved document, the session's unsaved one, and
// how page parts (blocks, tables, field cards) change it. Documents are page
// grids; a saved version 1 or 2 document arrives converted.

export const LAYOUT_STALE_MS = 30 * 60_000;

// A built-in block as the page's code declares it: its id, a name for the edit
// chrome, its height in the code default (its row height), and whether its
// title starts hidden. `fit`: it takes its content's height instead of its row's.
// `ownRow`: a saved layout without it gets it in a row of its own at the bottom.
export type BuiltinBlock = { id: string; name: string; w: number; h: number; titleHidden?: boolean; fit?: boolean; ownRow?: boolean };

// The code default: one column, one row per built-in block in
// code order, each row 22.5 px per unit of its height.
// A page may lay its default out in columns instead (CodeColumns),
// with rows above and below them.
export type { CodeColumns };
export const codeDefault = (builtins: BuiltinBlock[], columns?: CodeColumns): LayoutDoc =>
  ({ ...emptyLayout(), ...(columns ? codeColumnsGrid(builtins, columns) : codeDefaultGrid(builtins)) });

// A saved document against the blocks the code has now: a built-in the code
// added since the save joins at the foot of the right column
// (withCodeBlocks).
// Built-ins the code didn't render this time (another tab, another role) stay,
// in their cells.
export const withBuiltins = (doc: LayoutDoc, builtins: BuiltinBlock[]): LayoutDoc => withCodeBlocks(doc, builtins);

// Reading order: row by row, left to right, a stack's rows top to bottom
// (card boxes).
export const readingOrder = <T extends Slot>(items: T[]) => [...items].sort((a, b) => slotOrder(slotOf(a), slotOf(b)));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function usePageLayout(
  pageKey: string,
  builtins: BuiltinBlock[],
  record: PageLayout["record"],
  columns?: CodeColumns,
): PageLayout {
  const live = useLiveEdit();
  const meta = useLoadMeta();
  const query = useQuery({
    queryKey: layoutQueryKey(pageKey),
    queryFn: () => layoutApi.get(pageKey),
    staleTime: LAYOUT_STALE_MS,
    meta,
  }, queryClient);
  const saved: LayoutDoc | null = (query.data as SavedLayout | undefined)?.layout ?? null;
  const pending = live.layoutPending[pageKey];
  const doc = pending === undefined ? saved : pending;
  // Previewing as a role shows the page as that role sees it, without edit chrome.
  const editing = live.editing && live.canEditLayout && !live.previewRole;
  const { stageLayout } = live;
  const builtinKey = builtins.map((block) => `${block.id}:${block.h}`).join(",");
  const update = useCallback(
    (change: (doc: LayoutDoc) => LayoutDoc) => {
      // A part with no blocks of its own (a page subtitle) leaves the grid as it is.
      const base: LayoutDoc = doc ? (builtins.length ? withBuiltins(doc, builtins) : doc) : codeDefault(builtins, columns);
      const next = change(base);
      // Back to what is saved, or to the code default with nothing saved:
      // nothing to save for this page.
      const unchanged = saved ? same(next, saved) : same(next, codeDefault(builtins, columns));
      stageLayout(pageKey, unchanged ? undefined : next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- builtins is rebuilt each render; builtinKey stands for it.
    [doc, saved, pageKey, stageLayout, builtinKey, columns],
  );
  const reset = useCallback(() => stageLayout(pageKey, saved ? null : undefined), [pageKey, saved, stageLayout]);
  return useMemo(
    () => ({ pageKey, record, saved, doc, editing, update, reset, dirty: pending !== undefined }),
    [pageKey, record, saved, doc, editing, update, reset, pending],
  );
}
