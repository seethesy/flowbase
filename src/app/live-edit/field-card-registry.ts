import { createContext, useContext } from "react";
import type { SourceKey } from "../../../shared/fields";

// A record page's field card (Event details) tells the page grid
// editor around it its source and the page's own default fields while
// editing, so the block holding it lists and adds its fields in its Content
// tab, as a Fields organizer does. Null outside a page grid editor.
export type FieldCardInfo = { source: SourceKey; fields: string[] };
export const FieldCardRegistry = createContext<((cardKey: string, info: FieldCardInfo | null) => void) | null>(null);
export const useFieldCardRegistry = () => useContext(FieldCardRegistry);
