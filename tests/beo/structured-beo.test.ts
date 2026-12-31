import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { plainBeoContent, baseProposalContent, templateContentSchema, type PublishedTemplate } from "../../shared/document-template";
import {
  beoLineKey,
  beoLines,
  beoSectionChanges,
  buildBeoDocument,
  drinkLineKeys,
  droppedLineNotes,
  proposalChanges,
  pruneLineNotes,
  resyncBeoDocument,
  type BeoBuildInput,
} from "../../shared/structured-beo";
import { beoTimelineRows } from "../../shared/beo-document";
import { structuredDocumentSchema, type BeoParts, type RentalLine, type StructuredDocument } from "../../shared/structured-document";
import { plainText, type DocModel } from "../../shared/doc-model";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { buildProposalModel, type RenderInput } from "../../shared/proposal-model";
import { prepare, renderPdf } from "../../shared/doc-pdf";
import { layoutDocument, layoutText, type Layout, type TextItem } from "../../shared/doc-layout";
import JSZip from "jszip";
import { nodeFonts, SAMPLE_VALUES } from "../fixtures/proposals/structured-sample";

// A structured BEO built from a structured proposal version: the
// build mapping, the re-sync merge rules, the change log rows
// and the exported files' text. Invented values only.

const BEO_TEMPLATE: PublishedTemplate = {
  id: "5b5b0000-0000-4000-8000-000000000001",
  templateId: "5b5b0000-0000-4000-8000-000000000002",
  name: "Base default BEO",
  documentType: "beo",
  number: 1,
  content: plainBeoContent(),
};
const ids = { proposal: "5c5c0000-0000-4000-8000-000000000001", v1: "5c5c0000-0000-4000-8000-0000000000a1", v2: "5c5c0000-0000-4000-8000-0000000000a2" };
const groups = ["Appetizers", "Appetizers", "Appetizers", "Entrées", "Entrées", "Entrées", "Desserts", "Desserts"];
const proposalDoc = (change: Partial<StructuredDocument> = {}) => structuredDocumentSchema.parse({
  templateId: "5a5a0000-0000-4000-8000-000000000002",
  templateVersionId: "5a5a0000-0000-4000-8000-000000000001",
  templateVersion: 1,
  values: { ...SAMPLE_VALUES, guestCount: "45" },
  catering: {
    perGuestCents: 4_500,
    menuItems: groups.map((group, index) => ({ id: `m${index}`, name: `Synthetic dish ${index + 1}`, group })),
    customItems: [{ id: "cocoa", name: "Synthetic cocoa bar", priceCents: 25_000, details: "marshmallows" }],
  },
  staffing: [
    { id: "s1", position: "Synthetic server", hourlyRateCents: 6_000, hours: 4, count: 3 },
    { id: "s2", position: "Synthetic bartender", hourlyRateCents: 8_000, hours: 4, count: 1 },
    { id: "s3", position: "Synthetic chef", hourlyRateCents: 9_000, hours: 6, count: 1 },
  ],
  schedule: [{ id: "row1", time: "7pm", description: "Doors open" }],
  ...change,
});
const drinks = ["Mocktail Duo", "Synthetic Rail Bar", "Holiday Signature Cocktails"].map((name, index) => ({
  id: `drinks-${index}`, name, alcoholic: index > 0, lines: [`Synthetic drink ${index + 1}`], priceCents: 10_000 * (index + 1),
  packageId: null, custom: false, pricing: { mode: "single" as const, priceCents: 10_000 }, barHours: 4, lineRefs: [`custom:0`],
}));
const rental = (index: number): RentalLine => ({
  id: `rental-${index}`, itemId: null, item: `Synthetic rental ${index + 1}`, details: index === 0 ? "By the bar" : "", category: "Synthetic",
  unitPriceCents: 1_500, quantity: index + 1, source: "manual", generatedQuantity: null, associatedFrom: [],
});
const rentals = [0, 1, 2, 3, 4].map(rental);
const input = (document = proposalDoc(), version = { id: ids.v1, number: 1 }, guests = "45"): BeoBuildInput => ({
  template: BEO_TEMPLATE,
  version: { proposalId: ids.proposal, versionId: version.id, versionNumber: version.number, document },
  values: { ...SAMPLE_VALUES, guestCount: guests },
  drinks,
  rentals,
  transportation: "Synthetic Truck A",
  components: "food, drinks, staffing, rentals",
});

describe("building a structured BEO", () => {
  it("fills Menu, Drinks, Staff and Setup with the proposal's items and guests from the event", () => {
    const beo = buildBeoDocument(input());
    expect(beo.documentType).toBe("beo");
    expect(beo.templateVersionId).toBe(BEO_TEMPLATE.id);
    expect(beo.catering.menuItems).toHaveLength(8);
    expect(beo.catering.customItems.map((item) => item.name)).toEqual(["Synthetic cocoa bar"]);
    expect(beo.drinks.map((pack) => pack.name)).toEqual(["Mocktail Duo", "Synthetic Rail Bar", "Holiday Signature Cocktails"]);
    expect(beo.staffing.map((line) => line.position)).toEqual(["Synthetic server", "Synthetic bartender", "Synthetic chef"]);
    expect(beo.rentals.map((line) => line.item)).toHaveLength(5);
    expect(beo.values.guestCount).toBe("45");
    expect(beo.beo).toMatchObject({
      builtFrom: { proposalId: ids.proposal, versionId: ids.v1, versionNumber: 1 },
      overridden: [],
      timeline: [{ time: "7pm", what: "Doors open", who: "" }],
      transportation: "Synthetic Truck A",
    });
  });

  it("carries no price", () => {
    const beo = buildBeoDocument(input());
    expect(beo.catering.perGuestCents).toBeNull();
    expect([
      ...beo.catering.customItems.map((item) => item.priceCents),
      ...beo.drinks.map((pack) => pack.priceCents),
      ...beo.staffing.map((line) => line.hourlyRateCents),
      ...beo.rentals.map((line) => line.unitPriceCents),
    ].every((cents) => cents === 0)).toBe(true);
    expect(beo.drinks.every((pack) => pack.pricing === null)).toBe(true);
  });
});

describe("re-sync from a newer proposal version", () => {
  const v2Doc = proposalDoc({
    values: { ...SAMPLE_VALUES, guestCount: "55" },
    catering: { ...proposalDoc().catering, menuItems: [...proposalDoc().catering.menuItems, { id: "m9", recipeId: null, name: "Synthetic dish 9", group: "Desserts" }] },
  });

  it("names what changed: guests and menu", () => {
    const changes = proposalChanges(proposalDoc(), v2Doc);
    expect(changes.map((one) => one.key)).toEqual(["guests", "menu"]);
    expect(changes[0]).toMatchObject({ from: "45", to: "55" });
  });

  it("updates guests and the menu, keeping the timeline and custom sections", () => {
    const built = buildBeoDocument(input());
    const edited: StructuredDocument = {
      ...built,
      customSections: [{ id: "c1", title: "Synthetic parking note", content: { type: "doc", content: [] }, lines: [] }],
      beo: { ...built.beo!, timeline: [...built.beo!.timeline, { id: "row2", time: "8pm", what: "Dinner", who: "Synthetic captain" }], kitchenNotes: { Desserts: "Plate at 9pm" } },
    };
    const next = resyncBeoDocument(edited, { ...input(v2Doc, { id: ids.v2, number: 2 }, "55") });
    expect(next.values.guestCount).toBe("55");
    expect(next.catering.menuItems).toHaveLength(9);
    expect(next.beo?.builtFrom).toMatchObject({ versionId: ids.v2, versionNumber: 2 });
    expect(next.beo?.timeline.map((row) => row.what)).toEqual(["Doors open", "Dinner"]);
    expect(next.beo?.kitchenNotes).toEqual({ Desserts: "Plate at 9pm" });
    expect(next.customSections.map((one) => one.title)).toEqual(["Synthetic parking note"]);
  });

  it("keeps an overridden Drinks section and its edited line", () => {
    const built = buildBeoDocument(input());
    const overridden: StructuredDocument = {
      ...built,
      drinks: built.drinks.map((pack, index) => (index === 0 ? { ...pack, lines: ["Synthetic edited lemonade"] } : pack)),
      beo: { ...built.beo!, overridden: ["drinks"] },
    };
    const next = resyncBeoDocument(overridden, { ...input(v2Doc, { id: ids.v2, number: 2 }), drinks: drinks.slice(0, 1) });
    expect(next.drinks).toHaveLength(3);
    expect(next.drinks[0].lines).toEqual(["Synthetic edited lemonade"]);
    // Not overridden: Staff follows the proposal.
    const notOverridden = resyncBeoDocument(built, { ...input(v2Doc, { id: ids.v2, number: 2 }), drinks: drinks.slice(0, 1) });
    expect(notOverridden.drinks.map((pack) => pack.name)).toEqual(["Mocktail Duo"]);
  });
});

// Every Menu, Drinks, Staff and Setup line can carry a note, kept
// by the line's key in the BEO's own parts.
describe("BEO line notes", () => {
  const withNotes = (doc: StructuredDocument, lineNotes: Record<string, string>, overridden: BeoParts["overridden"] = []): StructuredDocument =>
    ({ ...doc, beo: { ...doc.beo!, lineNotes, overridden } });
  const v2 = (menuItems: StructuredDocument["catering"]["menuItems"]) => input(proposalDoc({ catering: { ...proposalDoc().catering, menuItems } }), { id: ids.v2, number: 2 });

  it("gives every line a key: dishes, custom items, drinks by package and ref, staff and setup lines", () => {
    const keys = beoLines(buildBeoDocument(input())).map((line) => line.key);
    expect(keys).toContain("menu:m0");
    expect(keys).toContain("custom:cocoa");
    expect(keys).toContain("drink:drinks-0:custom:0");
    expect(keys).toContain("staff:s1");
    expect(keys).toContain("setup:rental-0");
    expect(new Set(keys).size).toBe(keys.length);
    // A drink with no ref, or the same ref twice, is told apart by its place.
    expect(drinkLineKeys({ id: "p", lines: ["a", "b", "c", "d"], lineRefs: ["bar:x", "bar:x", "", "menu:r"] }))
      .toEqual(["drink:p:bar:x", "drink:p:bar:x~1", "drink:p:#2", "drink:p:menu:r"]);
  });

  it("opens a BEO saved before line notes with its group notes intact and no line notes", () => {
    const built = buildBeoDocument(input());
    // Saved before line notes: the parts have no lineNotes at all.
    const oldParts: Record<string, unknown> = { ...built.beo!, kitchenNotes: { Appetizers: "Pass on trays" } };
    delete oldParts.lineNotes;
    const parsed = structuredDocumentSchema.parse({ ...built, beo: oldParts });
    expect(parsed.beo?.kitchenNotes).toEqual({ Appetizers: "Pass on trays" });
    expect(parsed.beo?.lineNotes).toEqual({});
  });

  it("keeps the notes of lines still there after a re-sync that adds a dish, and a note on an overridden line", () => {
    const built = withNotes(buildBeoDocument(input()), {
      [beoLineKey.menu({ id: "m0" })]: "Plate on slate",
      [beoLineKey.staff({ id: "s1" })]: "Black aprons",
      "drink:drinks-0:custom:0": "Shake hard",
    });
    const next = resyncBeoDocument(built, v2([...proposalDoc().catering.menuItems, { id: "m9", recipeId: null, name: "Synthetic dish 9", group: "Desserts" }]));
    expect(next.catering.menuItems).toHaveLength(9);
    expect(next.beo?.lineNotes).toEqual(built.beo!.lineNotes);
    expect(droppedLineNotes(built, next)).toEqual([]);
  });

  it("drops the note of a dish the proposal no longer has, and names it for the review", () => {
    const built = withNotes(buildBeoDocument(input()), { "menu:m0": "Plate on slate", "menu:m1": "Garnish last" });
    const next = resyncBeoDocument(built, v2(proposalDoc().catering.menuItems.filter((item) => item.id !== "m1")));
    expect(next.beo?.lineNotes).toEqual({ "menu:m0": "Plate on slate" });
    expect(droppedLineNotes(built, next)).toEqual([{ key: "menu:m1", name: "Synthetic dish 2", note: "Garnish last" }]);
  });

  it("keeps an overridden Menu's notes on a re-sync, whatever the proposal did", () => {
    const built = withNotes(buildBeoDocument(input()), { "menu:m1": "Garnish last" }, ["menu"]);
    const next = resyncBeoDocument(built, v2([]));
    expect(next.catering.menuItems).toHaveLength(8);
    expect(next.beo?.lineNotes).toEqual({ "menu:m1": "Garnish last" });
  });

  it("moves a note with its dish in an overridden Menu, and removes it with the dish", () => {
    const built = withNotes(buildBeoDocument(input()), { "menu:m1": "Garnish last" }, ["menu"]);
    const items = built.catering.menuItems;
    const moved: StructuredDocument = { ...built, catering: { ...built.catering, menuItems: [items[1], items[0], ...items.slice(2)] } };
    const notesByName = (doc: StructuredDocument) => beoLines(doc).flatMap((line) => (doc.beo!.lineNotes[line.key] ? [[line.name, doc.beo!.lineNotes[line.key]]] : []));
    expect(notesByName(pruneLineNotes(moved))).toEqual([["Synthetic dish 2", "Garnish last"]]);
    expect(beoLines(moved).map((line) => line.name).slice(0, 2)).toEqual(["Synthetic dish 2", "Synthetic dish 1"]);
    const removed = pruneLineNotes({ ...moved, catering: { ...moved.catering, menuItems: moved.catering.menuItems.slice(1) } });
    expect(removed.beo?.lineNotes).toEqual({});
  });

  it("never prints a line note on the proposal", () => {
    const built = withNotes(buildBeoDocument(input()), { "menu:m0": "Synthetic plating note", "staff:s1": "Synthetic apron note" });
    const proposal: PublishedTemplate = { ...BEO_TEMPLATE, documentType: "proposal", content: baseProposalContent() };
    const model = buildProposalModel({
      template: proposal, document: { ...built, documentType: "proposal" }, values: { ...SAMPLE_VALUES, guestCount: "45" }, title: SAMPLE_VALUES.eventTitle, guestCount: 45, images: {},
    });
    const text = JSON.stringify(model.body);
    expect(text).toContain("Synthetic dish 1");
    expect(text).not.toContain("Synthetic plating note");
    expect(text).not.toContain("Synthetic apron note");
  });
});

// A line that is a recipe with a BEO note starts with a copy of it
// when it first arrives on the BEO; afterwards the note is the BEO's.
describe("Line notes from recipes, and printing", () => {
  const recipe = { rib: "5c5c0000-0000-4000-8000-0000000000b1", tart: "5c5c0000-0000-4000-8000-0000000000b2", lemonade: "5c5c0000-0000-4000-8000-0000000000b3", salad: "5c5c0000-0000-4000-8000-0000000000b4" };
  const barCola = "5c5c0000-0000-4000-8000-0000000000c1";
  const recipeNotes = { [recipe.rib]: "Plate the jus last\nWarm plates", [recipe.tart]: "", [recipe.lemonade]: "Mint sprig", [recipe.salad]: "Dress at the pass" };
  const menu = (items: [string, string | null, string][]) => items.map(([id, recipeId, name]) => ({ id, recipeId, name, group: "Entrées" }));
  const doc = (items = menu([["m0", recipe.rib, "Synthetic short rib"], ["m1", recipe.tart, "Synthetic tart"]])) =>
    proposalDoc({ catering: { perGuestCents: null, menuItems: items, customItems: [{ id: "cocoa", name: "Synthetic cocoa bar", priceCents: null, details: "" }] } });
  const softDrinks = {
    ...drinks[0], id: "drinks-soft", name: "Synthetic soft drinks", lines: ["Synthetic lemonade", "Synthetic cola", "Synthetic iced tea"],
    lineRefs: [`menu:${recipe.lemonade}`, `bar:${barCola}`, "custom:0"],
  };
  const noted = (document = doc(), version = { id: ids.v1, number: 1 }): BeoBuildInput => ({ ...input(document, version), drinks: [softDrinks], recipeNotes });

  it("starts a new BEO's dishes and recipe-book drinks with their recipe's BEO note, nothing else", () => {
    const built = buildBeoDocument(noted());
    expect(built.beo?.lineNotes).toEqual({
      "menu:m0": "Plate the jus last\nWarm plates",
      [`drink:drinks-soft:menu:${recipe.lemonade}`]: "Mint sprig",
    });
  });

  it("gives a dish arriving in a re-sync its recipe's note, and a cleared note stays cleared", () => {
    const built = buildBeoDocument(noted());
    // The planner edits the rib's note and clears the lemonade's.
    const edited: StructuredDocument = { ...built, beo: { ...built.beo!, lineNotes: { "menu:m0": "Sauce on the side" } } };
    const next = resyncBeoDocument(edited, noted(doc(menu([["m0", recipe.rib, "Synthetic short rib"], ["m1", recipe.tart, "Synthetic tart"], ["m2", recipe.salad, "Synthetic salad"]])), { id: ids.v2, number: 2 }));
    expect(next.beo?.lineNotes).toEqual({ "menu:m0": "Sauce on the side", "menu:m2": "Dress at the pass" });
  });

  it("leaves the recipe's note alone when the BEO's copy changes", () => {
    const notes = { ...recipeNotes };
    const built = buildBeoDocument({ ...noted(), recipeNotes: notes });
    built.beo!.lineNotes["menu:m0"] = "Changed on the BEO";
    expect(notes[recipe.rib]).toBe("Plate the jus last\nWarm plates");
  });

  const printed = (document: StructuredDocument) => buildProposalModel({
    template: BEO_TEMPLATE, document, values: { ...SAMPLE_VALUES, guestCount: "45" }, title: SAMPLE_VALUES.eventTitle, guestCount: 45, images: {},
  });
  const paragraphWith = (model: DocModel, line: string) =>
    model.body.find((block): block is Extract<DocModel["body"][number], { kind: "paragraph" }> => block.kind === "paragraph" && plainText([block]).startsWith(line));
  const withLineNotes = (lineNotes: Record<string, string>) => {
    const built = buildBeoDocument({ ...noted(), recipeNotes: {} });
    return { ...built, beo: { ...built.beo!, lineNotes } };
  };

  it("prints a line's note in italics right under it, its line breaks kept; a line with none prints as before", () => {
    const model = printed(withLineNotes({ "menu:m0": "Plate the jus last\nWarm plates", [`drink:drinks-soft:menu:${recipe.lemonade}`]: "Mint sprig" }));
    const rib = paragraphWith(model, "Synthetic short rib")!;
    expect(rib.list).toEqual({ type: "bullet", level: 0 });
    expect(rib.content).toMatchObject([
      { kind: "text", text: "Synthetic short rib" },
      { kind: "lineBreak" },
      { kind: "text", text: "Plate the jus last", italic: true },
      { kind: "lineBreak" },
      { kind: "text", text: "Warm plates", italic: true },
    ]);
    expect(paragraphWith(model, "Synthetic tart")!.content).toMatchObject([{ kind: "text", text: "Synthetic tart" }]);
    expect(paragraphWith(model, "Synthetic lemonade")!.content.slice(1)).toMatchObject([{ kind: "lineBreak" }, { kind: "text", text: "Mint sprig", italic: true }]);
    expect(paragraphWith(model, "Synthetic cola")!.content).toMatchObject([{ kind: "text", text: "Synthetic cola" }]);
    // Without notes every line prints as before: no extra paragraph or line.
    const plain = printed(withLineNotes({}));
    expect(paragraphWith(plain, "Synthetic short rib")!.content).toMatchObject([{ kind: "text", text: "Synthetic short rib" }]);
    expect(plain.body.length).toBe(model.body.length);
  });

  it("prints a staff or setup line's note in italics under the line's first cell", () => {
    const model = printed(withLineNotes({ "staff:s1": "Black aprons", "setup:rental-0": "Ivory only" }));
    const cells = model.body.flatMap((block) => (block.kind === "table" ? block.rows.map((row) => row.cells[0].blocks) : []));
    const staff = cells.find((blocks) => plainText(blocks).startsWith("Synthetic server"))!;
    expect(staff[0].kind === "paragraph" && staff[0].content).toMatchObject([{ kind: "text", text: "Synthetic server" }, { kind: "lineBreak" }, { kind: "text", text: "Black aprons", italic: true }]);
    expect(plainText(cells.find((blocks) => plainText(blocks).startsWith("Synthetic rental 1"))!)).toContain("Ivory only");
  });

  it("lines the note up with its line's text in the PDF, and Word has it in italics", async () => {
    const model = printed(withLineNotes({ "menu:m0": "Plate the jus last" }));
    const { layout } = await prepare(model, nodeFonts);
    const items = layout.pages.flatMap((page) => page.items.filter((item): item is TextItem => item.kind === "text"));
    const ribLine = items.find((item) => item.text === "Synthetic short rib")!;
    const note = items.find((item) => item.text === "Plate the jus last")!;
    expect(note.face).toBe("body-italic");
    expect(note.x).toBe(ribLine.x);
    expect(note.y).toBeGreaterThan(ribLine.y);
    const zip = await JSZip.loadAsync(await writeDocxBytes(model));
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toMatch(/<w:i\/>(?:(?!<\/w:r>).)*Plate the jus last/s);
  });

  it("never prints a recipe's note on the proposal", () => {
    const built = buildBeoDocument(noted());
    const proposal: PublishedTemplate = { ...BEO_TEMPLATE, documentType: "proposal", content: baseProposalContent() };
    const model = buildProposalModel({
      template: proposal, document: { ...built, documentType: "proposal", beo: null }, values: { ...SAMPLE_VALUES, guestCount: "45" }, title: SAMPLE_VALUES.eventTitle, guestCount: 45, images: {},
    });
    const text = JSON.stringify(model.body);
    expect(text).not.toContain("Plate the jus last");
    expect(text).not.toContain("Mint sprig");
  });
});

// The printed BEO keeps a drink package's name and its drinks on
// one page when they fit on one, a menu group's heading with its first dish
// and a line with its note, in the preview/PDF layout and in Word.
describe("A printed BEO keeps lines together", () => {
  const pack = (number: number, count: number): StructuredDocument["drinks"][number] => ({
    ...drinks[0], id: `drinks-p${number}`, name: `Synthetic package ${number}`,
    lines: Array.from({ length: count }, (_, at) => `Synthetic package ${number} drink ${at + 1}`), lineRefs: Array.from({ length: count }, (_, at) => `custom:${at}`),
  });
  const packs = [pack(1, 6), pack(2, 8), pack(3, 5)];
  // Notes on some dishes and drinks, and a staff line.
  const lineNotes = {
    "menu:m0": "Synthetic dish note 1\nsecond line", "menu:m5": "Synthetic dish note 6",
    "drink:drinks-p1:custom:5": "Synthetic drink note 1-6", "drink:drinks-p2:custom:0": "Synthetic drink note 2-1\nsecond line", "drink:drinks-p3:custom:2": "Synthetic drink note 3-3",
    "staff:s1": "Synthetic staff note",
  };
  // The seed BEO, with more or fewer dishes ahead of its drinks so the
  // packages fall at every place on the page.
  const model = (extraDishes: number, drinkPacks = packs) => {
    const built = buildBeoDocument(input());
    const menuItems = [
      ...built.catering.menuItems,
      ...Array.from({ length: extraDishes }, (_, at) => ({ id: `x${at}`, recipeId: null, name: `Synthetic extra dish ${at + 1}`, group: "Desserts" })),
    ];
    return buildProposalModel({
      template: BEO_TEMPLATE, values: { ...SAMPLE_VALUES, guestCount: "45" }, title: SAMPLE_VALUES.eventTitle, guestCount: 45, images: {},
      document: { ...built, catering: { ...built.catering, menuItems }, drinks: drinkPacks, beo: { ...built.beo!, lineNotes } },
    });
  };
  let metrics: Awaited<ReturnType<typeof prepare>>["fonts"]["metrics"];
  const layoutOf = async (doc: DocModel): Promise<Layout> => {
    metrics ??= (await prepare(doc, nodeFonts)).fonts.metrics;
    return layoutDocument(doc, metrics);
  };
  const pageOf = (layout: Layout, text: string) =>
    layout.pages.findIndex((page) => page.items.some((item) => item.kind === "text" && item.text === text));
  const variants = Array.from({ length: 36 }, (_, at) => at * 2);

  it("never prints a drink alone at the top of a page: a package that fits on a page moves to the next one whole", async () => {
    let moved = 0;
    for (const extra of variants) {
      const layout = await layoutOf(model(extra));
      for (const one of packs) {
        const head = pageOf(layout, one.name);
        expect(head, `${extra} extra dishes`).toBeGreaterThanOrEqual(0);
        for (const line of one.lines) expect(pageOf(layout, line), `${line} with ${extra} extra dishes`).toBe(head);
        // The package starts a page when the page before had room for its name.
        if (head > 0 && layoutText(layout)[head][0] === one.name) moved += 1;
      }
    }
    expect(moved).toBeGreaterThan(0);
  }, 30_000);

  it("keeps a line and its note on one page, and a group's heading with its first dish", async () => {
    for (const extra of variants) {
      const layout = await layoutOf(model(extra));
      for (const [line, note] of [
        ["Synthetic dish 1", "Synthetic dish note 1"], ["Synthetic dish 1", "second line"], ["Synthetic dish 6", "Synthetic dish note 6"],
        ["Synthetic package 1 drink 6", "Synthetic drink note 1-6"], ["Synthetic package 2 drink 1", "Synthetic drink note 2-1"], ["Synthetic package 3 drink 3", "Synthetic drink note 3-3"],
      ]) expect(pageOf(layout, note), `${note} with ${extra} extra dishes`).toBe(pageOf(layout, line));
      expect(pageOf(layout, "Synthetic staff note")).toBe(pageOf(layout, "Synthetic server"));
      for (const [group, first] of [["Appetizers", "Synthetic dish 1"], ["Entrées", "Synthetic dish 4"], ["Desserts", "Synthetic dish 7"]])
        expect(pageOf(layout, group), `${group} with ${extra} extra dishes`).toBe(pageOf(layout, first));
    }
  }, 30_000);

  it("splits a package longer than a page with at least two drinks on each side of every break", async () => {
    const long = pack(9, 70);
    for (const extra of variants) {
      const layout = await layoutOf(model(extra, [long]));
      const pages = long.lines.map((line) => pageOf(layout, line));
      expect(pages[0]).toBe(pageOf(layout, long.name));
      const perPage = new Map<number, number>();
      for (const page of pages) perPage.set(page, (perPage.get(page) ?? 0) + 1);
      expect(perPage.size).toBeGreaterThan(1);
      for (const [page, count] of perPage) expect(count, `page ${page + 1} with ${extra} extra dishes`).toBeGreaterThanOrEqual(2);
      expect(pages).toEqual([...pages].sort((a, b) => a - b));
    }
  }, 30_000);

  it("asks Word to keep them together too", async () => {
    const doc = model(0);
    const keeps = doc.body.filter((block) => block.kind === "paragraph" && (block.keepWithNext || block.keepLines)).map((block) => block.kind === "paragraph" && [plainText([block]).split("\n")[0], Boolean(block.keepWithNext), Boolean(block.keepLines)]);
    expect(keeps).toEqual(expect.arrayContaining([
      ["Appetizers", true, false],
      ["Synthetic dish 1", false, true],
      ["Synthetic package 1", true, false],
      ["Synthetic package 1 drink 5", true, false],
      ["Synthetic package 1 drink 6", false, true],
    ]));
    const xml = await (await JSZip.loadAsync(await writeDocxBytes(doc))).file("word/document.xml")!.async("string");
    const paragraphOf = (text: string) => xml.split("</w:p>").find((one) => one.includes(`>${text}<`)) ?? "";
    expect(paragraphOf("Synthetic package 1")).toContain("<w:keepNext/>");
    expect(paragraphOf("Synthetic package 1 drink 6")).toContain("<w:keepLines/>");
    expect(paragraphOf("Synthetic package 1 drink 6")).not.toContain("<w:keepNext/>");
  });
});

describe("the change log of a save", () => {
  it("has one row per part that changed, with what it read before and after", () => {
    const before = buildBeoDocument(input());
    const after: StructuredDocument = {
      ...before,
      photos: [{ id: "p1", attachmentId: "5c5c0000-0000-4000-8000-0000000000f1", caption: "Synthetic view" }],
      beo: { ...before.beo!, components: "food, drinks", kitchenNotes: { Entrées: "Sauce on the side" }, lineNotes: { [beoLineKey.menu(before.catering.menuItems[0])]: "Synthetic note" } },
    };
    const changes = beoSectionChanges(before, after);
    expect(changes.map((one) => one.label)).toEqual(["Notes on lines", "Kitchen notes", "Components", "Photos"]);
    expect(changes[0]).toMatchObject({ from: "", to: "Synthetic dish 1: Synthetic note" });
    expect(changes[3]).toMatchObject({ from: "", to: "Synthetic view" });
    expect(beoSectionChanges(before, before)).toEqual([]);
    // Another photo with the same caption is a change too.
    const swapped = { ...after, photos: [{ ...after.photos[0], attachmentId: "5c5c0000-0000-4000-8000-0000000000f2" }] };
    expect(beoSectionChanges(after, swapped).map((one) => one.label)).toEqual(["Photos"]);
  });
});

describe("BEO output", () => {
  const beo = (): StructuredDocument => {
    const built = buildBeoDocument(input());
    return {
      ...built,
      customSections: [{ id: "c1", title: "Synthetic parking note", content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Use the side gate." }] }] }, lines: [{ id: "l1", name: "Ignored", amountCents: 500 }] },
      ],
      beo: { ...built.beo!, kitchenNotes: { Entrées: "Sauce on the side" } },
    };
  };
  const renderInput = (): RenderInput => ({
    template: BEO_TEMPLATE, document: beo(), values: { ...SAMPLE_VALUES, guestCount: "45" }, title: SAMPLE_VALUES.eventTitle, guestCount: 45, images: {},
  });
  const allText = (model: DocModel) => model.body.map((block) => (block.kind === "paragraph" ? plainText([block]) : block.kind === "table" ? block.rows.map((row) => row.cells.map((one) => plainText(one.blocks)).join(" | ")).join("\n") : "")).join("\n");
  const every = [
    "EVENT SUMMARY", "Synthetic Truck A", "food, drinks, staffing, rentals",
    "MENU FOR 45 GUESTS", "Synthetic dish 1", "Synthetic dish 8", "Sauce on the side", "Synthetic cocoa bar",
    "DRINKS", "Holiday Signature Cocktails", "Synthetic drink 3",
    "STAFF", "Synthetic bartender",
    "TIMELINE", "Doors open",
    "SETUP / DECOR", "Synthetic rental 5", "By the bar",
    "SYNTHETIC PARKING NOTE", "Use the side gate.",
  ];

  it("prints every section and never a price", () => {
    const text = allText(buildProposalModel(renderInput()));
    for (const expected of every) expect(text).toContain(expected);
    expect(text).not.toMatch(/\$\d/);
  });

  it("exports PDF and Word files whose text has every section's content", async () => {
    const model = buildProposalModel(renderInput());
    const { bytes } = await renderPdf(model, nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    let fromPdf = "";
    for (let number = 1; number <= pdf.numPages; number++)
      fromPdf += (await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
    const squash = (value: string) => value.replace(/\s+/g, "");
    for (const expected of every) expect(squash(fromPdf)).toContain(squash(expected));
    const { model: read } = await readDocx(await writeDocxBytes(model));
    const fromWord = allText(read);
    for (const expected of every) expect(fromWord).toContain(expected);
  });
});

// A BEO's page header (locked text marked to print at the top of
// the page) prints on page 1 only, in the preview/PDF pages and in Word; a
// proposal's still repeats on every page.
describe("BEO header on the first page only", () => {
  const headerBlock = {
    id: "page-header", kind: "locked", name: "Header", repeat: true,
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Synthetic header line" }] }] },
  };
  const [first, ...rest] = plainBeoContent().blocks;
  // Two page breaks make the BEO at least three pages long.
  const longBeo: PublishedTemplate = {
    ...BEO_TEMPLATE,
    content: templateContentSchema.parse({
      ...plainBeoContent(),
      blocks: [headerBlock, first, { id: "break-1", kind: "page_break" }, ...rest.slice(0, 3), { id: "break-2", kind: "page_break" }, ...rest.slice(3)],
    }),
  };
  const beoInput = (): RenderInput => ({
    template: longBeo, document: buildBeoDocument(input()), values: { ...SAMPLE_VALUES, guestCount: "45" }, title: SAMPLE_VALUES.eventTitle, guestCount: 45, images: {},
  });
  const wordXml = async (model: DocModel) => {
    const zip = await JSZip.loadAsync(await writeDocxBytes(model));
    const files = Object.keys(zip.files);
    const read = (name: string) => zip.file(name)!.async("string");
    const headers = await Promise.all(files.filter((name) => /^word\/header\d+\.xml$/.test(name)).map(async (name) => ({ name, xml: await read(name) })));
    return { document: await read("word/document.xml"), rels: await read("word/_rels/document.xml.rels"), headers };
  };

  it("puts the header on page 1 only of a 3-page BEO, and pages 2+ start higher", async () => {
    const model = buildProposalModel(beoInput());
    expect(model.headerFirstPageOnly).toBe(true);
    expect(model.header.map((one) => plainText([one]))).toEqual(["Synthetic header line"]);
    const { layout } = await prepare(model, nodeFonts);
    expect(layout.pages.length).toBeGreaterThanOrEqual(3);
    const pages = layoutText(layout).map((texts) => texts.join(" "));
    expect(pages[0]).toContain("Synthetic header line");
    for (const page of pages.slice(1)) expect(page).not.toContain("Synthetic header line");
    // Pages 2+ gain the header's room: their first line sits higher than page 1's body.
    const topOf = (index: number) => Math.min(...layout.pages[index].items.filter((item): item is TextItem => item.kind === "text" && item.text !== "Synthetic header line" && !/^\d+$/.test(item.text)).map((item) => item.y));
    expect(topOf(1)).toBeLessThan(topOf(0));
  });

  it("has the header on page 1 only in the saved PDF", async () => {
    const { bytes } = await renderPdf(buildProposalModel(beoInput()), nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    expect(pdf.numPages).toBeGreaterThanOrEqual(3);
    const texts: string[] = [];
    for (let number = 1; number <= pdf.numPages; number++)
      texts.push((await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(""));
    expect(texts[0].replace(/\s+/g, "")).toContain("Syntheticheaderline");
    for (const text of texts.slice(1)) expect(text.replace(/\s+/g, "")).not.toContain("Syntheticheaderline");
  });

  it("writes the header as Word's first-page header (titlePage)", async () => {
    const { document, rels, headers } = await wordXml(buildProposalModel(beoInput()));
    expect(document).toContain("<w:titlePg");
    const firstRef = /<w:headerReference w:type="first" r:id="(rId\d+)"/.exec(document)?.[1];
    const defaultRef = /<w:headerReference w:type="default" r:id="(rId\d+)"/.exec(document)?.[1];
    expect(firstRef).toBeTruthy();
    const target = (id: string) => new RegExp(`Id="${id}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] ?? new RegExp(`Target="([^"]+)"[^>]*Id="${id}"`).exec(rels)?.[1];
    const xmlOf = (id: string | undefined) => headers.find((one) => id && one.name === `word/${target(id)}`)?.xml ?? "";
    expect(xmlOf(firstRef)).toContain("Synthetic header line");
    expect(xmlOf(defaultRef)).not.toContain("Synthetic header line");
  });

  it("keeps a proposal's header on every page", async () => {
    const proposal: PublishedTemplate = { ...BEO_TEMPLATE, documentType: "proposal", content: baseProposalContent() };
    const model = buildProposalModel({ ...beoInput(), template: proposal, document: { ...buildBeoDocument(input()), documentType: "proposal", beo: null } });
    expect(model.headerFirstPageOnly).toBeUndefined();
    expect(model.header.length).toBeGreaterThan(0);
    const { document } = await wordXml(model);
    expect(document).not.toContain("<w:titlePg");
    expect(document).not.toContain('w:type="first"');
  });
});

describe("the BEO's timeline is the event's", () => {
  const entry = (id: string, startTime: string, activity: string, notes = "", who: { type: "role"; label: string } | null = null) => ({ id, startTime, endTime: "", activity, where: "", notes, who });
  it("lists the event's entries in order: time, what happens, who with notes; another day carries its date", () => {
    expect(beoTimelineRows([
      { date: "2026-12-04", isEventDay: false, entries: [entry("a", "15:00", "Synthetic load-in")] },
      { date: "2026-12-05", isEventDay: true, entries: [entry("b", "13:30", "Synthetic crew arrives", "Truck B", { type: "role", label: "Captain" }), entry("c", "18:30", "Synthetic dinner")] },
    ])).toEqual([
      { id: "a", time: "Dec 4, 2026, 3:00 PM", what: "Synthetic load-in", who: "" },
      { id: "b", time: "1:30 PM", what: "Synthetic crew arrives", who: "Captain · Truck B" },
      { id: "c", time: "6:30 PM", what: "Synthetic dinner", who: "" },
    ]);
  });
});

it("keeps package dishes together on the kitchen sheet without quoting the price", () => {
  const quote = proposalDoc();
  const pack = { id: crypto.randomUUID(), name: "Lunch", mode: "flat" as const, priceCents: 1500, clientDescription: "",
    menuItems: ["Rice", "Beans"].map((name) => ({ recipeId: crypto.randomUUID(), name })) };
  quote.catering.packages = [pack];
  const { catering } = buildBeoDocument(input(quote));
  expect(catering.menuItems.slice(-2)).toMatchObject([{ name: "Rice", group: "Lunch" }, { name: "Beans", group: "Lunch" }]);
  expect(catering.packages).toBeUndefined();
});
