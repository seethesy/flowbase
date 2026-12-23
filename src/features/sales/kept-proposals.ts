import { QueryObserver, type QueryKey } from "@tanstack/react-query";
import type { PdfFile } from "../../components/print/pdf-actions";
import { alsoClear, queryClient } from "../../app/queryClient";
import { lastOpened } from "./last-opened";

// The last two proposals opened stay loaded after their page is left: what the page
// showed, and the PDF of its current version. Coming back shows both at once.
//
// They stay up to date: the proposal's own record is still followed, so a new
// version, a save in the editor or someone else's change loads it again, and the
// PDF is kept for its version only. Nothing outlives the tab or the person signed
// in to it (alsoClear).

const ROOM = 2;

type Kept = {
  document: { versionId: string; file: PdfFile } | null;
  // Lets go of the page's data.
  release: () => void;
};

const letGo = (document: Kept["document"]) => { if (document) URL.revokeObjectURL(document.file.url); };
const proposals = lastOpened<Kept>(ROOM, ({ document, release }) => {
  release();
  letGo(document);
});
alsoClear(() => proposals.clear());

export const proposalKey = (id: string): QueryKey => ["proposal", id];

// Keeps a query's data for as long as it is held. A followed one also loads again
// when it changes, as on a page; the others do when a page opens them.
function hold(queryKey: QueryKey, followed: boolean) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });
  if (!query) return () => {};
  // Its own options go along: a query takes on those of whoever watches it last.
  return new QueryObserver(queryClient, { ...query.options, queryKey, enabled: followed, staleTime: Infinity }).subscribe(() => {});
}

export const keptProposals = {
  open: (id: string) => proposals.open(id, () => ({ document: null, release: () => {} })),
  // The page is about to go: everything on screen now stays loaded.
  leave(id: string) {
    const kept = proposals.get(id);
    if (!kept) return;
    const own = queryClient.getQueryCache().find({ queryKey: proposalKey(id), exact: true });
    const held = queryClient.getQueryCache().findAll({ type: "active" }).map((query) => hold(query.queryKey, query === own));
    kept.release();
    kept.release = () => { for (const release of held) release(); };
  },
  // A version's PDF, while it is the one kept for its proposal.
  file(id: string, versionId: string) {
    const document = proposals.get(id)?.document;
    return document?.versionId === versionId ? document.file : null;
  },
  // Takes a PDF over, in place of the one before it. False when the proposal isn't
  // kept, and the file stays its maker's to release.
  keep(id: string, versionId: string, file: PdfFile) {
    const kept = proposals.get(id);
    if (!kept) return false;
    letGo(kept.document);
    kept.document = { versionId, file };
    return true;
  },
  ids: proposals.keys,
};
