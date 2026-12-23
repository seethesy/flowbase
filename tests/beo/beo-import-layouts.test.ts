// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseProposalDocx } from "../../src/features/sales/proposal-docx";
import { parseProposalPdf } from "../../src/features/sales/proposal-pdf";
import { eventFromSummary, extractBeo, importedNotes, type BeoImportBlock } from "../../shared/beo-import";
import { blobOf, syntheticDocx, syntheticPdf, type DocumentPart } from "../fixtures/documents/synthetic-documents";
import { syntheticSummaryTableBeo, syntheticTwoColumnBeo } from "../fixtures/documents/synthetic-beos";

// The BEO rules read the real BEO layouts, from Word or PDF.
const readers = {
  docx: async (parts: DocumentPart[]) => parseProposalDocx(blobOf(syntheticDocx(parts))),
  pdf: async (parts: DocumentPart[]) => parseProposalPdf(blobOf(await syntheticPdf(parts)), pdfjs),
};
const filled = (blocks: BeoImportBlock[]) => blocks.filter((block) => block.text.trim()).length;

describe.each(["docx", "pdf"] as const)("BEO layouts from %s", (format) => {
  const table = async () => extractBeo(await readers[format](syntheticSummaryTableBeo));

  it("reads the summary from a label | value table", async () => {
    const draft = await table();
    expect(draft.summary).toMatchObject({ title: "Sample Cedar Anniversary", date: "10/17/2027", address: "88 Example Pier, Sampleport", guests: "65", eventType: "Buffet" });
    expect(eventFromSummary(draft)).toMatchObject({ title: "Sample Cedar Anniversary", date: "2027-10-17", guestCount: 65 });
    expect(draft.durations).toEqual(["Arrival 3pm at the loading dock"]);
  });

  it("keeps POC and contact lines as contacts, not the client", async () => {
    const draft = await table();
    expect(draft.contacts).toEqual([
      { role: "MAIN POC", name: "Jordan Sample", phone: "555-010-0199", email: "" },
      { role: "CONTACT", name: "Riley Example", phone: "", email: "riley@example.test" },
    ]);
    expect(draft.summary.client).toBeUndefined();
    // Everyone reads the notes, so they have no phone or email.
    expect(importedNotes(draft)).toContain("Contacts\nMAIN POC: Jordan Sample\nCONTACT: Riley Example\n");
    expect(importedNotes(draft)).not.toMatch(/555-010-0199|riley@example\.test/);
  });

  it("puts FOOD SETUP in setup, the buffet in the menu and BAR in drinks", async () => {
    const draft = await table();
    expect(draft.setup).toEqual(["Two buffet lines, chafers on risers", "Dessert table by the window"]);
    expect(draft.menu).toEqual(["Invented herb chicken", "Mock roasted vegetables", "Sample garden salad"]);
    expect(draft.drinks).toEqual(["Sample lemonade dispensers", "Invented spritz station"]);
    expect(draft.staff).toEqual(["2 Servers 5pm-11pm", "1 Captain 4pm-11pm"]);
  });

  it("reads 5 timed lines as the schedule and keeps the untimed one as a note", async () => {
    const draft = await table();
    expect(draft.schedule.map((row) => [row.time, row.cue])).toEqual([
      ["15:00", "Arrive and load in"], ["16:30", "Buffet set"], ["17:00", "Guests arrive"], ["18:00", "Dinner service"], ["21:00", "Breakdown"],
    ]);
    expect(draft.scheduleNotes).toEqual(["Keep the side door clear for the band"]);
    expect(draft.unrecognized).toEqual([]);
  });

  it("gives a prep list", async () => {
    const draft = await table();
    expect(draft.prep).toEqual(["Marinate chicken the day before", "Cut vegetables morning of", "Batch lemonade"]);
    expect(importedNotes(draft)).toContain("Prep\nMarinate chicken the day before");
  });

  it("reads 'Menu for 65 guests' as the menu and the guest count, and a two-column page without mixing", async () => {
    const draft = extractBeo(await readers[format](syntheticTwoColumnBeo));
    expect(draft.summary).toMatchObject({ title: "Sample Garden Lunch", client: "Sampleton Group", guests: "65" });
    expect(draft.menu).toEqual(["Invented salad", "Mock flatbread", "Sample soup", "Pretend sliders", "Example fruit cups", "Sample tart"]);
    expect(draft.schedule.map((row) => row.cue)).toEqual(["Arrive", "Guests arrive", "Lunch served", "Breakdown"]);
  });

  it.each([["summary table", syntheticSummaryTableBeo], ["two-column", syntheticTwoColumnBeo]] as const)(
    "leaves under 10%% of the %s lines unrecognized", async (_name, parts) => {
      const blocks = await readers[format](parts);
      expect(extractBeo(blocks).unrecognized.length).toBeLessThan(filled(blocks) * 0.1);
    });
});
