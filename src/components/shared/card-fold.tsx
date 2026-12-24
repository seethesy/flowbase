import type { CardFoldConfig } from "../../../shared/layout";
import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { T } from "../../app/copy";

// Folding cards. A card starts open or closed as its screen says;
// once the person folds or unfolds it, this device remembers that for them,
// per page and card. Folding never touches the saved layout.

export const cardFoldKey = (userId: string, pageKey: string, cardKey: string) =>
  `flowbase.card-fold.${userId}.${pageKey}.${cardKey}`;

// A stored choice is "open" or "closed", with the card's fold stamp after a
// colon when the Admin set how the card starts: a stored choice
// whose stamp isn't the card's current one is from before the Admin's last
// change and no longer counts, so the card starts as the Admin set it, once.
export function readFolded(key: string, stamp?: string): boolean | null {
  try {
    const value = window.localStorage.getItem(key);
    if (value === null) return null;
    const [state, saved] = value.split(":", 2) as [string, string | undefined];
    if (stamp !== undefined && saved !== stamp) return null;
    return state === "closed" ? true : state === "open" ? false : null;
  } catch {
    return null;
  }
}

export function writeFolded(key: string, folded: boolean, stamp?: string) {
  try {
    window.localStorage.setItem(key, `${folded ? "closed" : "open"}${stamp === undefined ? "" : `:${stamp}`}`);
  } catch {
    // Private windows and blocked storage: folding still works for the visit.
  }
}

export function useCardFold({ userId, pageKey, cardKey, defaultOpen, stamp }: {
  userId: string | null;
  pageKey: string;
  cardKey: string;
  defaultOpen: boolean;
  // The Admin's saved fold stamp for this card, when there is one.
  stamp?: string;
}): [boolean, () => void, (folded: boolean) => void] {
  const key = userId ? cardFoldKey(userId, pageKey, cardKey) : null;
  const initial = () => (key ? readFolded(key, stamp) : null) ?? !defaultOpen;
  const [folded, setFolded] = useState(initial);
  // The Admin changed how the card starts (a new stamp, or a new default): the
  // card follows at once, unless this person's choice still counts.
  const basis = `${key}|${stamp ?? ""}|${defaultOpen}`;
  const [seen, setSeen] = useState(basis);
  if (seen !== basis) {
    setSeen(basis);
    setFolded(initial());
  }
  const set = useCallback((next: boolean) => {
    setFolded(next);
    if (key) writeFolded(key, next, stamp);
  }, [key, stamp]);
  return [folded, () => set(!folded), set];
}

type FoldCard = { folded: boolean; set: (value: boolean) => void };
type FoldHost = { id: string; rank: number };
type FoldRegistry = {
  cards: Map<string, FoldCard>;
  register: (id: string, card: FoldCard | null) => void;
  hosts: FoldHost[];
  host: (id: string, rank: number | null) => void;
  // Set while the page shows no fold-all control (NoFoldAll).
  off: boolean;
  turnOff: (id: string, off: boolean) => void;
};
export const FoldAllContext = createContext<FoldRegistry | null>(null);

export function FoldAllProvider({ children }: { children: ReactNode }) {
  const [cards, setCards] = useState(() => new Map<string, FoldCard>());
  const [hosts, setHosts] = useState<FoldHost[]>([]);
  const [offBy, setOffBy] = useState<string[]>([]);
  const register = useCallback((id: string, card: FoldCard | null) => {
    setCards((current) => {
      const next = new Map(current);
      if (card) next.set(id, card);
      else next.delete(id);
      return next;
    });
  }, []);
  const host = useCallback((id: string, rank: number | null) => {
    setHosts((current) => {
      const rest = current.filter((entry) => entry.id !== id);
      return rank === null ? rest : [...rest, { id, rank }];
    });
  }, []);
  const turnOff = useCallback((id: string, off: boolean) => {
    setOffBy((current) => (off ? [...current.filter((entry) => entry !== id), id] : current.filter((entry) => entry !== id)));
  }, []);
  return <FoldAllContext.Provider value={{ cards, register, hosts, host, off: offBy.length > 0, turnOff }}>{children}</FoldAllContext.Provider>;
}

// A page that shows no fold-all control (a single-row page, the Marketing
// pages, or one whose "Show collapse all" an Admin turned off): its cards keep
// their own fold arrows, but no Collapse / Expand is offered.
export function NoFoldAll() {
  const turnOff = useContext(FoldAllContext)?.turnOff;
  const id = useId();
  useEffect(() => {
    if (!turnOff) return;
    turnOff(id, true);
    return () => turnOff(id, false);
  }, [turnOff, id]);
  return null;
}

// The fold-all control is quiet text, "Expand ⌄" while any card on
// the page is folded and "Collapse ⌃" otherwise, styled like the section tab
// text. It folds or unfolds every card on the page.
export function FoldAllButton() {
  const registry = useContext(FoldAllContext);
  if (!registry?.cards.size || registry.off) return null;
  const expand = [...registry.cards.values()].some((card) => card.folded);
  return <button type="button" className="fold-all" aria-pressed={!expand}
    onClick={() => registry.cards.forEach((card) => card.set(!expand))}>
    {expand ? <T id="shared.fold-all.expand">Expand</T> : <T id="shared.fold-all.collapse">Collapse</T>}
    {expand ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
  </button>;
}

// Where the control sits: at the right end of the page's top row.
// Each place that can hold it offers itself with a rank, and the highest rank
// on the page shows it: the back arrow's row first, then the page
// heading, else the top right of the content.
export const FOLD_ALL_RANK = { backLink: 2, pageHeading: 1, page: 0 } as const;
export function FoldAllSlot({ rank }: { rank: number }) {
  const registry = useContext(FoldAllContext);
  const id = useId();
  const host = registry?.host;
  useEffect(() => {
    if (!host) return;
    host(id, rank);
    return () => host(id, null);
  }, [host, id, rank]);
  if (!registry) return null;
  const owner = registry.hosts.reduce<FoldHost | null>((best, entry) => (!best || entry.rank > best.rank ? entry : best), null);
  return owner?.id === id ? <FoldAllButton /> : null;
}

// A page grid's block learns whether its card is folded, so a folded
// card takes only its header's height. The outermost foldable card in a block
// reports; cards inside it don't.
export const BlockFoldContext = createContext<((id: string, folded: boolean | null) => void) | null>(null);

// A screen that folds all its cards (the event page) says so once for
// a group of cards: each card in it gets the arrow and starts open or closed as
// the group says, unless the card says otherwise. Cards nested inside a card
// don't inherit it.
export const SectionFoldContext = createContext<{ defaultOpen: boolean } | null>(null);

// The Admin's fold setting for the block a card sits in (`fold` on
// the saved block). The block's outermost card takes it and its nested cards
// don't; a nested page grid's blocks give their own. Null: the code decides.
export const BlockFoldConfigContext = createContext<CardFoldConfig | null>(null);

// True around a card drawn on another page (a dashboard's card from another
// page): the page it sits on decides whether its cards fold, not the page it
// comes from, so a single-row page's card still folds there.
export const HostPageFoldsContext = createContext(false);

// A block that can fold its own content when nothing inside does
// (a Notes block) offers this; a card that takes the block's fold setting
// claims it, so the block adds no second fold arrow.
export const BlockFoldClaimContext = createContext<(() => void) | null>(null);
