import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  fileBaseName,
  matchByName,
  matchByText,
  matchEvent,
  outcomesCsv,
  pairFiles,
  parseFileName,
  type MatchableEvent,
} from "../../shared/import-file-match";
import { eventFromSummary, extractBeo, pdfTextLines } from "../../shared/beo-import";
import { importedProposalStage } from "../../shared/proposals";
import { syntheticBeoPdf, syntheticBeoPdfLines } from "../fixtures/beo/synthetic-beo";

// Matching bulk proposal and BEO files to their events from the file
// name or text, pairing a .docx with its PDF, the summary CSV, the imported
// proposal's stage, and a text PDF BEO read into the sections.

const events: MatchableEvent[] = [
  { id: "luana", title: "Luana: Holiday Party", date: "2026-12-05" },
  { id: "luana-spring", title: "Luana: Spring Brunch", date: "2027-04-12" },
  { id: "acme-a", title: "Acme Gala", date: "2026-11-14" },
  { id: "acme-b", title: "Acme Gala", date: "2027-11-13" },
  { id: "harbor", title: "Sample Harbor Reunion", date: "2027-05-08" },
  { id: "garden", title: "Sample Garden Lunch", date: "2027-06-12" },
];

describe("reading the team's file names", () => {
  it("turns `Client_ Event M.D` into the title and day", () => {
    expect(parseFileName("Luana_ Holiday Party 12.5.docx")).toEqual({ base: "Luana_ Holiday Party 12.5", title: "Luana: Holiday Party", month: 12, day: 5, year: null });
    expect(parseFileName("Acme Gala 11-14-26.pdf")).toMatchObject({ title: "Acme Gala", month: 11, day: 14, year: 2026 });
    expect(parseFileName("Acme Gala 11/13/2027.docx")).toMatchObject({ title: "Acme Gala", month: 11, day: 13, year: 2027 });
    expect(parseFileName("Garden_lunch.docx")).toMatchObject({ title: "Garden lunch", month: null, day: null });
    // Not a date: 13 is no month.
    expect(parseFileName("Room 13.40.docx")).toMatchObject({ title: "Room 13.40", month: null });
    expect(fileBaseName("Luana_ Holiday Party 12.5.docx")).toBe("Luana_ Holiday Party 12.5");
  });
});

describe("matching a file to its event", () => {
  it("matches the title on the named day", () => {
    expect(matchByName(events, parseFileName("Luana_ Holiday Party 12.5.docx"))).toBe("luana");
    // Two events share the title: the day picks one.
    expect(matchByName(events, parseFileName("Acme Gala 11.13.docx"))).toBe("acme-b");
  });

  it("with no day, matches only a title no other event has", () => {
    expect(matchByName(events, parseFileName("Sample Harbor Reunion.docx"))).toBe("harbor");
    expect(matchByName(events, parseFileName("Acme Gala.docx"))).toBeNull();
  });

  it("takes the closest title on the day, and nothing when it's a tie", () => {
    expect(matchByName(events, parseFileName("Luana_ Holiday 12.5.docx"))).toBe("luana");
    expect(matchByName(events, parseFileName("Someone else 12.5.docx"))).toBeNull();
    expect(matchByName(events, parseFileName("Luana_ Holiday Party 12.6.docx"))).toBeNull();
  });

  it("falls back to the text: the event named in it, on the day it mentions", () => {
    expect(matchByText(events, "Proposal for Sample Garden Lunch, prepared for you")).toBe("garden");
    expect(matchByText(events, "Acme Gala on November 14th, 2026")).toBe("acme-a");
    expect(matchByText(events, "Acme Gala 11/13/27")).toBe("acme-b");
    expect(matchByText(events, "Acme Gala, date to follow")).toBeNull();
    expect(matchEvent(events, parseFileName("proposal-final.docx"), "Our proposal: Sample Garden Lunch")).toEqual({ eventId: "garden", how: "text" });
    expect(matchEvent(events, parseFileName("Luana_ Holiday Party 12.5.docx"), "Acme Gala")).toEqual({ eventId: "luana", how: "name" });
    expect(matchEvent(events, parseFileName("notes.docx"), "")).toEqual({ eventId: null, how: null });
  });
});

describe("pairing and the summary", () => {
  it("pairs a .docx with the PDF of the same name", () => {
    const pairs = pairFiles([{ name: "A 1.2.docx" }, { name: "B.pdf" }, { name: "a 1.2.PDF" }, { name: "C.docx" }]);
    expect(pairs.map((pair) => [pair.base, pair.files.map((file) => file.name)])).toEqual([
      ["A 1.2", ["A 1.2.docx", "a 1.2.PDF"]],
      ["B", ["B.pdf"]],
      ["C", ["C.docx"]],
    ]);
  });

  it("lists every file's outcome as CSV, quoting commas and defusing formulas", () => {
    expect(outcomesCsv([
      { file: "A.docx", event: "Acme Gala · Nov 14", outcome: "created", detail: "" },
      { file: "=B.pdf", event: "", outcome: "failed", detail: "Needs the .docx, not only the PDF" },
      { file: "C.docx", event: "X, Y", outcome: "skipped", detail: 'Said "no"' },
    ])).toBe([
      "File,Event,Outcome,Detail",
      "A.docx,Acme Gala · Nov 14,Created,",
      `"'=B.pdf",,Failed,"Needs the .docx, not only the PDF"`,
      `C.docx,"X, Y",Skipped,"Said ""no"""`,
    ].join("\r\n"));
  });

  it("gives an imported proposal its event's status as its stage", () => {
    expect(importedProposalStage("p_sent")).toBe("p_sent");
    expect(importedProposalStage("inquiry")).toBe("inquiry");
    expect(importedProposalStage("finished")).toBe("closed");
    expect(importedProposalStage(null)).toBe("p_creation");
  });
});

describe("a text PDF BEO", () => {
  it("is read line by line into the BEO sections and matched by its own title and date", async () => {
    const pdf = await getDocument({ data: await syntheticBeoPdf() }).promise;
    const page = await pdf.getPage(1);
    const lines = pdfTextLines((await page.getTextContent()).items);
    await pdf.destroy();
    expect(lines).toEqual(syntheticBeoPdfLines());
    const draft = extractBeo(lines.map((text, index) => ({ id: `block-${index}`, kind: "paragraph" as const, text })));
    expect(draft.summary).toMatchObject({ title: "Sample Garden Lunch", client: "Sampleton Group", guests: "40" });
    expect(draft.menu).toEqual(["Invented salad - bowls"]);
    expect(draft.drinks).toEqual(["Sample lemonade - dispensers"]);
    expect(draft.staff).toEqual(["Captain- Lee Example (captain)"]);
    expect(draft.schedule.map(({ time, cue }) => [time, cue])).toEqual([["11:00", "Guests Arrive"], ["12:00", "Lunch Served"]]);
    expect(draft.setup).toEqual(["Linen runners - 5 tables"]);
    const summary = eventFromSummary(draft);
    const [year, month, day] = summary.date.split("-").map(Number);
    expect(matchByName(events, { base: "", title: summary.title, month, day, year })).toBe("garden");
  });
});
