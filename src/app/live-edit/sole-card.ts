import { createContext, useContext } from "react";

// One card of a page drawn away from its page: the page renders as usual, with
// its own data and permission checks, but its PageGrid puts only this card into
// `slot`, and its heading draws nothing (a person's Dashboard,
// src/features/home/library-card.tsx). Inside the card the value is null again,
// so what it holds draws normally.
export type SoleCard = {
  pageKey: string;
  blockId: string;
  // The card's name, for one the page has nothing to put in.
  title: string;
  slot: HTMLElement | null;
  // Told when the card is in its slot, and when it leaves it.
  onPlaced: (placed: boolean) => void;
};
export const SoleCardContext = createContext<SoleCard | null>(null);
export const useSoleCard = () => useContext(SoleCardContext);

// Pages that draw one of their cards at a time, picked by a control inside the
// card: whichever is drawn takes the slot.
const oneAtATime: readonly string[] = ["reports.time"];
export const soleBlockId = (sole: SoleCard, drawn: readonly string[]): string =>
  oneAtATime.includes(sole.pageKey) && !drawn.includes(sole.blockId) && drawn.length ? drawn[0] : sole.blockId;
