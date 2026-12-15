// @vitest-environment node
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { addPricingTable, fillDocxTemplate, fillWordXml, isPricingPlaceholder, pricingTableXml } from "../../worker/records/sales/proposal-draft-docx";
import { draftMissing, draftUnfinished, fillPlaceholders, placeholderKey } from "../../shared/proposal-drafts";

// The proposal draft generator, on a synthetic template.
const run = (text: string) => `<w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r>`;
const values = { eventTitle: "Fall gala", clientName: "Olivia & Co.", guestCount: "120", date: "November 14, 2026" };

describe("proposal template placeholders", () => {
  it("knows the template's wordings", () => {
    expect(placeholderKey("# of Guests")).toBe("guestCount");
    expect(placeholderKey("Client Name:")).toBe("clientName");
    expect(placeholderKey("EVENT DATE")).toBe("date");
    expect(placeholderKey("Menu option")).toBeUndefined();
    // The record's event type, budget and salesperson too.
    expect(placeholderKey("Event Type")).toBe("eventType");
    expect(placeholderKey("Budget:")).toBe("budget");
    expect(placeholderKey("Sales Rep")).toBe("salesperson");
  });

  it("fills known placeholders and reports the rest", () => {
    expect(fillPlaceholders("[Client Name] for [# of Guests] guests, [Menu option]", values))
      .toEqual({ text: "Olivia & Co. for 120 guests, [Menu option]", unfilled: ["Menu option"] });
    expect(fillPlaceholders("Call [Phone]", values).unfilled).toEqual(["Phone"]);
  });

  it("fills a placeholder split across runs and escapes the value", () => {
    const xml = `<w:body><w:p><w:pPr/>${run("Dear [Client")}${run(" Name],")}</w:p><w:p>${run("No placeholders")}</w:p></w:body>`;
    const result = fillWordXml(xml, values);
    expect(result.unfilled).toEqual([]);
    expect(result.xml).toContain('<w:t xml:space="preserve">Dear Olivia &amp; Co.,</w:t>');
    expect(result.xml).toContain("<w:t></w:t>");
    expect(result.xml).toContain(`${run("No placeholders")}`);
  });

  it("rewrites the document inside the .docx and keeps the other parts", () => {
    const template = zipSync({
      "[Content_Types].xml": strToU8("<Types/>"),
      "word/document.xml": strToU8(`<w:body><w:p>${run("[Event Title] on [Date] at [Location]")}</w:p></w:body>`),
      "word/media/logo.png": new Uint8Array([1, 2, 3]),
    });
    const { bytes, unfilled } = fillDocxTemplate(template, values);
    const entries = unzipSync(bytes);
    expect(strFromU8(entries["word/document.xml"])).toContain("Fall gala on November 14, 2026 at [Location]");
    expect([...entries["word/media/logo.png"]]).toEqual([1, 2, 3]);
    expect(unfilled).toEqual(["Location"]);
  });

  it("refuses a file that isn't a Word document", () => {
    expect(() => fillDocxTemplate(new Uint8Array([1, 2, 3]), values)).toThrow(/Word/);
  });

  it("is Unfinished while a detail or a placeholder is missing", () => {
    const complete = { clientName: "O", phone: "1", email: "e", location: "l", date: "d", duration: "4 hours", guestCount: "120" };
    expect(draftMissing(values)).toEqual(["phone", "email", "location", "duration"]);
    expect(draftUnfinished({ values: complete, unfilled: [] })).toBe(false);
    expect(draftUnfinished({ values: complete, unfilled: ["Menu option"] })).toBe(true);
    expect(draftUnfinished({ values: { ...complete, phone: " " }, unfilled: [] })).toBe(true);
  });
});

// The pricing table a saved version carries.
describe("proposal pricing table", () => {
  const pricing = {
    lines: [
      { id: "a", kind: "menu" as const, section: "Mains", name: "Short rib & jus", notes: "GF", quantity: 3, unitPriceCents: 2500 },
      { id: "b", kind: "service" as const, section: "", name: "Chef station", notes: "", quantity: 1, unitPriceCents: null },
    ],
    percentRows: [{ id: "t", label: "Sales tax", percent: 10 }],
    subtotalCents: 7500,
    totalCents: 8250,
  };
  const docxWith = (body: string) => zipSync({ "word/document.xml": strToU8(`<w:document><w:body>${body}<w:sectPr/></w:body></w:document>`) });
  const textOf = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["word/document.xml"]);

  it("lists each line with its total, the subtotal, percentage rows and the total", () => {
    const xml = pricingTableXml(pricing);
    expect(xml).toContain("Short rib &amp; jus");
    expect(xml).toContain("$25.00");
    expect(xml).toContain("$75.00");
    expect(xml).toContain("—");
    expect(xml).toContain("Sales tax (10%)");
    expect(xml).toContain("$7.50");
    expect(xml).toContain("$82.50");
  });

  it("replaces a [Pricing] paragraph, else follows the document before its section settings", () => {
    const placed = textOf(addPricingTable(docxWith(`<w:p><w:r><w:t>Intro</w:t></w:r></w:p><w:p><w:r><w:t>[Pricing]</w:t></w:r></w:p>`), pricing));
    expect(placed).not.toContain("[Pricing]");
    expect(placed.indexOf("<w:tbl>")).toBeGreaterThan(placed.indexOf("Intro"));
    const appended = textOf(addPricingTable(docxWith(`<w:p><w:r><w:t>Intro</w:t></w:r></w:p>`), pricing));
    expect(appended.indexOf("<w:tbl>")).toBeLessThan(appended.indexOf("<w:sectPr"));
    expect(appended).toContain(">Pricing<");
    expect(isPricingPlaceholder("Pricing table")).toBe(true);
    expect(isPricingPlaceholder("Client Name")).toBe(false);
  });
});
