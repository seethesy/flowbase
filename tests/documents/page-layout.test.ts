import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { BeoContent } from "../../shared/beo";
import { layoutDocument, type Layout } from "../../shared/doc-layout";
import { keepsWithNext, plainText, type DocBlock, type DocParagraph } from "../../shared/doc-model";
import { familiesOf, forWord, metricsOf, prepare } from "../../shared/doc-pdf";
import { baseBeoContent, rich, type RichNode, type TemplateContent } from "../../shared/document-template";
import { buildProposalModel, documentSections, layoutToChange, type RenderInput } from "../../shared/proposal-model";
import { emptyLayout, movedTo, withBreak, withLines, withOrder, withoutPlaces, withPlace, type DocumentLayout, type LineStyle } from "../../shared/section-layout";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { linesOfSections, runsByLine } from "../../src/features/documents/layout-mode/page-lines";
import { sampleBeo, sampleBeoContent } from "../../src/features/documents/render/sample-beo";
import { drawnLines, find, overlap, type DrawnLine } from "../fixtures/documents/drawn-lines";
import { nodeFonts, sampleInput } from "../fixtures/proposals/structured-sample";

// A document laid out by someone: which sections share a row, their order, columns
// and page breaks, and tables with widths of their own. The PDF's pages and the Word
// file say the same.

const id = "00000000-0000-4000-8000-000000000000";
const beo = (change: (content: BeoContent) => void = () => {}, content: TemplateContent = baseBeoContent()): RenderInput => {
  const event = sampleBeoContent();
  change(event);
  return sampleBeo({ id, templateId: id, number: 1, content }, event);
};
const withLayout = (input: RenderInput, change: (base: DocumentLayout) => DocumentLayout): RenderInput => ({ ...input, document: { ...input.document, layout: change(layoutToChange(input)) } });
// The pages as they print, with the places the editor is told of.
const pagesOf = async (input: RenderInput) => {
  const [printed, { layout }] = await Promise.all([input, { ...input, marks: { of: "document" as const } }].map((one) => prepare(buildProposalModel(one), nodeFonts)));
  const said = (of: Layout) => drawnLines(of).filter((line) => line.text);
  const lines = said(printed.layout);
  expect(said(layout)).toEqual(lines);
  return { layout, lines };
};
const idOf = (input: RenderInput, name: string) => { const found = documentSections(input).find((one) => one.name.toLowerCase() === name.toLowerCase()); if (!found) throw new Error(`No section is ${name}.`); return found.id; };
const keyOf = (input: RenderInput, words: string) => { const found = [...runsByLine(buildProposalModel(input))].find(([, lines]) => lines.some(({ run }) => run.text === words)); if (!found) throw new Error(`No line says ${words}.`); return found[0]; };
const breakBefore = (input: RenderInput, section: string, words: string) => withLayout(input, (base) => withBreak(base, "b1", linesOfSections(buildProposalModel(input)).get(idOf(input, section))!, keyOf(input, words)));

const printsNothingTwice = (lines: DrawnLine[], before: DrawnLine[]) => {
  const words = (all: DrawnLine[]) => all.filter((line) => !/^(BEO ·|Page \d|Your Company Name|Sample|Sam Sample|\(202\) 555-0100|sam@example|Booking Manager|.*continued)/i.test(line.text)).flatMap((line) => line.text.split(/\s+/)).filter(Boolean).sort();
  expect(overlap(lines)).toBeNull();
  expect(words(lines)).toEqual(words(before));
};
// Where the Word file ends a page: what the next one starts with.
async function wordPages(input: RenderInput) {
  const { model } = await readDocx(await writeDocxBytes(await forWord(buildProposalModel(input), nodeFonts)));
  return model.body.flatMap((block, index) => (block.kind === "pageBreak" ? [plainText(model.body.slice(index + 1, index + 2)).trim()] : []));
}
// The first line of a page under what every page has.
const firstOn = (lines: DrawnLine[], page: number) => {
  const repeats = (line: DrawnLine) => lines.some((other) => other.page !== page && other.text === line.text && Math.abs(other.y - line.y) < 1);
  return lines.filter((line) => line.page === page && !repeats(line)).sort((a, b) => a.y - b.y || a.x - b.x)[0]?.text;
};

describe("sections side by side", () => {
  it("puts Food and Schedule set to Half beside each other, the wider one where it is said to be", async () => {
    for (const [share, wider] of [["left", 1], ["even", 0], ["right", -1]] as const) {
      const input = withLayout(beo(), (base) => ["Food", "Schedule"].reduce((next, name) => withPlace(next, idOf(beo(), name), { width: "half", share }), base));
      const { layout } = await pagesOf(input);
      const [food, schedule] = ["Food", "Schedule"].map((name) => layout.sections.find((one) => one.id === idOf(input, name))!);
      expect(schedule.y).toBeCloseTo(food.y, 0);
      expect(schedule.x).toBeGreaterThan(food.x + food.w);
      expect(Math.sign(Math.round(food.w - schedule.w))).toBe(wider);
    }
  });

  it("goes on over the page when it is too tall for one, with nothing lost or printed twice", async () => {
    const tall = beo((content) => { content.foodSetup.courses[0].lines = Array.from({ length: 70 }, (_, index) => ({ ...content.foodSetup.courses[0].lines[0], id: `d15c0000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`, name: `Sample dish ${index + 1}` })); });
    const { lines } = await pagesOf(tall);
    for (let index = 1; index <= 70; index += 1) expect(lines.filter((line) => line.text === `Sample dish ${index}`), `dish ${index}`).toHaveLength(1);
    expect(find(lines, "Sample dish 70").page).toBeGreaterThan(find(lines, "Sample dish 1").page);
    expect(overlap(lines)).toBeNull();
  });

  it("moves with its width, its columns and the look of its lines", async () => {
    const input = beo();
    const [pulls, food] = [idOf(input, "Pull List"), idOf(input, "Food")];
    const dish = keyOf(input, "Smoked Salmon Blini");
    const moved = withLayout(input, (base) => {
      const changed = withLines(withPlace(base, pulls, { columns: 2, fit: "roomy" }), [dish], { bold: true });
      const order = documentSections(input).filter((one) => !one.header && !one.pageBreak).map((one) => one.id);
      return withOrder(changed, movedTo(movedTo(order, pulls, order[0]), food, order.at(-1)!), new Set(order));
    });
    const { layout, lines } = await pagesOf(moved);
    const boxes = layout.sections.map((one) => one.id);
    expect(boxes.indexOf(pulls)).toBeLessThan(boxes.indexOf(idOf(input, "Event Summary")));
    expect(moved.document.layout!.sections[pulls]).toMatchObject({ columns: 2, fit: "roomy" });
    expect(moved.document.layout!.sections[food].width).toBe("half");
    expect(runsByLine(buildProposalModel(moved)).get(dish)![0].run.bold).toBe(true);
    printsNothingTwice(lines, (await pagesOf(input)).lines);
  });

  it("goes back to the template's order and widths with Reset, and keeps the words and their look", async () => {
    const input = beo();
    const dish = keyOf(input, "Smoked Salmon Blini");
    const changed = withLayout(input, (base) => withLines(withPlace(withOrder(base, [...base.order].reverse(), new Set(base.order)), idOf(input, "Food"), { width: "full", newPage: "on" }), [dish], { italic: true }));
    const back: RenderInput = { ...changed, document: { ...changed.document, layout: withoutPlaces(changed.document.layout, input.template.content.layout) } };
    const [now, first] = [await pagesOf(back), await pagesOf(input)];
    expect(now.layout.sections).toEqual(first.layout.sections);
    expect(now.lines.map((line) => line.text)).toEqual(first.lines.map((line) => line.text));
    expect(runsByLine(buildProposalModel(back)).get(dish)![0].run.italic).toBe(true);
  });
});

describe("a section in two columns", () => {
  const twenty = sampleInput({ customSections: [{ id: "list", title: "House Rules", content: rich.doc(...Array.from({ length: 20 }, (_, index) => rich.p(`Rule ${index + 1}`))) }] });
  const columns = (input: RenderInput) => withLayout(input, (base) => withPlace(base, idOf(input, "House Rules"), { columns: 2 }));
  it("has ten of twenty lines in each", async () => {
    const { lines } = await pagesOf(columns(twenty));
    const xs = Array.from({ length: 20 }, (_, index) => find(lines, `Rule ${index + 1}`).x);
    expect(new Set(xs.slice(0, 10)).size).toBe(1);
    expect(new Set(xs.slice(10)).size).toBe(1);
    expect(xs[10]).toBeGreaterThan(xs[0]);
  });
  it("has the same columns and pairs in the Word file, as text", async () => {
    const xml = async (input: RenderInput) => strFromU8(unzipSync(await writeDocxBytes(await forWord(buildProposalModel(input), nodeFonts)))["word/document.xml"]);
    const rules = await xml(columns(twenty));
    const words = [...rules.matchAll(/Rule (\d+)</g)].map(([, number]) => Number(number));
    expect(words).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    const text = await xml(beo());
    // The two of a row are cells of one row, the left one first.
    const row = text.slice(text.lastIndexOf("<w:tr>", text.indexOf("Whipped Feta")), text.indexOf("Kitchen Prep Starts"));
    expect(row).toContain("Whipped Feta");
    expect(text).not.toMatch(/<w:drawing>(?:(?!<\/w:drawing>).)*Whipped Feta/s);
  });
});

describe("where pages end", () => {
  const plain = beo();
  it("starts a section on the next page with New Page, and not without it", async () => {
    const set = (newPage: "on" | "off") => withLayout(plain, (base) => withPlace(base, idOf(plain, "Drinks"), { newPage }));
    const on = await pagesOf(set("on"));
    expect(firstOn(on.lines, 2)).toBe("DRINKS");
    expect(find((await pagesOf(set("off"))).lines, /^Signature Cocktail Bar/).page).toBe(1);
  });

  it("moves a section that can't split whole when it doesn't fit in the rest of the page", async () => {
    const rules = sampleInput({ customSections: [
      { id: "first", title: "First Part", content: rich.doc(...Array.from({ length: 18 }, (_, index) => rich.p(`Line ${index + 1}`))) },
      { id: "second", title: "Second Part", content: rich.doc(...Array.from({ length: 18 }, (_, index) => rich.p(`Row ${index + 1}`))) },
    ] });
    const set = (split: boolean) => withLayout(rules, (base) => withPlace(withPlace(base, idOf(rules, "First Part"), { newPage: "on" }), idOf(rules, "Second Part"), { split }));
    const [apart, whole] = [await pagesOf(set(true)), await pagesOf(set(false))];
    expect(new Set(Array.from({ length: 18 }, (_, index) => find(apart.lines, `Row ${index + 1}`).page)).size).toBe(2);
    const pages = new Set(Array.from({ length: 18 }, (_, index) => find(whole.lines, `Row ${index + 1}`).page));
    expect([...pages]).toEqual([find(whole.lines, "Line 18").page + 1]);
  });

  it("starts the fourth dish on the next page with a break after the third", async () => {
    const { lines, layout } = await pagesOf(breakBefore(plain, "Food", "Charcuterie Board"));
    expect(find(lines, /^Mushroom Tartlet/).page).toBe(1);
    expect(find(lines, /^Charcuterie Board/).page).toBe(2);
    expect(layout.breaks).toMatchObject([{ id: "b1", page: 0, used: true }, ...layout.breaks.slice(1)]);
  });

  it("keeps the break before the next dish when the dish that had it is gone", async () => {
    const broken = breakBefore(plain, "Food", "Charcuterie Board");
    const without = beo((content) => { content.foodSetup.courses[0].lines.pop(); });
    const { lines } = await pagesOf({ ...without, document: { ...without.document, layout: broken.document.layout } });
    expect(lines.some((line) => line.text.startsWith("Charcuterie"))).toBe(false);
    expect(find(lines, /^Mushroom Tartlet/).page).toBe(1);
    expect(find(lines, "Dinner Stations").page).toBe(2);
  });

  it("ends pages at the same places in the PDF and the Word file", async () => {
    const rules = sampleInput({ customSections: [{ id: "rules", title: "House Rules", content: { type: "doc", content: [...Array.from({ length: 3 }, (_, index) => rich.p(`Rule ${index + 1}`)), { ...rich.p("Rule 4"), attrs: { pageBefore: "x1" } }, rich.p("Rule 5")] } }] });
    const input = withLayout(rules, (base) => withPlace(base, idOf(rules, "Rentals"), { newPage: "on" }));
    const { lines } = await pagesOf(input);
    const starts = await wordPages(input);
    expect(starts).toEqual(["RENTALS", "Rule 4"]);
    for (const start of starts) expect(firstOn(lines, find(lines, start).page)).toBe(start);
  });

  it("never leaves a page empty, whatever is set", async () => {
    const names = documentSections(plain).filter((one) => !one.header && !one.pageBreak);
    const all = withLayout(plain, (base) => names.reduce((next, one) => withPlace(next, one.id, { newPage: "on", split: false }), base));
    const twice: RenderInput = { ...all, document: { ...all.document, layout: { ...all.document.layout!, breaks: names.flatMap((one, index) => { const [first] = linesOfSections(buildProposalModel(plain)).get(one.id) ?? []; return first ? [{ id: `b${index}`, before: first, then: [] }] : []; }) } } };
    for (const input of [all, twice]) for (const page of (await pagesOf(input)).layout.pages) expect(wordsOn(page)).toBeGreaterThan(0);
  });
});
// What a page says besides its header and footer.
const wordsOn = (page: Layout["pages"][number]) => page.items.filter((item) => item.kind === "text" && item.src !== undefined && item.text.trim()).length;

describe("a table in a text", () => {
  const cell = (text: string, header = false, attrs: Record<string, unknown> = {}): RichNode => ({ type: header ? "tableHeader" : "tableCell", attrs, content: [rich.p(text)] });
  const tableOf = (rows: number, widths?: number[]): RichNode => ({ type: "table", content: Array.from({ length: rows + 1 }, (_, row) => ({
    type: "tableRow", content: ["Room", "Seats", "Notes"].map((name, column) => cell(row ? `${name} ${row}${name === "Notes" ? ". Round tables, white linen and a head table by the windows of the hall" : ""}` : name, !row, widths ? { colwidth: [widths[column]] } : {})),
  })) });
  const written = (table: RichNode) => sampleInput({ customSections: [{ id: "rooms", title: "Rooms", content: { type: "doc", content: [table] } }] });

  it("of sixty rows has its header on each page, and no row on two", async () => {
    const { lines, layout } = await pagesOf(written(tableOf(60)));
    const pages = [...new Set(lines.filter((line) => /^Seats \d/.test(line.text)).map((line) => line.page))];
    expect(pages.length).toBeGreaterThan(2);
    for (const page of pages) expect(lines.filter((line) => line.page === page && line.text === "Room")).toHaveLength(1);
    for (let row = 1; row <= 60; row += 1) {
      const start = find(lines, `Seats ${row}`);
      const notes = lines.filter((line) => line.x > start.x && line.page === start.page && line.y >= start.y - 1 && line.y < start.y + 60);
      expect(notes[0].text.startsWith(`Notes ${row}.`)).toBe(true);
    }
    expect(lines.filter((line) => /of the hall$/.test(line.text))).toHaveLength(60);
    expect(layout.tables).toHaveLength(pages.length);
    const xml = strFromU8(unzipSync(await writeDocxBytes(buildProposalModel(written(tableOf(60)))))["word/document.xml"]);
    const rooms = xml.slice(xml.lastIndexOf("<w:tbl>", xml.indexOf("Seats 1<")), xml.indexOf("</w:tbl>", xml.indexOf("Seats 1<")));
    expect(rooms.match(/<w:tblHeader\/>/g)).toHaveLength(1);
    expect(rooms.match(/<w:cantSplit\/>/g)!.length).toBeGreaterThanOrEqual(60);
  });

  it("has the widths it was given on the page and in the Word file", async () => {
    const input = written(tableOf(2, [300, 100, 200]));
    const { layout } = await pagesOf(input);
    const [{ edges }] = layout.tables;
    const shares = (sizes: number[]) => sizes.map((one) => Math.round((one / sizes.reduce((sum, each) => sum + each, 0)) * 100));
    expect(shares(edges.slice(1).map((edge, index) => edge - edges[index]))).toEqual([50, 17, 33]);
    const xml = strFromU8(unzipSync(await writeDocxBytes(buildProposalModel(input)))["word/document.xml"]);
    const grid = xml.slice(xml.lastIndexOf("<w:tblGrid>", xml.indexOf("Seats 1<")), xml.indexOf("Seats 1<"));
    expect(shares([...grid.matchAll(/<w:gridCol w:w="(\d+)"/g)].map(([, width]) => Number(width)))).toEqual([50, 17, 33]);
  });

  it("without widths has columns of one width, as before there were any", async () => {
    const [{ edges }] = (await pagesOf(written(tableOf(2)))).layout.tables;
    const widths = edges.slice(1).map((edge, index) => Math.round(edge - edges[index]));
    expect(new Set(widths).size).toBe(1);
  });
});

describe("the look of a line from the event", () => {
  it("stays when the event changes what the line says", () => {
    const input = beo();
    const dish = keyOf(input, "Smoked Salmon Blini");
    const styled = withLines(emptyLayout(), [dish], { bold: true, color: "#b42318" });
    const renamed = beo((content) => { content.foodSetup.courses[0].lines[1].name = "Cured Trout Blini"; });
    const lines = runsByLine(buildProposalModel({ ...renamed, document: { ...renamed.document, layout: { ...layoutToChange(renamed), lines: styled.lines } } }));
    expect(lines.get(dish)![0].run).toMatchObject({ text: "Cured Trout Blini", bold: true, color: "b42318" });
    const others = [...lines].filter(([key]) => key !== dish && key.split(":")[0] === dish.split(":")[0]).flatMap(([, own]) => own.map(({ run }) => run.color));
    expect(others).not.toContain("b42318");
  });
});

describe("a template with a layout of its own", () => {
  it("gives it to new documents and leaves those made before", async () => {
    const before = beo();
    const own = baseBeoContent();
    const template: TemplateContent = { ...own, layout: withPlace(own.layout ?? emptyLayout(), idOf(before, "Food"), { width: "full" }) };
    const after = beo(undefined, template);
    const widthOf = async (input: RenderInput) => (await pagesOf(input)).layout.sections.find((one) => one.id === idOf(input, "Food"))!.w;
    expect(await widthOf(after)).toBeGreaterThan(await widthOf(before) + 100);
    // A document keeps the version of the template it was made with.
    expect(before.document.layout ?? null).toBeNull();
    expect(await widthOf(beo())).toBe(await widthOf(before));
  });
});

describe("a heading", () => {
  it("is never the last line of a page", async () => {
    const pages = new Set<number>();
    const filled = (count: number) => sampleInput({ customSections: [{ id: "fill", title: "Fill", content: rich.doc(...Array.from({ length: count }, (_, index) => rich.p(`Filler ${index + 1}`)), { ...rich.p("A heading"), attrs: { look: "heading" } } as RichNode, rich.p("What it is over")) }] });
    const metrics = await metricsOf(familiesOf(buildProposalModel(filled(1))), nodeFonts);
    for (let count = 20; count <= 45; count += 1) {
      const input = filled(count);
      const lines = drawnLines(layoutDocument(buildProposalModel(withLayout(input, (base) => withPlace(base, idOf(input, "Fill"), { newPage: "on", fit: "roomy" }))), metrics));
      const { page } = find(lines, "A heading");
      expect(page, `${count} lines above`).toBe(find(lines, "What it is over").page);
      pages.add(page);
    }
    // From the foot of one page to the top of the next.
    expect(pages.size).toBe(2);
  });

  it("is a line of the event too, once it is made one", () => {
    const input = beo();
    const dish = keyOf(input, "Smoked Salmon Blini");
    const paragraphs = (blocks: readonly DocBlock[]): DocParagraph[] => blocks.flatMap((block) =>
      (block.kind === "paragraph" ? [block] : block.kind === "section" ? paragraphs(block.blocks) : block.kind === "rows" ? block.rows.flatMap(({ left, right }) => paragraphs([left, right].flatMap((one) => one ?? []))) : []));
    const kept = (change: LineStyle) => keepsWithNext(paragraphs(buildProposalModel(withLayout(input, (base) => withLines(base, [dish], change))).body).find((block) => plainText([block]).startsWith("Smoked Salmon Blini")));
    expect(kept({ bold: true })).toBe(false);
    expect(kept({ look: "subheading" })).toBe(true);
  });
});
