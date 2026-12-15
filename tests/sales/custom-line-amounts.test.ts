import { describe, expect, it } from "vitest";
import { pricedSectionLabels, rich } from "../../shared/document-template";
import {
  estimatedBreakdown,
  structuredDocumentSchema,
  structuredInvoiceContent,
  structuredPricing,
  withoutBlankCustomLines,
  type StructuredDocumentInput,
} from "../../shared/structured-document";
import { plainText, type DocBlock, type DocParagraph, type DocTable } from "../../src/features/documents/export/doc-model";
import { buildProposalModel } from "../../src/features/documents/render/proposal-model";
import { readStructuredDraft, writeStructuredDraft } from "../../src/features/sales/structured-editor/structured-draft";
import { sampleInput } from "../fixtures/proposals/structured-sample";

// FLOW-838: a custom section line's amount is optional. A line with no amount
// adds nothing to totals, prints with an empty amount cell, isn't copied to an
// invoice; a section with no amounts prints as a list and isn't in the
// breakdown; $0.00 typed on purpose stays $0.00.

const section = (lines: { id: string; name: string; amountCents: number | null }[], title = "Extras") =>
  ({ id: `cs-${title}`, title, content: rich.doc(rich.p("")), lines });
const doc = (change: Partial<StructuredDocumentInput> = {}) => structuredDocumentSchema.parse({
  templateId: "5a5a0000-0000-4000-8000-000000000002",
  templateVersionId: "5a5a0000-0000-4000-8000-000000000001",
  templateVersion: 1,
  ...change,
});
const valet = { id: "l1", name: "Valet attendants", amountCents: null };
const coat = { id: "l2", name: "Coat check", amountCents: 15_000 };
const breakdown = (document: ReturnType<typeof doc>) => estimatedBreakdown(document, [], pricedSectionLabels, 45);

describe("FLOW-838 custom section lines without an amount", () => {
  it("AC1: the schema accepts a line with a name and no amount; a name is still required", () => {
    expect(doc({ customSections: [section([valet])] }).customSections[0].lines[0].amountCents).toBeNull();
    expect(structuredDocumentSchema.safeParse({ ...doc(), customSections: [section([{ id: "l1", name: " ", amountCents: 100 }])] }).success).toBe(false);
  });

  it("drops lines with no name and no amount on save, and keeps $0.00 typed on purpose", () => {
    const blank = { id: "l3", name: "", amountCents: null };
    const zero = { id: "l4", name: "Parking", amountCents: 0 };
    const cleaned = withoutBlankCustomLines({ customSections: [section([valet, blank, zero])] });
    expect(cleaned.customSections[0].lines).toEqual([valet, zero]);
  });

  it("AC2: a line with no amount changes neither the section total nor the Estimated breakdown", () => {
    const without = breakdown(doc({ customSections: [section([coat])] }));
    const withValet = breakdown(doc({ customSections: [section([coat, valet])] }));
    expect(withValet).toEqual(without);
    expect(withValet.sections).toEqual([{ key: "custom:cs-Extras", section: null, label: "Extras", cents: 15_000 }]);
  });

  it("AC3: a section with no amounts is not a row in the Estimated breakdown", () => {
    const result = breakdown(doc({ customSections: [section([valet, { id: "l2", name: "Coat check", amountCents: null }])] }));
    expect(result.sections).toEqual([]);
    expect(result.totalCents).toBe(0);
  });

  it("leaves a line with no amount out of the version's priced lines", () => {
    const pricing = structuredPricing(doc({ customSections: [section([coat, valet])] }), [], 45);
    expect(pricing.lines.map((line) => line.name)).toEqual(["Coat check"]);
    expect(pricing.totalCents).toBe(15_000);
  });

  it("AC6: an invoice made from the proposal has no line for a line with no amount", () => {
    const document = doc({ customSections: [section([coat, valet]), section([{ id: "l5", name: "Photo booth", amountCents: null }], "Fun")] });
    const { lines } = structuredInvoiceContent(document, breakdown(document));
    expect(lines).toEqual([{ id: "custom:cs-Extras", section: "Extras", description: "Coat check", amountCents: 15_000 }]);
  });

  it("keeps a draft on this device readable with a line just added", () => {
    const document = doc({ customSections: [section([coat])] });
    const withBlank = { ...document, customSections: [section([coat, { id: "l3", name: "", amountCents: null }])] };
    writeStructuredDraft("flowbase.structured-edit.test", withBlank as typeof document);
    expect(readStructuredDraft("flowbase.structured-edit.test")?.document.customSections[0].lines).toEqual([coat]);
  });
});

describe("FLOW-838 printing custom section lines", () => {
  const model = (lines: { id: string; name: string; amountCents: number | null }[]) =>
    buildProposalModel(sampleInput({ customSections: [section(lines)] })).body;
  const after = (body: DocBlock[], title: string) => body.slice(body.findIndex((block) => block.kind === "paragraph" && plainText([block]) === title) + 1);
  const rows = (table: DocTable) => table.rows.map((row) => row.cells.map((cell) => plainText(cell.blocks)));

  it("AC2: a line with no amount prints its name with an empty amount cell; the total is unchanged", () => {
    const table = after(model([coat, valet]), "EXTRAS").find((block): block is DocTable => block.kind === "table")!;
    expect(rows(table)).toEqual([["Item", "Amount"], ["Coat check", "$150.00"], ["Valet attendants", ""], ["Total", "$150.00"]]);
  });

  it("AC3: a section with no amounts prints as a list with no Amount column and no Total row", () => {
    const blocks = after(model([valet, { id: "l2", name: "Coat check", amountCents: null }]), "EXTRAS");
    const next = blocks.slice(0, blocks.findIndex((block) => block.kind === "paragraph" && Boolean(block.heading)));
    expect(next.some((block) => block.kind === "table")).toBe(false);
    const list = next.filter((block): block is DocParagraph => block.kind === "paragraph" && Boolean(block.list));
    expect(list.map((one) => plainText([one]))).toEqual(["Valet attendants", "Coat check"]);
    expect(list.every((one) => one.list?.type === "bullet")).toBe(true);
  });

  it("AC7: a version saved before the change with a $0.00 line still prints $0.00", () => {
    const table = after(model([{ id: "l1", name: "Item", amountCents: 0 }]), "EXTRAS").find((block): block is DocTable => block.kind === "table")!;
    expect(rows(table)).toEqual([["Item", "Amount"], ["Item", "$0.00"], ["Total", "$0.00"]]);
  });
});
