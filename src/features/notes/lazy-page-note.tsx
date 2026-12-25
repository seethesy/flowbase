import { lazy, Suspense } from "react";

// A page's Note in normal mode, loaded on demand so pages without a
// Note don't load the rich-text editor.
const PageNoteView = lazy(() => import("./note-doc").then((module) => ({ default: module.PageNote })));

// data-note-loading: the words shown while a note loads, which a folded card's
// summary doesn't take for its text (notes-fold.tsx).
// docTitle: false in a Note organizer whose doc has no title of its
// own, so the organizer's header is its one name.
export function LazyPageNote(props: { pageKey: string; itemId: string; fallback: string; className: string; docTitle?: boolean }) {
  return (
    <Suspense fallback={<p className={props.className} data-note-loading="">{props.fallback}</p>}>
      <PageNoteView {...props} />
    </Suspense>
  );
}
