import { createContext, useContext } from "react";
import { inColumn, type LineRef, type PageGridSpec } from "../../../shared/page-grid";
import { pageFillDefault } from "./grid-layout";

// FLOW-850 (R6): on a record page (RecordPageLayout) a card in a column is as
// tall as its own content, its line's set height at least (the code height, or
// the height an Admin set), and isn't stretched to match the other column;
// the columns start level and the space under the shorter one is page
// background. "Fill the whole space" on still stretches it. Only the page's
// own grid: a grid inside a card (GridNesting) keeps the usual fill. Other
// pages keep their own default (FLOW-461, FLOW-534).
export const RecordColumns = createContext(false);
export const useRecordColumns = () => useContext(RecordColumns);

// What an element without its own "Fill the whole space" setting does here.
export const blockFillDefault = (pageKey: string, recordColumns: boolean, grid: PageGridSpec, line: LineRef) =>
  pageFillDefault(pageKey) && !(recordColumns && inColumn(grid, line));
