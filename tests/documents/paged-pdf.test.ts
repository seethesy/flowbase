import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFDocument, PDFPage } from "pdf-lib";

// The older BEO's PDF download (pagedPdf, from the print view) puts
// the company header on page 1 only, and pages 2+ use its room for the body.
// jsdom has no layout, so element positions and sizes are given by hand.

// A 1×1 white PNG, what html-to-image would draw for each region.
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC"), (c) => c.charCodeAt(0));
vi.mock("html-to-image", () => ({
  // jsdom's Blob has no arrayBuffer(); the PDF code only reads the bytes.
  toCanvas: async () => ({ toBlob: (done: (blob: Blob) => void) => done({ arrayBuffer: async () => PNG.slice().buffer } as Blob) }),
}));
const { pageSlices, pagedPdf } = await import("../../src/features/documents/export/html-pdf");

const sized = <T extends HTMLElement>(el: T, width: number, height: number, top = 0) => {
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: width });
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: height });
  el.getBoundingClientRect = () => ({ top, left: 0, width, height, right: width, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
  return el;
};
// A body of 100 px paragraphs: every 100 px is a place to break.
const body = (height: number) => {
  const root = sized(document.createElement("div"), 540, height);
  for (let at = 0; at < height; at += 100) root.append(sized(document.createElement("p"), 540, 100, at));
  return root;
};

describe("pageSlices with a shorter first page", () => {
  it("cuts page 1 at the first height and later pages at the full height", () => {
    expect(pageSlices(body(1200), 700, 500)).toEqual([[0, 500], [500, 1200]]);
    expect(pageSlices(body(1200), 500)).toEqual([[0, 500], [500, 1000], [1000, 1200]]);
  });
});

describe("pagedPdf headerOnce", () => {
  afterEach(() => vi.restoreAllMocks());

  const pages = async (headerOnce: boolean) => {
    const drawn = vi.spyOn(PDFPage.prototype, "drawImage");
    const added = vi.spyOn(PDFDocument.prototype, "addPage");
    // Narrower than the body, so its pictures are told apart by width.
    const header = sized(document.createElement("header"), 300, 200);
    await pagedPdf([{ body: body(1200), header, margin: 36, headerOnce }]);
    const headers = drawn.mock.calls.filter(([, options]) => options?.width === 300).length;
    const count = added.mock.calls.length;
    vi.restoreAllMocks();
    return { count, headers };
  };

  it("draws the header on page 1 only and lets pages 2+ hold more", async () => {
    // 720 points between the margins at 1 point per CSS px: 520 under the header.
    const repeated = await pages(false);
    expect(repeated).toEqual({ count: 3, headers: 3 });
    const once = await pages(true);
    expect(once).toEqual({ count: 2, headers: 1 });
  });
});
