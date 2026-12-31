import { copyBackState, entryKey, readBackState, writeBackState } from "../../back-state";

// Which card is open in each of a page's carousels, so Back, a reload and a
// change of tab bring it back. It is kept with the page's history entry
// (back-state.ts), never in the address, so links stay clean. A carousel knows
// its own card by id, so one list serves all of a page's carousels.

const NAME = "open-cards.";
const nameOf = (pageKey: string) => `${NAME}${pageKey}`;

// The page's own Back link opens a new entry; it carries the key of the one it
// goes back to (navigation-trail.tsx).
export const RETURN_TO = "returnTo";
const returnedTo = () => {
  const usr = (window.history.state as { usr?: Record<string, unknown> | null } | null)?.usr;
  return typeof usr?.[RETURN_TO] === "string" ? usr[RETURN_TO] : null;
};
// What the entry shown now keeps, or else the one its Back link went back to.
export function keptHere<T>(name: string): T | undefined {
  const back = returnedTo();
  return readBackState<T>(entryKey(), name) ?? (back ? readBackState<T>(back, name) : undefined);
}
// Whether a link to a part of the page was followed there (open-card.ts).
export const LANDED = "landed.";
// Once the page is drawn its entry keeps that itself, for the next way back.
export function takeOverReturned() {
  const back = returnedTo();
  if (back) copyBackState(back, entryKey(), [NAME, LANDED]);
}

// A record's tabs are separate addresses, and entries, of one record.
const RECORD = /^(.*?\/[0-9a-f]{8}-[0-9a-f-]{27})(?:\/|$)/i;
export const recordOf = (pathname: string) => RECORD.exec(pathname)?.[1] ?? pathname;
const pathHere = () => window.location.hash.replace(/^#/, "").split("?")[0].split("#")[0] || "/";

// The cards open on the record shown now, for its other tabs.
let shown: { record: string; cards: Map<string, string[]> } = { record: "", cards: new Map() };
// Another record or page: its tabs start at their first cards.
export function leaveOpenCards(pathname: string) {
  if (recordOf(pathname) !== shown.record) shown = { record: recordOf(pathname), cards: new Map() };
}

export function openCardIds(pageKey: string): string[] {
  return keptHere<string[]>(nameOf(pageKey))
    ?? (shown.record === recordOf(pathHere()) ? shown.cards.get(pageKey) : undefined)
    ?? [];
}

// `among`: the cards of the carousel `id` is in.
export function keepOpenCard(pageKey: string, among: readonly string[], id: string) {
  const ids = [...openCardIds(pageKey).filter((each) => !among.includes(each)), id];
  writeBackState(entryKey(), nameOf(pageKey), ids);
  leaveOpenCards(pathHere());
  shown.cards.set(pageKey, ids);
}

// The history entry to come back to, when the page on show has carousels.
export const entryWithCards = (): Record<string, string> =>
  document.querySelector("[data-card-carousel]") ? { [RETURN_TO]: entryKey() } : {};
