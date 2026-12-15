import { strFromU8, unzipSync } from "fflate";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { baseProposalContent } from "../../shared/document-template";
import type { StructuredDocumentInput } from "../../shared/structured-document";
import { paragraph, plainText, text, type DocBlock, type DocModel, type DocPage, type DocParagraph, type DocTable } from "../../src/features/documents/export/doc-model";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { layoutDocument, type Layout, type Metrics, type TextItem } from "../../src/features/documents/render/layout";
import { prepare, renderPdf } from "../../src/features/documents/render/pdf";
import { buildProposalModel, type RenderInput } from "../../src/features/documents/render/proposal-model";
import { nodeFonts, sampleInput } from "../fixtures/proposals/structured-sample";

// FLOW-837: what stays together on a printed page (the preview and the PDF
// share this layout; the Word file says the same with keep-with-next), and
// the "#" printed in the fallback face.

const page: DocPage = { margins: { top: 36, right: 65, bottom: 40, left: 65 }, font: "Playfair Display", fontSize: 11 };
const doc = (body: DocBlock[]): DocModel => ({ header: [], footer: [], body, page });
const fillers = (count: number) => Array.from({ length: count }, (_, at) => paragraph(`Filler line ${at + 1}`));
let metrics: Metrics | undefined;
const layout = async (body: DocBlock[]): Promise<Layout> => {
  metrics ??= (await prepare(doc([paragraph("x")]), nodeFonts)).fonts.metrics;
  return layoutDocument(doc(body), metrics);
};
const texts = (laid: Layout) => laid.pages.map((one) => one.items.filter((item): item is TextItem => item.kind === "text").map((item) => item.text));
// The page a line starting with this text is on (-1: none).
const pageOf = (pages: string[][], start: string) => pages.findIndex((lines) => lines.some((line) => line.startsWith(start)));

const house = (change: Partial<StructuredDocumentInput> = {}): RenderInput => ({ ...sampleInput(change), template: { content: baseProposalContent() } });
const paragraphs = (blocks: DocBlock[]) => blocks.filter((block): block is DocParagraph => block.kind === "paragraph");
const find = (blocks: DocBlock[], start: string) => paragraphs(blocks).find((one) => plainText([one]).startsWith(start))!;

describe("FLOW-837 keep together", () => {
  it("AC1: a custom item that would start on the last line of a page prints with its details on the next page", async () => {
    const built = buildProposalModel(house());
    const name = find(built.body, "Hot Cocoa Bar");
    const details = find(built.body, "Marshmallows");
    expect(name.keepWithNext).toBe(true);
    let moved = 0;
    for (let count = 30; count <= 60; count++) {
      const loose = texts(await layout([...fillers(count), { ...name, keepWithNext: false }, details]));
      const kept = texts(await layout([...fillers(count), name, details]));
      expect(pageOf(kept, "Hot Cocoa Bar")).toBe(pageOf(kept, "Marshmallows"));
      // Without the rule the name would be the last line of page 1.
      if (pageOf(loose, "Hot Cocoa Bar") === 0 && pageOf(loose, "Marshmallows") === 1) {
        expect(pageOf(kept, "Hot Cocoa Bar")).toBe(1);
        moved += 1;
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("keeps a drink package's line with its drinks and a team member's name with the bio", () => {
    const built = buildProposalModel(house({
      drinks: [{ id: "d1", name: "Lemonade station", alcoholic: false, lines: ["Lemonade", "Iced tea"], priceCents: 18000 }],
    }));
    expect(find(built.body, "Lemonade station").keepWithNext).toBe(true);
    expect(find(built.body, "Avery Planner").keepWithNext).toBe(true);
    // No bio: nothing to keep with.
    expect(find(built.body, "Jordan Helper").keepWithNext).toBeUndefined();
    // The template saved before the house format keeps them together too.
    const legacy = buildProposalModel(sampleInput({ drinks: [{ id: "d1", name: "Lemonade station", alcoholic: false, lines: ["Lemonade"], priceCents: 18000 }] }));
    expect(find(legacy.body, "Lemonade station").keepWithNext).toBe(true);
    expect(find(legacy.body, "Avery Planner").keepWithNext).toBe(true);
  });

  it("AC2: a six-row breakdown table that would straddle a page break prints whole, with its heading, on the next page", async () => {
    const built = buildProposalModel(house());
    const at = built.body.findIndex((block) => block.kind === "paragraph" && plainText([block]) === "ESTIMATED BREAKDOWN");
    const heading = built.body[at] as DocParagraph;
    const table = built.body[at + 1] as DocTable;
    const firsts = table.rows.map((row) => plainText(row.cells[0].blocks));
    expect(firsts.slice(0, 7)).toEqual(["Category", "Food", "Drinks", "Staffing", "Rentals", "Service fee", "Sales tax"]);
    const pagesUsed = new Set<number>();
    for (let count = 20; count <= 60; count++) {
      const pages = texts(await layout([...fillers(count), heading, table]));
      const where = new Set([pageOf(pages, "ESTIMATED BREAKDOWN"), ...firsts.map((first) => pageOf(pages, first))]);
      expect(where.size).toBe(1);
      pagesUsed.add([...where][0]);
    }
    // The table printed on page 1 with few fillers and on page 2 with many.
    expect([...pagesUsed].sort()).toEqual([0, 1]);
  });

  it("AC3: a rentals table of 60 rows splits, repeating its heading row, and keeps its total row with a row above it", async () => {
    const rentals = Array.from({ length: 60 }, (_, at) => ({ id: `r${at + 1}`, item: `Rental ${at + 1}`, details: "Invented", category: "", unitPriceCents: 100, quantity: 1 }));
    const built = buildProposalModel(house({ rentals }));
    const at = built.body.findIndex((block) => block.kind === "paragraph" && plainText([block]) === "RENTALS");
    const pages = texts(await layout([...fillers(10), ...built.body.slice(at, at + 2)]));
    const used = pages.map((lines, index) => (lines.some((line) => line.startsWith("Rental ")) ? index : -1)).filter((index) => index >= 0);
    expect(used.length).toBeGreaterThanOrEqual(2);
    // Every page of the table starts with the heading row.
    for (const index of used) expect(pages[index].filter((line) => line === "Rental item")).toHaveLength(1);
    // The total row ($60.00) is on the page of the last rental row.
    expect(pageOf(pages, "$60.00")).toBe(pageOf(pages, "Rental 60"));
    // Pushed to the foot of a page, the total row still has a row above it.
    for (let count = 0; count <= 40; count++) {
      const shifted = texts(await layout([...fillers(count), ...built.body.slice(at, at + 2)]));
      expect(pageOf(shifted, "$60.00")).toBe(pageOf(shifted, "Rental 60"));
      expect(shifted.every((lines) => !lines.includes("Rental item") || lines.some((line) => line.startsWith("Rental ")))).toBe(true);
    }
  }, 20_000);

  it("AC5: a heading is never the last line on a page", async () => {
    const heading = paragraph([text("SECTION HEADING", { bold: true })], { heading: 2, align: "center", spaceBefore: 10 });
    const body = paragraph("A paragraph of three lines under the heading, long enough to wrap onto a second line and then onto a third line of the page so it has some length.");
    const table: DocTable = { kind: "table", borders: true, rows: [
      { cells: [{ blocks: [paragraph("Head")], header: true }] },
      ...Array.from({ length: 30 }, (_, at) => ({ cells: [{ blocks: [paragraph(`Row ${at + 1}`)] }] })),
    ] };
    for (const after of [body, table])
      for (let count = 30; count <= 60; count++) {
        const pages = texts(await layout([...fillers(count), heading, after]));
        const where = pageOf(pages, "SECTION HEADING");
        expect(pages[where].at(-1)).not.toBe("SECTION HEADING");
        expect(pageOf(pages, after === body ? "A paragraph" : "Row 1")).toBe(where);
      }
  }, 20_000);

  it("writes keep-with-next in Word for headings, kept lines and every table row but the last", async () => {
    const built = buildProposalModel(house());
    const xml = strFromU8(unzipSync(await writeDocxBytes(built))["word/document.xml"]);
    const kept = (start: string) => xml.split("<w:p>").find((one) => one.includes(`>${start}`))?.includes("<w:keepNext/>");
    expect(kept("ESTIMATED BREAKDOWN")).toBe(true);
    expect(kept("Hot Cocoa Bar")).toBe(true);
    expect(kept("Total Cost")).toBe(false);
    expect(kept("Food")).toBe(true);
    expect(xml).toContain("<w:cantSplit/>");
  });
});

describe("FLOW-837 the \"#\" prints in the document's weight and colour", () => {
  it("AC4: the layout draws \"#\" from the fallback face in the label's weight and colour", async () => {
    const { layout: laid } = await prepare(buildProposalModel(house()), nodeFonts);
    const items = laid.pages[0].items.filter((item): item is TextItem => item.kind === "text");
    const at = items.findIndex((item) => item.text === "#");
    expect(items[at].face).toBe("fallback-bold");
    expect(items[at + 1].text).toBe(" of Guests: ");
    expect(items[at + 1].face).toBe("body-bold");
    expect(items[at].color).toBe(items[at + 1].color);
    expect(laid.fonts.fallback).toBe("Times New Roman");
  });

  it("AC4: the PDF embeds the fallback face and the Word file gives \"#\" the fallback font", async () => {
    const model = buildProposalModel(house());
    const { bytes } = await renderPdf(model, nodeFonts);
    const loaded = await PDFDocument.load(bytes);
    const fonts = loaded.getPage(0).node.Resources()!.lookup(PDFName.of("Font"), PDFDict);
    const names = fonts.values().map((ref) => String(loaded.context.lookup(ref, PDFDict).get(PDFName.of("BaseFont"))));
    expect(names).toContain("/Times-Bold");
    const xml = strFromU8(unzipSync(await writeDocxBytes(model))["word/document.xml"]);
    expect(xml).toMatch(/<w:rFonts w:ascii="Times New Roman"[^>]*\/>(?:(?!<\/w:r>).)*<w:t[^>]*>#<\/w:t>/s);
  });

  it("leaves a document in Times New Roman as it was", async () => {
    const { layout: laid } = await prepare({ ...doc([paragraph("# of Guests")]), page: { ...page, font: "Times New Roman" } }, nodeFonts);
    expect(laid.pages[0].items.filter((item): item is TextItem => item.kind === "text").map((item) => [item.text, item.face])).toEqual([["# of Guests", "body-regular"]]);
  });
});
