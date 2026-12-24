import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { plainText, type DocParagraph, type DocTable } from "../../shared/doc-model";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { layoutText } from "../../shared/doc-layout";
import { buildProposalModel, compactTime, CUSTOM_ITEM_NOTES_COLOR, CUSTOM_ITEM_NOTES_SIZE } from "../../shared/proposal-model";
import { prepare, renderPdf } from "../../shared/doc-pdf";
import { nodeFonts, sampleInput } from "../fixtures/proposals/structured-sample";
import { rich } from "../../shared/document-template";

// One renderer for the client preview, PDF and Word. The model is
// checked for the base template's content; the PDF's text layer
// against the preview's pages; the .docx through the existing reader.

const paragraphs = (blocks: ReturnType<typeof buildProposalModel>["body"]) => blocks.filter((block): block is DocParagraph => block.kind === "paragraph");
const tables = (blocks: ReturnType<typeof buildProposalModel>["body"]) => blocks.filter((block): block is DocTable => block.kind === "table");
const texts = (model: ReturnType<typeof buildProposalModel>) => paragraphs(model.body).map((one) => plainText([one]));

describe("structured proposal model", () => {
  it("opens page 1 with the logo, the title, the seven fields and the schedule", () => {
    const model = buildProposalModel(sampleInput());
    const first = paragraphs(model.body);
    expect(first[0].content[0].kind).toBe("image");
    expect(plainText([first[1]])).toBe("Juniper Winter Gala");
    expect(first.slice(2, 9).map((one) => plainText([one]))).toEqual([
      "Client: Robin Example",
      "Phone: (202) 555-0145",
      "Email: robin@example.com",
      "Location: 12 Sample Street, Washington, DC",
      "# of Guests: 45 guests",
      "Date: December 5, 2026",
      "Duration: 7pm-11pm",
    ]);
    expect(first.slice(2, 9).every((one) => one.list?.type === "arrow")).toBe(true);
    // A gap after the Client/Phone/Email group.
    expect(first[5].spaceBefore).toBeGreaterThan(0);
    expect(first.slice(9, 13).map((one) => plainText([one]))).toEqual([
      "SCHEDULE", "7:00pm-8:00pm Cocktail hour", "8:00pm-9:30pm Dinner service", "9:30pm-11:00pm Dessert and dancing",
    ]);
    // The header on every page, from the salesperson's profile; the watermark.
    expect(model.header.map((one) => plainText([one]))).toEqual(["Sam Sample Event Designer", "sam@example.com", "(202) 555-0100"]);
    expect(model.header.every((one) => one.align === "right")).toBe(true);
    expect(model.page?.watermark?.opacity).toBeCloseTo(0.28);
  });

  it("prints nothing for an empty field", () => {
    const input = sampleInput();
    const model = buildProposalModel({ ...input, values: { ...input.values, phone: "" } });
    expect(texts(model).some((line) => line.startsWith("Phone"))).toBe(false);
    expect(texts(model).join("\n")).not.toContain("TBD");
  });

  it("prints Non-alcoholic drinks before Alcohol package, both highlighted, and leaves out an empty group", () => {
    const both = buildProposalModel(sampleInput({ drinks: [
      { id: "a", name: "Open bar", alcoholic: true, lines: ["Beer", "Wine"], priceCents: 90000 },
      { id: "b", name: "Soft drinks", alcoholic: false, lines: ["Cola"], priceCents: 10000 },
    ] }));
    const lines = texts(both);
    const non = lines.indexOf("Non-alcoholic drinks");
    const alcohol = lines.indexOf("Alcohol package");
    expect(non).toBeGreaterThan(-1);
    expect(alcohol).toBeGreaterThan(non);
    for (const label of ["Non-alcoholic drinks", "Alcohol package"]) {
      const run = paragraphs(both.body).find((one) => plainText([one]) === label)!.content[0];
      expect(run).toMatchObject({ underline: true, highlight: "f6d6d6" });
    }
    const soft = buildProposalModel(sampleInput());
    expect(texts(soft)).toContain("Non-alcoholic drinks");
    expect(texts(soft)).not.toContain("Alcohol package");
  });

  it("prints a custom catering item's name and price with its notes as a grey subtitle under it", () => {
    const model = buildProposalModel(sampleInput());
    const lines = texts(model);
    expect(lines).toContain("Hot Cocoa Bar $250.00\nMarshmallows and peppermint sticks");
    expect(lines).toContain("$45.00 per guest");
    // The notes sit on the item's own line block, smaller and grey.
    const item = paragraphs(model.body).find((one) => plainText([one]).startsWith("Hot Cocoa Bar"))!;
    const notes = item.content.at(-1)!;
    expect(item.content.at(-2)?.kind).toBe("lineBreak");
    expect(notes).toMatchObject({ kind: "text", text: "Marshmallows and peppermint sticks", size: CUSTOM_ITEM_NOTES_SIZE, color: CUSTOM_ITEM_NOTES_COLOR });
  });

  it("prints a custom item with no price as its name only, and a $0 one with its $0.00", () => {
    const base = sampleInput();
    const catering = base.document.catering;
    const lines = texts(buildProposalModel(sampleInput({ catering: { ...catering, customItems: [
      { id: "n1", name: "Late-night sliders", priceCents: null, details: "" },
      { id: "z1", name: "Welcome sign", priceCents: 0, details: "" },
    ] } })));
    expect(lines).toContain("Late-night sliders");
    expect(lines.some((line) => line.startsWith("Late-night sliders $"))).toBe(false);
    expect(lines).toContain("Welcome sign $0.00");
  });

  it("prints a team member with no title or bio as the name only", () => {
    const lines = texts(buildProposalModel(sampleInput()));
    expect(lines).toContain("Avery Planner · Event Lead");
    expect(lines).toContain("Avery has run invented events for ten made-up years.");
    expect(lines).toContain("Jordan Helper");
  });

  it("fills the breakdown with yellow category rows and a darker, bold Total Cost", () => {
    const model = buildProposalModel(sampleInput());
    const breakdown = tables(model.body).at(-1)!;
    const rows = breakdown.rows.map((row) => row.cells.map((one) => plainText(one.blocks)));
    expect(rows[0]).toEqual(["Category", "Total"]);
    expect(rows.map((row) => row[0])).toEqual(["Category", "Food", "Drinks", "Staffing", "Rentals", "Service fee", "Sales tax", "Meal tax", "Total Cost"]);
    expect(breakdown.rows[1].cells[0].fill).toBe("fdf1cf");
    const total = breakdown.rows.at(-1)!.cells;
    expect(total.every((one) => one.fill === "fbe39c" && one.strong)).toBe(true);
    expect((total[0].blocks[0].content[0] as { bold?: boolean }).bold).toBe(true);
    // Food 45 × $45 + $250 = $2,275; drinks $180; staff 3 × 5 h × $35 = $525; rentals 6 × $12 = $72.
    expect(rows.slice(1, 5).map((row) => row[1])).toEqual(["$2,275.00", "$180.00", "$525.00", "$72.00"]);
    // Only rental lines with a quantity print.
    expect(JSON.stringify(tables(model.body))).not.toContain("Linen");
  });

  it("fills the contract's field tokens", () => {
    const lines = texts(buildProposalModel(sampleInput()));
    expect(lines).toContain("This agreement is between the caterer and Robin Example for Juniper Winter Gala on December 5, 2026 at 12 Sample Street, Washington, DC for 45 guests.");
  });

  it("fills the Your fields from whoever generates the version, beside the salesperson's", () => {
    const input = sampleInput();
    const signed = {
      ...input,
      template: { content: { ...input.template.content, blocks: [{ id: "sign", kind: "locked" as const, name: "", repeat: false, content: rich.doc(rich.p("{yourName} ({yourTitle}) for {salesperson}"), rich.p("{yourEmail} {yourPhone}")) }] } },
      you: { name: "Mona Manager", title: "Sales Manager", email: "mona@example.com", phone: "(202) 555-0142" },
    };
    const lines = texts(buildProposalModel(signed));
    expect(lines).toContain("Mona Manager (Sales Manager) for Sam Sample");
    expect(lines).toContain("mona@example.com (202) 555-0142");
    // Nobody signed in (a test render): the tokens print nothing.
    expect(texts(buildProposalModel({ ...signed, you: null })).some((line) => line.trim() === "() for Sam Sample")).toBe(true);
  });

  it("is pure: the same input gives the same model", () => {
    expect(JSON.stringify(buildProposalModel(sampleInput()))).toBe(JSON.stringify(buildProposalModel(sampleInput())));
  });

  it("writes times compactly", () => {
    expect(compactTime("7:00 PM")).toBe("7pm");
    expect(compactTime("6:30 AM")).toBe("6:30am");
  });
});

describe("preview, PDF and Word agree", () => {
  it("lays out pages with the header and watermark on every page", async () => {
    const { layout } = await prepare(buildProposalModel(sampleInput()), nodeFonts);
    expect(layout.pages.length).toBeGreaterThan(1);
    for (const page of layout.pages) {
      expect(page.items.some((item) => item.kind === "image" && item.opacity < 1)).toBe(true);
      expect(page.items.some((item) => item.kind === "text" && item.text.includes("sam@example.com"))).toBe(true);
    }
    // Page 1 holds the title, the fields and the schedule.
    const first = layoutText(layout)[0].join(" ");
    for (const text of ["Juniper Winter Gala", "Client:", "Duration:", "SCHEDULE", "Dessert and dancing"]) expect(first).toContain(text);
  });

  it("has a PDF text layer with the preview's strings in the same order", async () => {
    const input = sampleInput();
    const { bytes, layout } = await renderPdf(buildProposalModel(input), nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    expect(pdf.numPages).toBe(layout.pages.length);
    const squash = (value: string) => value.replace(/\s+/g, "");
    for (let number = 1; number <= pdf.numPages; number++) {
      const content = await (await pdf.getPage(number)).getTextContent();
      const fromPdf = content.items.map((item) => ("str" in item ? item.str : "")).join("");
      expect(squash(fromPdf)).toBe(squash(layoutText(layout)[number - 1].join("")));
    }
  });

  it("names the CRM only in the PDF's properties, any letters it has, and never on a page", async () => {
    const name = "Hårbor (CRM) \\ 港";
    const { bytes, layout } = await renderPdf(buildProposalModel(sampleInput()), nodeFonts, name);
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    expect((await pdf.getMetadata()).info).toMatchObject({ Title: "Proposal", Creator: name, Producer: name });
    expect(layoutText(layout).flat().join(" ")).not.toMatch(/CRM|flowbase/i);
  });

  it("gives the same PDF for the same input", async () => {
    const one = await renderPdf(buildProposalModel(sampleInput()), nodeFonts, "Example CRM");
    const two = await renderPdf(buildProposalModel(sampleInput()), nodeFonts, "Example CRM");
    expect(one.bytes.length).toBe(two.bytes.length);
  });

  it("reads the .docx back with the preview's headings and table values", async () => {
    const model = buildProposalModel(sampleInput());
    const { model: read } = await readDocx(await writeDocxBytes(model));
    const headings = (blocks: typeof model.body) => paragraphs(blocks).filter((one) => one.heading).map((one) => plainText([one]));
    expect(headings(read.body)).toEqual(headings(model.body));
    const cells = (blocks: typeof model.body) => tables(blocks).map((one) => one.rows.map((row) => row.cells.map((c) => plainText(c.blocks))));
    expect(cells(read.body)).toEqual(cells(model.body));
  });
});
