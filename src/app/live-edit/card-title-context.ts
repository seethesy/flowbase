import { createContext, useContext } from "react";

// A built-in table inside a card that already shows a heading (a
// Section, a built-in card) takes that heading as its name, and its own header
// bar starts hidden so the name isn't shown twice. The value is the card's
// heading text, or null outside such a card.
export const CardTitleContext = createContext<string | null>(null);
export const useCardTitle = () => useContext(CardTitleContext);
