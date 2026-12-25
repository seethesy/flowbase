import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { BlockFoldClaimContext } from "../../components/shared/card-fold";
import { useCardFolding } from "../../components/shared";
import { Plural } from "../copy";

// An organizer on a page grid folds when its saved setting allows it or, with
// none, when the page's cards fold (every page but a single-row one).
// A block whose content has a card that folds (a Section, a custom
// organizer) lets that card fold it: the card claims the block. A block with
// nothing that folds (a table under its filter row, a Note's doc, a row of
// tiles) folds here instead: the fold arrow at the top right ("Fold <title>")
// and, while folded, the organizer's title with, for a table, how many rows it
// has and, for notes (`textSummary`), their first line. Any other shows its
// title alone. Remembered per person;
// the Admin's "Starts" setting says how it starts.
// The summary shows as soon as the content is there and follows its changes; while
// it loads there is none.
// A card that mounts later (after its data loads) still claims the block: the
// head goes away and the wrapper stays, so nothing in the block remounts.
export function OrganizerFold({ label, foldKey, textSummary = false, children }: { label: string; foldKey: string; textSummary?: boolean; children: ReactNode }) {
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback(() => setClaimed(true), []);
  // Children's layout effects run first: a card inside that claims has done so
  // by the time this one runs, before paint.
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => setSettled(true), []);
  // An organizer is as tall in the editor as on the page, folded
  // too, so it doesn't keep its folded body's space while editing.
  const fold = { ...useCardFolding({ label, cardKey: foldKey, own: settled && !claimed }), keepSpace: false };
  // Its own fold: no card inside took it, and the block may be collapsed.
  const own = fold.collapsible;
  // Once wrapped, it stays wrapped, so a card that claims the block later
  // doesn't remount everything in it; only the head goes.
  const [wrapped, setWrapped] = useState(false);
  useLayoutEffect(() => {
    if (own) setWrapped(true);
  }, [own]);
  const body = useRef<HTMLDivElement>(null);
  const summary = useFoldSummary(body, own && fold.folded, textSummary);
  const content = <BlockFoldClaimContext.Provider value={claim}>{children}</BlockFoldClaimContext.Provider>;
  if (!own && !wrapped) return content;
  return (
    <div className={fold.folded ? "organizer-fold is-folded" : "organizer-fold"}>
      {own && <div className="organizer-fold__head">
        {/* Open, the arrow ("Fold <title>") names it; the title would only
            repeat words already on the card. */}
        {fold.folded && <span className="organizer-fold__title">{label}</span>}
        {fold.folded && summary && summary !== label && <span className="organizer-fold__summary">{summary}</span>}
        {fold.arrow}
      </div>}
      <div ref={body} id={fold.bodyId} className="organizer-fold__body" hidden={fold.folded}>
        {content}
      </div>
    </div>
  );
}

// A note's fold: folded, it shows the note's first line.
export const NotesFold = (props: { label: string; foldKey: string; children: ReactNode }) => <OrganizerFold {...props} textSummary />;

// What a folded organizer says beside its title: how many rows its
// table has, else, for notes, the first line of text (80 characters at most).
// Null while that loads: placeholder rows aren't rows, and the plain words a
// note shows while it loads aren't its text yet.
export function foldSummaryOf(element: HTMLElement | null, text: boolean): { rows: number } | { text: string } | null {
  if (!element) return null;
  const table = element.querySelector("table");
  if (table) return table.closest("[data-loading]") || table.querySelector("tr.placeholder-row") ? null : { rows: table.querySelectorAll("tbody tr").length };
  if (!text) return null;
  // The note's own words, not the buttons and save line around them.
  const note = element.querySelector(".note-doc-text, .note-doc-view");
  if (!note && element.querySelector("[data-note-loading], [data-loading]")) return null;
  // One that couldn't load shows the words the layout holds.
  const plain = element.querySelector(".layout-box-note, .layout-text-note") ?? element;
  const lines = note ? [...note.querySelectorAll("h1, h2, h3, h4, p, li")].map((part) => part.textContent ?? "").join("\n") : plain.textContent ?? "";
  const line = lines.split("\n").map((part) => part.replace(/\s+/g, " ").trim()).find(Boolean);
  return line ? { text: line.length > 80 ? `${line.slice(0, 79)}…` : line } : null;
}

function useFoldSummary(body: RefObject<HTMLDivElement | null>, folded: boolean, text: boolean): ReactNode {
  const [found, setFound] = useState<ReturnType<typeof foldSummaryOf>>(null);
  useLayoutEffect(() => {
    const element = body.current;
    if (!folded || !element) return;
    const read = () => setFound((now) => {
      const next = foldSummaryOf(element, text);
      return JSON.stringify(next) === JSON.stringify(now) ? now : next;
    });
    read();
    // The content may load, or change, while it is folded.
    const changes = new MutationObserver(read);
    changes.observe(element, { childList: true, characterData: true, subtree: true, attributeFilter: ["data-note-loading", "data-loading"] });
    return () => changes.disconnect();
  }, [folded, body, text]);
  if (!found) return null;
  if ("text" in found) return found.text;
  return <Plural id="layout.organizer-fold.rows" count={found.rows} one="{count} row" other="{count} rows" />;
}

// The folded label: the note's title, else its first line.
export function noteLabel(title: string | undefined, text: string, fallback: string) {
  const first = text.split("\n").map((line) => line.trim()).find(Boolean);
  return title?.trim() || first?.slice(0, 80) || fallback;
}
