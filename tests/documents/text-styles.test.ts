import { strFromU8, unzipSync } from "fflate";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { decodePDFRawStream, PDFDocument, type PDFArray, type PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { Layout } from "../../shared/doc-layout";
import { plainText, type DocBlock, type DocParagraph, type DocRun } from "../../shared/doc-model";
import { prepare, renderPdf } from "../../shared/doc-pdf";
import type { RichDoc, RichNode } from "../../shared/document-template";
import { buildProposalModel } from "../../shared/proposal-model";
import { cleanRich } from "../../shared/rich-text";
import { structuredDocumentSchema } from "../../shared/structured-document";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { drawnLines, find } from "../fixtures/documents/drawn-lines";
import { nodeFonts, sampleDocument, sampleInput } from "../fixtures/proposals/structured-sample";

// Every style of a text someone typed: the same in the document's model, on its
// PDF's pages and in its Word file.

const say = (text: string, ...marks: RichNode["marks"] & object): RichNode => ({ type: "text", text, ...(marks.length && { marks }) });
const line = (content: RichNode[], attrs?: Record<string, unknown>): RichNode => ({ type: "paragraph", ...(attrs && { attrs }), content });
const list = (type: "bulletList" | "orderedList", ...items: (string | RichNode)[]): RichNode =>
  ({ type, content: items.map((item) => ({ type: "listItem", content: typeof item === "string" ? [line([say(item)])] : [line([say("Above")]), item] })) });
const LONG = "Tents, tables and lights go up the morning before, and the crew takes them down the same night. Ask for the invented manager at the side door, then park on level two of the sample garage across the street from the hall.";

const everyStyle: RichNode[] = [
  line([
    say("Plain "), say("bold ", { type: "bold" }), say("italic ", { type: "italic" }), say("underlined ", { type: "underline" }), say("struck ", { type: "strike" }),
    say("red ", { type: "textStyle", attrs: { color: "#b42318" } }), say("marked ", { type: "textStyle", attrs: { backgroundColor: "#fff3bf" } }), say("large", { type: "textStyle", attrs: { fontSize: "18pt" } }),
  ]),
  line([say("A heading line")], { look: "heading" }), line([say("A subheading line")], { look: "subheading" }), line([say("Small print")], { look: "small" }),
  line([say("In the middle")], { textAlign: "center" }), line([say("At the right")], { textAlign: "right" }), line([say(LONG)], { textAlign: "justify" }),
  line([say("Two steps in")], { indent: 2 }),
  list("bulletList", "First bullet", "Second bullet"), list("orderedList", "Wash", "Dry", list("orderedList", "Fold")),
];
const documentOf = (content: RichNode[]) => ({ customSections: [{ id: "styled", title: "Styled", content: { type: "doc" as const, content } }] });
const modelOf = (content: RichNode[]) => buildProposalModel(sampleInput(documentOf(content)));

const paragraphs = (blocks: readonly DocBlock[]): DocParagraph[] => blocks.flatMap((block) => (block.kind === "paragraph" ? [block] : block.kind === "section" ? paragraphs(block.blocks) : []));
const lineOf = (blocks: readonly DocBlock[], words: string) => {
  const found = paragraphs(blocks).find((one) => plainText([one]).includes(words));
  if (!found) throw new Error(`No line says ${words}.`);
  return found;
};
const runOf = (blocks: readonly DocBlock[], words: string) => lineOf(blocks, words).content.find((part): part is DocRun => part.kind === "text" && part.text.includes(words))!;

const styles = [
  ["bold", { bold: true }], ["italic", { italic: true }], ["underlined", { underline: true }], ["struck", { strike: true }], ["red", { color: "b42318" }], ["marked", { highlight: "fff3bf" }], ["large", { size: 18 }],
  ["A heading line", { bold: true }], ["A subheading line", { bold: true }],
] as const;
const low = (run: DocRun) => ({ ...run, ...(run.color && { color: run.color.toLowerCase() }), ...(run.highlight && { highlight: run.highlight.toLowerCase() }) });

describe("a text with every style", () => {
  const model = modelOf(everyStyle);

  it("has them in the document's model and reads back the same from the Word file", async () => {
    const word = await writeDocxBytes(model);
    const { model: read } = await readDocx(word);
    for (const { body } of [model, read]) {
      for (const [words, style] of styles) expect(low(runOf(body, words)), words).toMatchObject(style);
      expect(runOf(body, "Plain").bold ?? false).toBe(false);
      expect(["In the middle", "At the right", LONG].map((words) => lineOf(body, words).align)).toEqual(["center", "right", "justify"]);
      expect(["Second bullet", "Dry", "Fold"].map((words) => lineOf(body, words).list)).toMatchObject([{ type: "bullet", level: 0 }, { type: "number", level: 0 }, { type: "number", level: 1 }]);
      const sizes = ["A heading line", "A subheading line", "Plain", "Small print"].map((words) => runOf(body, words).size ?? model.page!.fontSize!);
      expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
      expect(new Set(sizes).size).toBe(4);
    }
    const twips = Math.round(lineOf(model.body, "Two steps in").indent! * 20);
    expect(twips).toBeGreaterThan(0);
    const [paragraph] = strFromU8(unzipSync(word)["word/document.xml"]).match(/<w:p>(?:(?!<\/w:p>).)*Two steps in/s)!;
    expect(paragraph.slice(paragraph.lastIndexOf("<w:p>"))).toContain(`w:left="${twips}"`);
  });

  it("reads back the same from the PDF", async () => {
    const { bytes, layout } = await renderPdf(model, nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const page = await pdf.getPage(find(drawnLines(layout), /^Plain/).page);
    await page.getOperatorList();
    const { items } = await page.getTextContent();
    const drawn = (words: string) => {
      const item = items.find((one) => "str" in one && one.str.includes(words)) as { fontName: string; transform: number[] };
      return { font: (page.commonObjs.get(item.fontName) as { name: string }).name, size: Math.round(item.transform[3] * 10) / 10 };
    };
    expect(drawn("bold").font).toMatch(/bold/i);
    expect(drawn("italic").font).toMatch(/italic/i);
    expect(drawn("Plain").font).not.toMatch(/bold|italic/i);
    expect(drawn("large").size).toBe(18);
    expect(drawn("A heading line").size).toBeGreaterThan(drawn("A subheading line").size);
    expect(drawn("A subheading line").size).toBeGreaterThan(drawn("Small print").size);

    const colors = await colorsOf(bytes, page.pageNumber);
    expect(colors).toEqual(expect.arrayContaining(["b42318", "fff3bf"]));
    // A line under or through words is drawn at their height.
    const lines = layout.pages[page.pageNumber - 1].items;
    for (const [words, over] of [["underlined", false], ["struck", true]] as const) {
      const at = lines.find((item) => item.kind === "text" && item.text.includes(words)) as { x: number; y: number };
      expect(lines.some((item) => item.kind === "line" && Math.abs(item.x1 - at.x) < 1 && (over ? item.y1 < at.y - 1 : item.y1 > at.y) && Math.abs(item.y1 - at.y) < 8), words).toBe(true);
    }
  });

  it("ends each line of a justified text at the right edge, but not its last", async () => {
    const { layout } = await prepare(model, nodeFonts);
    const right = 612 - model.page!.margins!.right!;
    const start = find(drawnLines(layout), /^Tents, tables/);
    const ends = endsOf(layout, start.page, start.y, find(drawnLines(layout), "Two steps in").y);
    expect(ends.length).toBeGreaterThan(2);
    for (const end of ends.slice(0, -1)) expect(end).toBeCloseTo(right, 0);
    expect(ends.at(-1)).toBeLessThan(right - 10);
  });

  it("numbers a numbered list 1, 2, 3, and a list inside it by itself", async () => {
    const { layout } = await prepare(modelOf([list("orderedList", "Wash", "Dry", list("orderedList", "Fold", "Stack"), "Store"), line([say("Between")]), list("orderedList", "Again")]), nodeFonts);
    const lines = drawnLines(layout);
    const markOf = (words: string) => { const { page, y, x } = find(lines, new RegExp(`${words}$`)); return lines.filter((one) => one.page === page && Math.abs(one.y - y) < 1 && one.x <= x).map((one) => one.text).join(" ").replace(words, "").trim(); };
    expect(["Wash", "Dry", "Fold", "Stack", "Store", "Again"].map(markOf)).toEqual(["1.", "2.", expect.stringMatching(/^[1a]\.$/), expect.stringMatching(/^[2b]\.$/), "4.", "1."]);
  });
});

// Where the text of each line of the page ends.
function endsOf(layout: Layout, page: number, from: number, to: number) {
  const rows = new Map<number, number>();
  for (const item of layout.pages[page - 1].items) if (item.kind === "text" && item.text.trim() && item.y >= from - 0.5 && item.y < to - 0.5) rows.set(item.y, Math.max(rows.get(item.y) ?? 0, item.x + item.width));
  return [...rows.values()];
}
// The colors a page of a PDF is drawn in.
async function colorsOf(bytes: Uint8Array, page: number) {
  const contents = (await PDFDocument.load(bytes)).getPages()[page - 1].node.Contents() as PDFArray;
  const drawn = Array.from({ length: contents.size() }, (_, at) => new TextDecoder("latin1").decode(decodePDFRawStream(contents.lookup(at) as PDFRawStream).decode())).join("\n");
  const hex = (value: string) => Math.round(Number(value) * 255).toString(16).padStart(2, "0");
  return [...new Set([...drawn.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) rg/g)].map(([, ...rgb]) => rgb.map(hex).join("")))];
}

describe("text that is saved", () => {
  const unsafe: RichDoc = { type: "doc", content: [
    { type: "script", content: [say("alert(1)")] } as RichNode,
    line([
      say("Font", { type: "textStyle", attrs: { fontFamily: "Comic Sans MS", color: "#b42318", fontSize: "400px", onclick: "steal()" } }), say(" link", { type: "link", attrs: { href: "javascript:alert(1)" } }),
      { type: "image", attrs: { src: "https://example.com/pixel.png" } }, say(" kept", { type: "bold" }),
    ], { style: "position:fixed", textAlign: "center", look: "gigantic", indent: 99 }),
  ] };
  it("keeps the allowed styles alone, with the words of everything else", () => {
    const text = JSON.stringify(cleanRich(unsafe));
    expect(text).not.toMatch(/Comic|onclick|javascript|example\.com|position|gigantic|script|"image"|400/);
    expect(text).toContain("#b42318");
    expect(text).toMatch(/"textAlign":"center"/);
    expect(plainText(paragraphs(modelOf(cleanRich(unsafe).content).body).filter((one) => plainText([one]).includes("Font")))).toBe("Font link kept");
  });
  it("is checked again by the server, whatever a browser sent", () => {
    const saved = structuredDocumentSchema.parse({ ...sampleDocument(), customSections: [{ id: "x", title: "Unsafe", content: unsafe }] });
    expect(JSON.stringify(saved.customSections)).not.toMatch(/Comic|javascript|example\.com|script/);
  });
  it("comes through as it was when every style is allowed", () => {
    const own = { type: "doc" as const, content: everyStyle };
    expect(cleanRich(own)).toEqual(own);
  });
});
