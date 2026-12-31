// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { richText } from "../../shared/document-template";
import type { PdfLayoutBlock } from "../../shared/pdf-layout";
import { formatCents } from "../../shared/proposal-pricing";
import { estimatedBreakdown, structuredDocumentSchema, structuredPricing, type StructuredContext, type StructuredDocument, type StructuredDocumentInput } from "../../shared/structured-document";
import { breakdownLabels } from "../../shared/proposal-model";
import { inSteps } from "../../src/features/documents/export/steps";
import { pdfPageLayouts, readProposalPdfLines } from "../../src/features/sales/proposal-pdf";
import { IMPORTED_CONTENT, proposalFromPdf, withCustomSlot } from "../../src/features/sales/structured-editor/proposal-from-pdf";
import { blobOf, syntheticPdf, syntheticScanPdf } from "../fixtures/documents/synthetic-documents";
import { syntheticBulletedProposal, syntheticPreparedForProposal } from "../fixtures/documents/synthetic-proposals";
import { PDF_LINES_CENTS, PDF_LOOSE_LINES, PDF_PAGE_HEADER, pdfProposal } from "../fixtures/proposals/synthetic-pdf-proposal";
import { SAMPLE_TEMPLATE, SAMPLE_VALUES } from "../fixtures/proposals/structured-sample";

// A PDF proposal's lines in the proposal editor's document.
const uuid = (last: number) => `5a5a0000-0000-4000-8000-${String(last).padStart(12, "0")}`;
const contextOf = (change: Partial<StructuredContext> = {}, document: Partial<StructuredDocumentInput> = {}): StructuredContext => ({
  proposalId: uuid(10), proposalTitle: "Juniper Winter Gala", leadId: uuid(11), eventId: null, eventTitle: "Juniper Winter Gala",
  versionId: null, versionNumber: null, template: SAMPLE_TEMPLATE, values: SAMPLE_VALUES, guestCount: 45, company: "", salesperson: null, you: null, pictures: {},
  document: structuredDocumentSchema.parse({ templateId: SAMPLE_TEMPLATE.templateId, templateVersionId: SAMPLE_TEMPLATE.id, templateVersion: 1, values: SAMPLE_VALUES, ...document }),
  ...change,
});
const catalog = {
  menuItems: [{ id: uuid(20), kind: "recipe" as const, name: "Mini Crab Cakes", category: "Appetizers" }],
  rentals: [{ id: uuid(21), name: "Chiavari Chairs", category: "Chairs", rentalPriceCents: 900 }],
};
const linesOf = async (bytes: Uint8Array) => readProposalPdfLines(blobOf(bytes), pdfjs);
const convert = async (bytes: Uint8Array, context = contextOf()) => inSteps(proposalFromPdf(await linesOf(bytes), context, catalog));
const convertBlocks = (blocks: Omit<PdfLayoutBlock, "id">[], context = contextOf()) =>
  inSteps(proposalFromPdf(blocks.map((block, index) => ({ id: `block-${index}`, ...block })), context, null));
const lines = (...texts: string[]) => texts.map((text): Omit<PdfLayoutBlock, "id"> => ({ kind: text === text.toUpperCase() ? "heading" : "paragraph", text }));
const imported = (document: StructuredDocument) => document.customSections.flatMap((section) => section.content.content.map((node) => richText(node)));
const totalOf = (document: StructuredDocument) => estimatedBreakdown(document, document.adjustments ?? [], breakdownLabels, 45).totalCents;

describe("an imported PDF proposal as the editor's document", () => {
  it("puts the menu, drinks, staffing, rentals, fees and schedule in their sections with the PDF's prices", async () => {
    const { document } = await convert(await pdfProposal());
    expect(structuredDocumentSchema.safeParse(document).error).toBeUndefined();
    expect(document.schedule.map((row) => [row.time, row.description])).toEqual([["6pm-7pm", "Setup and load in"], ["7pm-11pm", "Party and buffet service"]]);
    expect(document.catering.perGuestCents).toBe(4500);
    expect(document.catering.menuItems.map((item) => [item.group, item.name, item.recipeId])).toEqual([
      ["Appetizers", "Mini crab cakes", uuid(20)], ["Appetizers", "Mock spring rolls (vegan)", null], ["Entrees", "Pretend herb chicken", null],
    ]);
    expect(document.catering.customItems).toEqual([expect.objectContaining({ name: "Hot cocoa bar with marshmallows", priceCents: 25_000 })]);
    // One printed price for all the drinks: it goes on the alcohol.
    expect(document.drinks.map((pack) => [pack.name, pack.alcoholic, pack.lines, pack.priceCents])).toEqual([
      ["Non-alcoholic drinks", false, ["Sparkling cider", "Infused water station"], 0],
      ["Alcohol package", true, ["House red and white wine", "Two signature cocktails"], 90_000],
    ]);
    expect(document.eventDrinks?.custom.map((pack) => pack.id)).toEqual(document.drinks.map((pack) => pack.packageId));
    expect(document.staffing.map(({ position, count, hours, hourlyRateCents }) => [position, count, hours, hourlyRateCents])).toEqual([["Server", 3, 5, 3500], ["Bartender", 1, 5, 4000]]);
    expect(document.rentals.map((line) => [line.item, line.details, line.unitPriceCents, line.quantity, line.itemId])).toEqual([
      ["Chiavari chairs", "gold", 500, 45, uuid(21)], ["Round tables", "60 in", 1200, 6, null],
    ]);
    expect(document.adjustments?.map((row) => [row.label, row.type, row.mode, row.amount, row.appliesTo])).toEqual([
      ["Service Fee (20%)", "fee", "percent", 20, "all"], ["Discount", "discount", "fixed", 20_000, "all"],
      ["Sales Tax (6%)", "tax", "percent", 6, "all"], ["Meal Tax (4%)", "tax", "percent", 4, ["catering_quote", "drinks", "staffing"]],
    ]);
  });

  it("puts what no section takes in one Imported Content section, in the PDF's order, wrapped lines joined", async () => {
    const { document, unplaced } = await convert(await pdfProposal());
    expect(document.customSections.map((section) => section.title)).toEqual([IMPORTED_CONTENT]);
    const [greeting, promise, first, second, ...rest] = PDF_LOOSE_LINES;
    expect(imported(document)).toEqual([PDF_PAGE_HEADER, greeting, "Folding chairs | white | $3.00", promise, `${first} ${second}`, ...rest]);
    expect(unplaced).toBe(9);
  });

  it.each([
    ["the sample event's PDF", () => pdfProposal(), contextOf()],
    ["a PDF whose total and details differ from the event's", () => pdfProposal("$9,999.99"), contextOf({ values: { ...SAMPLE_VALUES, clientName: "Someone Else", guestCount: "50" }, guestCount: 50 })],
    ["the bulleted layout", () => syntheticPdf(syntheticBulletedProposal("•")), contextOf()],
    ["the Prepared For layout", () => syntheticPdf(syntheticPreparedForProposal), contextOf()],
  ])("leaves no line of the PDF out: %s", async (_name, pdf, context) => {
    const bytes = await pdf();
    const { document } = await convert(bytes, context);
    const wordsOf = (text: string) => text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").replace(/\.00\b/g, "").match(/[a-z0-9.]*[a-z0-9]/g) ?? [];
    const breakdown = estimatedBreakdown(document, document.adjustments ?? [], breakdownLabels, context.guestCount);
    // Everything the editor shows: the document, the event's own details, the
    // amounts it works out, and the names of its sections and columns.
    const shown = new Set(wordsOf([
      ...[...JSON.stringify([document, context.template, context.values]).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]),
      ...[document.catering.perGuestCents ?? 0, ...document.staffing.flatMap((line) => [line.hourlyRateCents, line.hourlyRateCents * line.hours * line.count]),
        ...document.rentals.flatMap((line) => [line.unitPriceCents, line.unitPriceCents * line.quantity]), ...document.catering.customItems.map((item) => item.priceCents ?? 0),
        ...breakdown.sections.map((row) => row.cents), ...breakdown.adjustments.map((row) => Math.abs(row.cents)), breakdown.totalCents].map(formatCents),
      ...document.staffing.flatMap((line) => [String(line.hours), String(line.count)]), ...document.rentals.map((line) => String(line.quantity)),
      "Client Phone Email Venue/Location # of Guests Date Duration Position Hours Rate Item Details Cost per Unit/Set Price Quantity Qty Total per guest hr Rental items",
      // The event's phone, date and times, as the PDF writes them.
      "202-555-0145 Dec 5, 2026 7pm-11pm",
    ].join(" ")));
    const pages = await pdfPageLayouts(new Uint8Array(bytes), pdfjs);
    const missing = pages.flatMap((page) => page.runs.map((run) => run.text)).filter((run) => !wordsOf(run).every((word) => shown.has(word)));
    expect(missing).toEqual([]);
  });

  it("keeps the PDF's total while it differs from the editor's, and nothing when they agree", async () => {
    const agreeing = await convert(await pdfProposal());
    expect(totalOf(agreeing.document)).toBe(PDF_LINES_CENTS);
    expect(agreeing.document.pdfTotalCents).toBeNull();
    const differing = await convert(await pdfProposal("$6,000.00"));
    expect(totalOf(differing.document)).toBe(PDF_LINES_CENTS);
    expect(differing.document.pdfTotalCents).toBe(600_000);
    // The line itself isn't lost when the notice is dismissed.
    expect(imported(differing.document)).toContain("Total Cost | $6,000.00");
  });

  it("puts a detail that isn't what the event says in Imported Content", async () => {
    const { document } = await convertBlocks(lines("Client: Robin Example", "Phone: 202-555-0199", "Date: Sunday, December 6, 2026", "Duration: 7pm-11pm"));
    expect(imported(document)).toEqual(["Phone: 202-555-0199", "Date: Sunday, December 6, 2026"]);
  });

  it("ends a section at a heading it doesn't know, unless dishes follow it", async () => {
    const { document } = await convertBlocks(lines("MENU", "Sample soup", "GARDEN STATION", "Invented salad", "HOW WE WORK", "Our invented team arrives two hours early to set every table.", "Then we cook."));
    expect(document.catering.menuItems.map((item) => [item.group, item.name])).toEqual([["", "Sample soup"], ["Garden station", "Invented salad"]]);
    expect(imported(document)).toEqual(["HOW WE WORK", "Our invented team arrives two hours early to set every table.", "Then we cook."]);
  });

  it("gives a section priced only as a whole its printed price", async () => {
    const { document } = await convertBlocks([
      ...lines("MENU", "Sample soup", "STAFFING", "3 Servers", "ESTIMATED BREAKDOWN"),
      ...[["Food", "$1,200.00"], ["Staffing", "$500.00"], ["Delivery", "$75.50"], ["Total", "$1,775.50"]].map((row) => ({ kind: "table" as const, text: row.join(" | "), rows: [row] })),
    ]);
    expect(document.catering.customItems).toEqual([expect.objectContaining({ name: "Food", priceCents: 120_000 })]);
    expect(document.staffing.map((line) => [line.position, line.count, line.hourlyRateCents])).toEqual([["Servers", 3, 0], ["Staffing", 1, 50_000]]);
    expect(document.adjustments).toEqual([expect.objectContaining({ label: "Delivery", type: "fee", mode: "fixed", amount: 7550 })]);
    expect([document.pdfTotalCents, imported(document)]).toEqual([null, []]);
  });

  it("keeps the event's linked rentals and drinks, and reads a package named again as that package", async () => {
    const pricing = { mode: "single" as const, priceCents: 40_000 };
    const pack = (id: string, name: string) => ({ id: `drinks-${id}`, name, alcoholic: true, lines: [], priceCents: 40_000, packageId: id, custom: true, pricing, barHours: 4, lineRefs: [] });
    const rental = (id: string, item: string) => ({ id: `rental-${id}`, itemId: id, item, details: "", category: "", unitPriceCents: 100, quantity: 2 });
    const context = contextOf({ eventId: uuid(30) }, {
      rentals: [rental(uuid(21), "Chiavari Chairs"), rental(uuid(22), "Market lights")],
      drinks: [pack(uuid(31), "Alcohol Package"), pack(uuid(32), "Toast")],
      eventDrinks: { custom: [{ id: uuid(31), name: "Alcohol Package", type: "alcoholic", pricing, lines: [] }, { id: uuid(32), name: "Toast", type: "alcoholic", pricing, lines: [] }] },
    });
    const { document } = await convert(await pdfProposal(), context);
    expect(document.rentals.map((line) => [line.item, line.quantity])).toEqual([["Chiavari chairs", 45], ["Round tables", 6], ["Market lights", 2]]);
    expect(document.drinks.map((one) => one.name)).toEqual(["Toast", "Non-alcoholic drinks", "Alcohol package"]);
    expect(document.eventDrinks?.custom.map((one) => one.name)).toEqual(["Toast", "Non-alcoholic drinks", "Alcohol package"]);
    // The linked item the PDF doesn't name still counts, so the totals differ.
    expect(document.pdfTotalCents).toBe(PDF_LINES_CENTS);
  });

  it("shows Imported Content on a template with no place for custom sections", async () => {
    const template = { ...SAMPLE_TEMPLATE, content: { ...SAMPLE_TEMPLATE.content, blocks: SAMPLE_TEMPLATE.content.blocks.filter((block) => block.kind !== "custom" && block.id !== "drinks") } };
    const context = contextOf({ template });
    const { document } = await convertBlocks(lines("DRINKS", "Sparkling cider"), context);
    // The template has no Drinks either, so the drinks aren't lost.
    expect([document.drinks, imported(document)]).toEqual([[], ["DRINKS", "Sparkling cider"]]);
    const blocks = withCustomSlot(template, document).content.blocks.map((block) => block.kind);
    expect(blocks[blocks.indexOf("breakdown") - 1]).toBe("custom");
    expect(withCustomSlot(SAMPLE_TEMPLATE, document)).toBe(SAMPLE_TEMPLATE);
  });

  it("reads no lines from a PDF with no text", async () => {
    expect(await linesOf(await syntheticScanPdf())).toEqual([]);
  });

  it("lets the page answer while a long PDF is read, and stays within the document's limits", async () => {
    let turns = 0;
    const ticking = setInterval(() => { turns += 1; }, 0);
    const paragraphs = Array.from({ length: 6000 }, (_, index) => `Loose paragraph ${index} says something no section of the editor has a place for.`);
    const { document } = await convertBlocks([...lines("MENU", ...Array.from({ length: 320 }, (_, index) => `Sample dish ${index}`), "HOW WE WORK"), ...lines(...paragraphs)]);
    clearInterval(ticking);
    expect(turns).toBeGreaterThan(0);
    expect(structuredDocumentSchema.safeParse(document).success).toBe(true);
    expect(document.catering.menuItems).toHaveLength(300);
    expect(imported(document).join("\n")).toContain("Sample dish 319");
    expect(imported(document).join("\n")).toContain("Loose paragraph 5999");
  });

  it("prices the version as the editor does", async () => {
    const { document } = await convert(await pdfProposal());
    expect(structuredPricing(document, document.adjustments ?? [], 45).totalCents).toBe(PDF_LINES_CENTS);
  });
});
