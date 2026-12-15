import { describe, expect, it } from "vitest";
import { baseProposalContent, type MenuLayout, type TemplateContent } from "../../shared/document-template";
import type { StructuredDocumentInput } from "../../shared/structured-document";
import { plainText, type DocBlock, type DocParagraph, type DocRun } from "../../src/features/documents/export/doc-model";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { layoutText } from "../../src/features/documents/render/layout";
import { renderPdf } from "../../src/features/documents/render/pdf";
import { buildProposalModel, money, type RenderInput } from "../../src/features/documents/render/proposal-model";
import { nodeFonts, sampleInput } from "../fixtures/proposals/structured-sample";

// FLOW-835: the proposal's menu and drinks in the house format. The template's
// Style chooses Centred list or Grouped by course; custom items and drinks
// print the house way in both. Invented names and prices only (ADR-27).

const paragraphs = (blocks: DocBlock[]) => blocks.filter((block): block is DocParagraph => block.kind === "paragraph");
const texts = (blocks: DocBlock[]) => paragraphs(blocks).map((one) => plainText([one]));
const runs = (one: DocParagraph) => one.content.filter((part): part is DocRun => part.kind === "text");
const find = (blocks: DocBlock[], start: string) => paragraphs(blocks).find((one) => plainText([one]).startsWith(start))!;

// 45 guests: one non-alcoholic package and two alcoholic ones, priced as the
// editor prices them.
const drinks: StructuredDocumentInput["drinks"] = [
  { id: "d1", name: "Mocktail pair", alcoholic: false, lines: ["Lavender fizz", "Berry cooler", "Water"], priceCents: 45000, pricing: { mode: "per_guest", priceCents: 1000 } },
  { id: "d2", name: "Beer/Wine/Liquor (rail)", alcoholic: true, lines: ["Two house beers", "Red and white wine"], priceCents: 216000,
    pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 }, barHours: 4 },
  { id: "d3", name: "Winter cocktails", alcoholic: true, lines: ["Spiced spritz", "Cider punch"], priceCents: 30000, pricing: { mode: "single", priceCents: 30000 } },
];

function house(layout: MenuLayout, change: Partial<StructuredDocumentInput> = {}, options: Pick<RenderInput, "hidePrices"> = {}): RenderInput {
  const input = sampleInput({ drinks, ...change });
  const content: TemplateContent = { ...baseProposalContent(), style: { ...baseProposalContent().style, menuLayout: layout } };
  return { ...input, ...options, template: { content } };
}
const modelOf = (layout: MenuLayout, change: Partial<StructuredDocumentInput> = {}, options: Pick<RenderInput, "hidePrices"> = {}) =>
  buildProposalModel(house(layout, change, options));

// The paragraphs from the Catering quote's heading to the Staffing heading.
const menuAndDrinks = (blocks: DocBlock[]) => {
  const all = paragraphs(blocks);
  const from = all.findIndex((one) => plainText([one]).startsWith("CATERING QUOTE"));
  const to = all.findIndex((one) => plainText([one]) === "STAFFING");
  return all.slice(from, to);
};

describe("FLOW-835 menu layout", () => {
  it("AC1: Centred list prints the Food total, one highlighted Menu line and the dishes centred, no bullets or course headings", () => {
    const blocks = menuAndDrinks(modelOf("centred").body);
    // Food: 45 × $45 + the $250 custom item.
    expect(plainText([blocks[0]])).toBe("CATERING QUOTE $2,275");
    const menu = blocks.filter((one) => plainText([one]).startsWith("Menu "));
    expect(menu.map((one) => plainText([one]))).toEqual(["Menu $45 x 45 guests = $2,025"]);
    const [word, formula] = runs(menu[0]);
    expect(word).toMatchObject({ text: "Menu", underline: true, bold: true, highlight: "f6d6d6" });
    expect(formula).toMatchObject({ bold: true, highlight: "f6d6d6" });
    expect(menu[0].align).toBe("center");
    const dishes = ["Mini crab cakes", "Roasted vegetable skewers", "Herb chicken"].map((name) => blocks.find((one) => plainText([one]) === name)!);
    expect(dishes.every((one) => one.align === "center" && !one.list)).toBe(true);
    // In the editor's order, right after the Menu line.
    expect(blocks.slice(2, 5).map((one) => plainText([one]))).toEqual(["Mini crab cakes", "Roasted vegetable skewers", "Herb chicken"]);
    expect(texts(blocks)).not.toContain("Appetizers");
    expect(texts(blocks)).not.toContain("Entrées");
    expect(blocks.some((one) => one.list)).toBe(false);
  });

  it("AC2: Grouped by course prints the menu as before: the per-guest line, course headings and bullets", () => {
    const grouped = menuAndDrinks(modelOf("grouped").body);
    expect(texts(grouped).slice(0, 6)).toEqual(["CATERING QUOTE", "$45.00 per guest", "Appetizers", "Mini crab cakes", "Roasted vegetable skewers", "Entrées"]);
    expect(find(grouped, "Mini crab cakes").list).toEqual({ type: "bullet", level: 0 });
    // The same menu as a template saved before the choice.
    const before = menuAndDrinks(buildProposalModel(sampleInput({ drinks })).body);
    const menu = (blocks: DocParagraph[]) => blocks.slice(0, blocks.findIndex((one) => plainText([one]).startsWith("Hot Cocoa Bar")));
    expect(menu(grouped)).toEqual(menu(before));
  });

  it("AC3: a custom item prints its underlined name with the price in bold, its details in italics beneath; no price prints no amount", () => {
    for (const layout of ["centred", "grouped"] as const) {
      const blocks = menuAndDrinks(modelOf(layout).body);
      const item = find(blocks, "Hot Cocoa Bar");
      expect(plainText([item])).toBe("Hot Cocoa Bar $250");
      const [name, price] = runs(item);
      expect(name).toMatchObject({ text: "Hot Cocoa Bar", underline: true, highlight: "f6d6d6" });
      expect(price).toMatchObject({ text: " $250", bold: true });
      const details = blocks[blocks.indexOf(item) + 1];
      expect(plainText([details])).toBe("Marshmallows and peppermint sticks");
      expect(runs(details)[0].italic).toBe(true);
      // Centred under the dishes, or left aligned under the courses.
      expect(item.align).toBe(layout === "centred" ? "center" : undefined);
      expect(details.align).toBe(item.align);
    }
    const free = menuAndDrinks(modelOf("centred", { catering: { perGuestCents: 4500, menuItems: [], customItems: [{ id: "c1", name: "Hot Cocoa Bar", priceCents: null, details: "Marshmallows" }] } }).body);
    expect(texts(free)).toContain("Hot Cocoa Bar");
    expect(texts(free)).toContain("Marshmallows");
    expect(texts(free).some((line) => line.startsWith("Hot Cocoa Bar ") || line.includes("—") || line.includes("$0"))).toBe(false);
  });
});

describe("FLOW-835 drinks", () => {
  it("AC4: one non-alcoholic line and two numbered alcohol lines, each with its formula and total, in both layouts", () => {
    for (const layout of ["centred", "grouped"] as const) {
      const lines = texts(menuAndDrinks(modelOf(layout).body));
      const start = lines.indexOf("NON-ALCOHOLIC DRINKS $450");
      expect(start).toBeGreaterThan(-1);
      expect(lines.slice(start)).toEqual([
        "NON-ALCOHOLIC DRINKS $450",
        "Mocktail pair $10 per guest x 45 guests = $450",
        "Lavender fizz · Berry cooler · Water",
        "ALCOHOL PACKAGE $2,460",
        "1. Beer/Wine/Liquor (rail) $8 per person x 45 guests x 1.5 servings per hr x 4 hrs = $2,160",
        "Two house beers · Red and white wine",
        "2. Winter cocktails package = $300",
        "Spiced spritz · Cider punch",
      ]);
      // No separate DRINKS heading: the two groups are the headings.
      expect(lines).not.toContain("DRINKS");
    }
    const blocks = menuAndDrinks(modelOf("centred").body);
    const rail = find(blocks, "1. Beer");
    expect(rail.align).toBe("center");
    expect(runs(rail).find((run) => run.text === "Beer/Wine/Liquor (rail)")?.underline).toBe(true);
    expect(runs(rail).at(-1)).toMatchObject({ text: "$2,160", bold: true });
  });

  it("AC5: only the packages on the proposal print", () => {
    // The catalogue's other packages never reach the document; a proposal
    // with only the mocktails prints no alcohol group at all.
    const lines = texts(menuAndDrinks(modelOf("centred", { drinks: [drinks[0]] }).body));
    expect(lines.filter((line) => /DRINKS|PACKAGE/.test(line))).toEqual(["NON-ALCOHOLIC DRINKS $450"]);
    expect(lines.join("\n")).not.toContain("Winter cocktails");
  });

  it("prints a package with no price by name only, and the block heading when there are no drinks", () => {
    const unpriced = { ...drinks[0], priceCents: 0, pricing: { mode: "per_guest" as const, priceCents: null } };
    expect(texts(menuAndDrinks(modelOf("centred", { drinks: [unpriced] }).body))).toContain("Mocktail pair");
    expect(texts(menuAndDrinks(modelOf("centred", { drinks: [] }).body))).toContain("DRINKS");
  });

  it("AC6: with prices hidden no formula or dollar amount prints in the menu or drinks; names and drink lists still do", () => {
    for (const layout of ["centred", "grouped"] as const) {
      const lines = texts(menuAndDrinks(modelOf(layout, {}, { hidePrices: true }).body));
      expect(lines.filter((line) => line.includes("$") || / x \d+ guests/.test(line))).toEqual([]);
      expect(lines).toContain("Hot Cocoa Bar");
      expect(lines).toContain("NON-ALCOHOLIC DRINKS");
      expect(lines).toContain("1. Beer/Wine/Liquor (rail)");
      expect(lines).toContain("Two house beers · Red and white wine");
      expect(lines.some((line) => line.startsWith("Menu"))).toBe(false);
    }
  });

  it("writes whole dollars without cents and anything else to the cent", () => {
    expect(money(202500)).toBe("$2,025");
    expect(money(1250)).toBe("$12.50");
    expect(money(0)).toBe("$0");
  });
});

describe("FLOW-835 preview, PDF and Word agree", () => {
  const wanted = [
    "Menu $45 x 45 guests = $2,025",
    "Hot Cocoa Bar $250",
    "Marshmallows and peppermint sticks",
    "Mocktail pair $10 per guest x 45 guests = $450",
    "1. Beer/Wine/Liquor (rail) $8 per person x 45 guests x 1.5 servings per hr x 4 hrs = $2,160",
    "2. Winter cocktails package = $300",
  ];

  it("AC7: the PDF's pages carry the preview's Menu line, custom item and numbered packages", async () => {
    const { layout } = await renderPdf(modelOf("centred"), nodeFonts);
    const squash = (value: string) => value.replace(/\s+/g, "");
    const all = squash(layoutText(layout).flat().join(""));
    for (const line of wanted) expect(all).toContain(squash(line));
  });

  it("AC7: the Word file has the same lines, centred, with the underlines and italics", async () => {
    const model = modelOf("centred");
    const { model: read } = await readDocx(await writeDocxBytes(model));
    for (const line of wanted) {
      const paragraph = find(read.body, line);
      expect(plainText([paragraph])).toBe(line);
      expect(paragraph.align).toBe("center");
    }
    expect(runs(find(read.body, "Hot Cocoa Bar")).find((run) => run.text.startsWith("Hot Cocoa Bar"))?.underline).toBe(true);
    expect(runs(find(read.body, "Marshmallows"))[0].italic).toBe(true);
  });

  it("AC8: a template saved before the choice prints as it did", () => {
    const before = texts(buildProposalModel(sampleInput({ drinks })).body);
    expect(before).toContain("$45.00 per guest");
    expect(before).toContain("Hot Cocoa Bar $250.00\nMarshmallows and peppermint sticks");
    expect(before).toContain("Non-alcoholic drinks");
    expect(before).toContain("Mocktail pair $450.00");
    expect(before.some((line) => line.startsWith("Menu "))).toBe(false);
  });
});
