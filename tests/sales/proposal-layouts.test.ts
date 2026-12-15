// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseProposalDocx } from "../../src/features/sales/proposal-docx";
import { parseProposalPdf } from "../../src/features/sales/proposal-pdf";
import { extractProposalTemplate } from "../../src/features/sales/proposal-template-rules";
import { proposalDate, proposalTime } from "../../shared/beo-from-proposal";
import { blobOf, syntheticDocx, syntheticPdf, type DocumentPart } from "../fixtures/documents/synthetic-documents";
import { syntheticBulletedProposal, syntheticPreparedForProposal } from "../fixtures/documents/synthetic-proposals";

// The proposal rules read both real layouts, from Word or PDF.
const versionId = "00000000-0000-4000-8000-000000000509";
const readers = {
  docx: async (parts: DocumentPart[]) => parseProposalDocx(blobOf(syntheticDocx(parts))),
  pdf: async (parts: DocumentPart[]) => parseProposalPdf(blobOf(await syntheticPdf(parts)), pdfjs),
};
const bulleted = { docx: syntheticBulletedProposal(), pdf: syntheticBulletedProposal("•") };
const extract = async (format: "docx" | "pdf", parts: DocumentPart[], options = {}) => {
  const blocks = await readers[format](parts);
  return { blocks, mapping: extractProposalTemplate(blocks, versionId, { uploadedAt: "2026-11-20T12:00:00Z", ...options }) };
};

describe.each(["docx", "pdf"] as const)("the bulleted layout from %s", (format) => {
  it("fills client, phone, email, location, guests, date and times from the header", async () => {
    const { mapping } = await extract(format, bulleted[format]);
    const value = (key: string) => mapping.fields[key]?.value;
    expect(value("client")).toBe("Morgan Testwell");
    expect(value("phone")).toBe("(555) 010-0147");
    expect(value("email")).toBe("morgan@example.test");
    expect(value("address")).toBe("250 Sample Boulevard, Testburg");
    expect(value("guestCount")).toBe("45");
    expect(proposalDate(value("eventDate"))).toBe("2026-12-05");
    expect(proposalTime(value("startTime"))).toBe("19:00");
    expect(proposalTime(value("endTime"))).toBe("23:00");
    expect(value("eventType")).toBe("Holiday Party");
  });

  it("reads the SCHEDULE block as three timeline entries", async () => {
    const { mapping } = await extract(format, bulleted[format]);
    expect(mapping.timeline.map((entry) => entry.value)).toEqual(["6pm-7pm Setup and load in", "7pm-11pm Party and buffet service", "11pm-12am Breakdown"]);
  });

  it("reads the per-guest price and 8 menu lines under CATERING QUOTE, with sub-heading sections", async () => {
    const { mapping } = await extract(format, bulleted[format]);
    expect(mapping.fields.pricePerGuest.value).toBe("4500");
    const menu = mapping.lines.filter((line) => line.kind === "menu");
    expect(menu.map((line) => line.name)).toEqual(["Invented bruschetta", "Sample meatballs", "Mock spring rolls", "Pretend herb chicken",
      "Example pasta primavera", "Sample roasted vegetables", "Invented cookie platter", "Mock fruit tart"]);
    expect(menu[0].section).toBe("Appetizers");
    expect(menu.some((line) => /\$45/.test(line.name))).toBe(false);
  });

  it("reads drinks as drink lines with their section, never menu lines", async () => {
    const { mapping } = await extract(format, bulleted[format]);
    expect(mapping.lines.filter((line) => line.kind === "drink").map((line) => [line.section, line.name])).toEqual([
      ["Non-alcoholic", "Sparkling cider"], ["Non-alcoholic", "Infused water station"],
      ["Alcoholic", "House red and white wine"], ["Alcoholic", "Two signature cocktails"], ["Alcoholic", "Domestic beer"],
    ]);
    expect(mapping.lines.some((line) => line.kind === "menu" && /wine|beer|cider/i.test(line.name))).toBe(false);
  });

  it("takes only the 4 rental rows with a quantity out of 26 priced catalog rows", async () => {
    const { mapping } = await extract(format, bulleted[format]);
    expect(mapping.lines.filter((line) => line.kind === "rental").map((line) => [line.name, line.quantity])).toEqual([
      ["Chiavari chairs", 45], ["Round tables", 6], ["Linen napkins", 45], ["Chafing dishes", 4],
    ]);
    expect(mapping.staffing).toEqual([
      expect.objectContaining({ position: "Server", count: 3, notes: "Hours: 5 · Rate: $35/hr" }),
      expect.objectContaining({ position: "Bartender", count: 1, notes: "Hours: 5 · Rate: $40/hr" }),
    ]);
  });

  it("fills the total from the breakdown and lists fees, discount and taxes in charges", async () => {
    const { mapping } = await extract(format, bulleted[format]);
    expect(mapping.totalCents).toBe(877030);
    const charges = mapping.charges.map((entry) => entry.value).join("\n");
    for (const label of ["Service Fee (20%)", "Discount", "Sales Tax (6%)", "Meal Tax (4%)"]) expect(charges).toContain(label);
    expect(mapping.paymentSchedule.map((entry) => entry.value)).toEqual(["Deposit paid: $2,000.00"]);
  });

  it("points every value at a block of the file, so its source can be highlighted", async () => {
    const { blocks, mapping } = await extract(format, bulleted[format]);
    const ids = new Set(blocks.map((block) => block.id));
    const pointed = [...Object.values(mapping.fields), ...mapping.lines, ...mapping.staffing, ...mapping.timeline, ...mapping.charges].map((value) => value.sourceBlockId);
    expect(pointed.every((id) => id && ids.has(id))).toBe(true);
  });

  it("reads the Prepared For layout the same way", async () => {
    const { mapping } = await extract(format, syntheticPreparedForProposal);
    expect(mapping.fields).toMatchObject({
      client: { value: "Avery Sample & Jordan Example" }, phone: { value: "(555) 010-0100" }, email: { value: "couple@example.test" },
      eventDate: { value: "09/12/2026" }, address: { value: "400 Sample Avenue, Testville" }, guestCount: { value: "80" },
      startTime: { value: "5pm" }, endTime: { value: "11pm" },
    });
    expect(mapping.lines.map((line) => [line.kind, line.name, line.quantity])).toEqual([
      ["menu", "Herb Roasted Chicken Skewers", null], ["menu", "Garden Noodle Cups", null],
      ["rental", "Folding Chairs", 80], ["rental", "Round Tables", 10],
    ]);
  });
});

describe("header details", () => {
  const block = (text: string, index = 0) => ({ id: `block-${index}`, kind: "paragraph" as const, text });
  const fields = (texts: string[], options = {}) =>
    extractProposalTemplate(texts.map(block), versionId, { uploadedAt: "2026-11-20T12:00:00Z", ...options }).fields;

  it("accepts every guest count and location label", () => {
    expect(fields(["Guest Count: 120"]).guestCount.value).toBe("120");
    expect(fields(["Approximate number of guests: 60"]).guestCount.value).toBe("60");
    expect(fields(["Location: 9 Example Way"]).address.value).toBe("9 Example Way");
    expect(fields(["Event Location: 9 Example Way"]).address.value).toBe("9 Example Way");
  });

  it("puts a known venue in venue and the rest in address", () => {
    expect(fields(["Venue/Location: Sample Hall, 12 Example St"], { venues: ["Sample Hall"] })).toMatchObject({
      venue: { value: "Sample Hall" }, address: { value: "12 Example St" },
    });
  });

  it("reads short, dotted and yearless dates; a yearless one takes the next date after the upload", () => {
    expect(proposalDate(fields(["Date: Dec. 5th, 2026"]).eventDate.value)).toBe("2026-12-05");
    expect(proposalDate(fields(["Date: 12/5/2026"]).eventDate.value)).toBe("2026-12-05");
    expect(proposalDate(fields(["Date: Dec. 5th"]).eventDate.value)).toBe("2026-12-05");
    expect(proposalDate(fields(["Date: Mar 3"]).eventDate.value)).toBe("2027-03-03");
  });

  it("reads Event Hours and leaves an unknown event type empty", () => {
    const read = fields(["Sample Planning Session", "Event Hours: 5:30pm-9pm"]);
    expect([read.startTime.value, read.endTime.value]).toEqual(["5:30pm", "9pm"]);
    expect(read.eventType).toBeUndefined();
    expect(fields(["Sample Grand Opening"]).eventType.value).toBe("Grand Opening");
  });
});
