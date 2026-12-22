import { describe, expect, it } from "vitest";
import { pageSlices } from "../../src/features/documents/export/html-pdf";

// A Word file laid out in the browser is cut into PDF pages between its
// paragraphs. jsdom has no layout, so positions and sizes are given by hand.
const sized = <T extends HTMLElement>(el: T, height: number, top = 0) => {
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: height });
  el.getBoundingClientRect = () => ({ top, left: 0, width: 540, height, right: 540, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
  return el;
};
// A body of 100 px paragraphs: every 100 px is a place to break.
const body = (height: number) => {
  const root = sized(document.createElement("div"), height);
  for (let at = 0; at < height; at += 100) root.append(sized(document.createElement("p"), 100, at));
  return root;
};

describe("pageSlices", () => {
  it("cuts a long body at the last paragraph that fits", () => {
    expect(pageSlices(body(1200), 500)).toEqual([[0, 500], [500, 1000], [1000, 1200]]);
    expect(pageSlices(body(1200), 550)).toEqual([[0, 500], [500, 1000], [1000, 1200]]);
  });
  it("keeps a body that fits on one page", () => {
    expect(pageSlices(body(300), 500)).toEqual([[0, 300]]);
  });
});
