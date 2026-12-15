import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { BlockFoldClaimContext } from "../../components/shared/card-fold";
import { useCardFolding } from "../../components/shared";
import { Plural } from "../copy";

// Every organizer on a page grid
// folds. A block whose content has a card that folds (a Section, a custom
// organizer) lets that card fold it: the card claims the block. A block with
// nothing that folds (a table under its filter row, a Note's doc, a row of
// tiles) folds here instead: the fold arrow at the top right ("Fold <title>")
// and, while folded, the organizer's title and a one-line summary. Remembered per person;
// the Admin's "Starts" setting says how it starts.
// A card that mounts later (after its data loads) still claims the block: the
// head goes away and the wrapper stays, so nothing in the block remounts.
export function OrganizerFold({ label, foldKey, children }: { label: string; foldKey: string; children: ReactNode }) {
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback(() => setClaimed(true), []);
  // Children's layout effects run first: a card inside that claims has done so
  // by the time this one runs, before paint.
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => setSettled(true), []);
  const own = settled && !claimed;
  // Once wrapped, it stays wrapped, so a card that claims the block later
  // doesn't remount everything in it; only the head goes.
  const [wrapped, setWrapped] = useState(false);
  useLayoutEffect(() => {
    if (own) setWrapped(true);
  }, [own]);
  // An organizer is as tall in the editor as on the page, folded
  // too, so it doesn't keep its folded body's space while editing.
  const fold = { ...useCardFolding({ label, cardKey: foldKey, own }), keepSpace: false };
  const body = useRef<HTMLDivElement>(null);
  const summary = useFoldSummary(body, own && fold.folded);
  const content = <BlockFoldClaimContext.Provider value={claim}>{children}</BlockFoldClaimContext.Provider>;
  if (!own && !wrapped) return content;
  return (
    <div className={fold.folded ? "organizer-fold is-folded" : "organizer-fold"}>
      {own && <div className="organizer-fold__head">
        {/* Open, the arrow ("Fold <title>") names it; the title would only
            repeat words already on the card. */}
        {fold.folded && <span className="organizer-fold__title">{label}</span>}
        {fold.folded && summary && <span className="organizer-fold__summary">{summary}</span>}
        {fold.arrow}
      </div>}
      <div ref={body} id={fold.bodyId} className="organizer-fold__body" hidden={fold.folded}>
        {content}
      </div>
    </div>
  );
}

// Kept for the Notes callers: a Notes block folds like every other.
export const NotesFold = OrganizerFold;

// What a folded organizer says beside its title: how many rows its
// table has, else its first line of text (80 characters at most).
export function foldSummaryOf(element: HTMLElement | null): { rows: number } | { text: string } | null {
  if (!element) return null;
  const table = element.querySelector("table");
  if (table) return { rows: table.querySelectorAll("tbody tr").length };
  const line = (element.textContent ?? "").split("\n").map((part) => part.replace(/\s+/g, " ").trim()).find(Boolean);
  return line ? { text: line.length > 80 ? `${line.slice(0, 79)}…` : line } : null;
}

function useFoldSummary(body: RefObject<HTMLDivElement | null>, folded: boolean): ReactNode {
  const [found, setFound] = useState<ReturnType<typeof foldSummaryOf>>(null);
  useLayoutEffect(() => {
    if (folded) setFound(foldSummaryOf(body.current));
  }, [folded, body]);
  if (!found) return null;
  if ("text" in found) return found.text;
  return <Plural id="layout.organizer-fold.rows" count={found.rows} one="{count} row" other="{count} rows" />;
}

// The folded label: the note's title, else its first line.
export function noteLabel(title: string | undefined, text: string, fallback: string) {
  const first = text.split("\n").map((line) => line.trim()).find(Boolean);
  return title?.trim() || first?.slice(0, 80) || fallback;
}
