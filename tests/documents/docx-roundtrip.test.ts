import { describe, expect, it } from "vitest";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { plainText, type DocBlock, type DocModel, type DocParagraph, type DocTable } from "../../src/features/documents/export/doc-model";
import { LOGO_PNG, syntheticProposalTemplate, TEMPLATE_MENU_LINE, TEMPLATE_PRICE } from "../fixtures/proposals/synthetic-proposal-template";

// A proposal in the template's shape reads
// into the document model and writes back to a .docx with the same structure:
// header logo, tables with merged cells and borders, lists, run styles,
// alignment, page break and footer.

const tables = (model: DocModel) => model.body.filter((block): block is DocTable => block.kind === "table");
const paragraphs = (blocks: DocBlock[]) => blocks.filter((block): block is DocParagraph => block.kind === "paragraph");
// The shape that must survive a round trip: kinds, headings, lists, alignment,
// table spans and the text.
const shape = (model: DocModel) => ({
  header: model.header.map((p) => p.content.map((part) => part.kind)),
  footer: plainText(model.footer),
  blocks: model.body.map((block) =>
    block.kind === "paragraph"
      ? { p: plainText([block]), heading: block.heading, list: block.list?.type, align: block.align }
      : block.kind === "table"
        ? { table: block.rows.map((row) => row.cells.map((c) => [plainText(c.blocks), c.colSpan ?? 1, c.rowSpan ?? 1])), borders: block.borders }
        : { pageBreak: true }),
});

describe("docx round trip", () => {
  it("reads the template's structure", async () => {
    const { model, warnings } = await readDocx(syntheticProposalTemplate());
    expect(warnings).toEqual([]);
    // The header keeps the logo picture and the company name.
    const logo = model.header[0].content[0];
    expect(logo).toMatchObject({ kind: "image", type: "png", width: 200, height: 100, alt: "Company logo" });
    expect(logo.kind === "image" && Array.from(logo.data)).toEqual(Array.from(LOGO_PNG));
    expect(plainText(model.header)).toContain("Sample Catering Co.");
    expect(plainText(model.footer)).toBe("sample-catering.example · 555-0100");
    expect(model.footer[0].align).toBe("center");

    const [title, prepared] = paragraphs(model.body);
    expect(title).toMatchObject({ heading: 1, align: "center" });
    expect(prepared.content).toEqual([
      { kind: "text", text: "Prepared for " },
      { kind: "text", text: "Testwood Family", bold: true },
      { kind: "text", text: " on " },
      { kind: "text", text: "05/08/2027", italic: true },
    ]);
    const lists = paragraphs(model.body).filter((p) => p.list).map((p) => [plainText([p]), p.list?.type]);
    expect(lists).toEqual([["Setup and breakdown", "bullet"], ["Two servers", "bullet"], ["Confirm guest count", "number"], ["Sign and return", "number"]]);

    const [menu, pricing] = tables(model);
    expect(menu.borders).toBe(true);
    expect(plainText([menu])).toContain(TEMPLATE_MENU_LINE);
    // Merged cells: "Food and service" spans two rows; "Total" spans two columns.
    expect(pricing.rows[1].cells[0]).toMatchObject({ rowSpan: 2 });
    expect(pricing.rows[2].cells).toHaveLength(2);
    expect(pricing.rows[4].cells[0]).toMatchObject({ colSpan: 2 });
    const total = paragraphs(model.body).find((p) => plainText([p]).startsWith("Total due"))!;
    expect(total.align).toBe("right");
    expect(total.content[1]).toMatchObject({ text: TEMPLATE_PRICE, bold: true, size: 14, color: "1F4E79" });
    expect(model.body.some((block) => block.kind === "pageBreak")).toBe(true);
  });

  it("writes an edited document back with its layout intact", async () => {
    const { model } = await readDocx(syntheticProposalTemplate());
    // Change a price and a menu line, as the editor would.
    const edited = JSON.parse(JSON.stringify(model, (_key, value) => (value instanceof Uint8Array ? Array.from(value) : value)), (_key, value) =>
      value && value.kind === "image" ? { ...value, data: Uint8Array.from(value.data) } : value) as DocModel;
    const [menu, pricing] = tables(edited);
    const menuRun = menu.rows[2].cells[1].blocks[0].content[0];
    if (menuRun.kind === "text") menuRun.text = "Sample lemon salmon";
    const priceRun = pricing.rows[4].cells[1].blocks[0].content[0];
    if (priceRun.kind === "text") priceRun.text = "$4,900.00";

    const saved = await writeDocxBytes(edited);
    const { model: reopened, warnings } = await readDocx(saved);
    expect(warnings).toEqual([]);
    expect(shape(reopened)).toEqual(shape(edited));
    expect(plainText(reopened.body)).toContain("Sample lemon salmon");
    expect(plainText(reopened.body)).toContain("$4,900.00");
    expect(plainText(reopened.body)).not.toContain(TEMPLATE_MENU_LINE);
    // The header picture and the run styles come through.
    expect(reopened.header[0].content[0]).toMatchObject({ kind: "image", type: "png" });
    const total = paragraphs(reopened.body).find((p) => plainText([p]).startsWith("Total due"))!;
    expect(total.content[1]).toMatchObject({ bold: true, size: 14, color: "1F4E79" });
  });

  it("opens a file with unsupported formatting and names what is simplified", async () => {
    const { model, warnings } = await readDocx(syntheticProposalTemplate({ withTextBox: true }));
    expect(warnings).toEqual(expect.arrayContaining(["Text boxes become ordinary paragraphs.", "Text in columns becomes a single column."]));
    // The text box's text is kept as a paragraph.
    expect(plainText(model.body)).toContain("Boxed sample note");
  });

  it("refuses a file that isn't a Word document", async () => {
    await expect(readDocx(new Uint8Array([1, 2, 3]))).rejects.toThrow("isn't a Word (.docx) document");
  });
});
