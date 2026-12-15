// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseProposalDocx } from "../../src/features/sales/proposal-docx";
import { parseProposalPdf } from "../../src/features/sales/proposal-pdf";
import { pdfLayoutBlocks } from "../../shared/pdf-layout";
import { blobOf, syntheticDocx, syntheticPdf, syntheticScanPdf, type DocumentPart } from "../fixtures/documents/synthetic-documents";

// The PDF layout reader rebuilds lines, table rows and columns from
// text positions. Synthetic documents only (ADR-27).
const read = async (parts: DocumentPart[], options?: { furniture?: string }) =>
  parseProposalPdf(blobOf(await syntheticPdf(parts, options)), pdfjs);
const shape = (blocks: { kind: string; text: string }[]) => blocks.map(({ kind, text }) => [kind, text]);

const proposal: DocumentPart[] = [
  { kind: "heading", text: "SAMPLE HARBOR GALA" },
  { kind: "paragraph", text: "Prepared For: Testwood Family" },
  { kind: "heading", text: "RENTALS" },
  { kind: "table", rows: [["Item", "Qty", "Price"], ["Folding chairs", "80", "$240.00"], ["Round tables", "10", "$150.00"], ["Linen napkins", "80", "$64.00"]], widths: [260, 120, 120] },
  { kind: "paragraph", text: "Thank you for choosing a sample caterer." },
];

describe("reading a PDF in reading order", () => {
  it("returns one table row per row of a bordered 3-column table, cells in order", async () => {
    const blocks = await read(proposal);
    const rows = blocks.filter((block) => block.kind === "table").map((block) => block.rows![0]);
    expect(rows).toEqual([["Item", "Qty", "Price"], ["Folding chairs", "80", "$240.00"], ["Round tables", "10", "$150.00"], ["Linen napkins", "80", "$64.00"]]);
    expect(blocks.every((block, index) => block.id === `block-${index}`)).toBe(true);
  });

  it("reads a two-column page's left column before its right", async () => {
    const blocks = await read([
      { kind: "heading", text: "BEO SAMPLE GARDEN LUNCH" },
      { kind: "paragraph", text: "Client: Sampleton Group" },
      { kind: "columns",
        left: [{ kind: "heading", text: "MENU" }, { kind: "paragraph", text: "Invented salad" }, { kind: "paragraph", text: "Mock flatbread" }, { kind: "paragraph", text: "Sample tart" }],
        right: [{ kind: "heading", text: "TIMELINE" }, { kind: "paragraph", text: "11am Guests arrive" }, { kind: "paragraph", text: "12pm Lunch served" }, { kind: "paragraph", text: "2pm Breakdown" }] },
    ]);
    const texts = blocks.map((block) => block.text);
    expect(texts).toEqual(["BEO SAMPLE GARDEN LUNCH", "Client: Sampleton Group", "MENU", "Invented salad", "Mock flatbread", "Sample tart", "TIMELINE", "11am Guests arrive", "12pm Lunch served", "2pm Breakdown"]);
  });

  it("keeps a cell that wraps onto a second line as one cell", async () => {
    const blocks = await read([{ kind: "table", rows: [["Item", "Qty", "Price"], ["Farm table with\nbench seating", "4", "$400.00"], ["Market umbrellas", "2", "$90.00"]], widths: [260, 120, 120] }]);
    expect(blocks.map((block) => block.rows![0])).toEqual([
      ["Item", "Qty", "Price"], ["Farm table with\nbench seating", "4", "$400.00"], ["Market umbrellas", "2", "$90.00"],
    ]);
  });

  it("drops a line repeated at the same place on every page", async () => {
    const blocks = await read([...proposal, { kind: "pageBreak" }, { kind: "heading", text: "TERMS" }, { kind: "paragraph", text: "A sample deposit holds the date." }],
      { furniture: "Envelope 7F3A-SAMPLE-0001" });
    expect(blocks.some((block) => block.text.includes("Envelope"))).toBe(false);
    expect(blocks.at(-1)?.text).toBe("A sample deposit holds the date.");
    // DocuSign's envelope line is dropped even on a one-page file.
    expect((await read([{ kind: "paragraph", text: "DocuSign Envelope ID: 0000-SAMPLE" }, { kind: "paragraph", text: "Body" }])).map((block) => block.text)).toEqual(["Body"]);
  });

  it("gives the same block kinds and text as the same content in Word", async () => {
    const fromPdf = await read(proposal);
    const fromWord = await parseProposalDocx(blobOf(syntheticDocx(proposal)));
    expect(shape(fromPdf)).toEqual(shape(fromWord));
  });

  it("returns nothing, without throwing, for a PDF with no text layer", async () => {
    await expect(parseProposalPdf(blobOf(await syntheticScanPdf()), pdfjs)).resolves.toEqual([]);
  });

  it("joins runs on one baseline with a space only across a visible gap", () => {
    const blocks = pdfLayoutBlocks([{ width: 612, height: 792, runs: [
      { text: "Sam", x: 50, y: 700, width: 18, size: 10 },
      { text: "ple", x: 68, y: 700.4, width: 15, size: 10 },
      { text: "menu", x: 86, y: 700, width: 25, size: 10 },
    ] }]);
    expect(blocks).toEqual([{ id: "block-0", kind: "paragraph", text: "Sample menu" }]);
  });
});
