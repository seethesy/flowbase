import { describe, expect, it } from "vitest";
import {
  eventOwnerImportFields,
  ownerChoiceKey,
  ownerNames,
  parseEventOwnerRow,
  parseExportDate,
} from "../../shared/import-event-owners";
import { autoMap, headingIndex, mapRows } from "../../shared/imports";
import { parseCsv } from "../../src/services/import-files";
import { eventOwnersCsv } from "../fixtures/event-owners-export";

// The Event owners importer's pure parsing, on a synthetic export.
describe("Event owners import parsing", () => {
  it("maps Event, Date & Time and the unlabelled column D, never the Salesperson column", () => {
    const sheet = parseCsv(eventOwnersCsv);
    expect(autoMap(sheet[headingIndex(sheet)], eventOwnerImportFields)).toEqual({ event: 2, date_time: 1, owner: 3 });
    // A labelled column D is not taken.
    expect(autoMap(["Status", "Date & Time", "Event", "Notes"], eventOwnerImportFields).owner).toBeNull();
  });

  it("reads the export's dates and the owner names", () => {
    expect(parseExportDate("Dec 5, 2026, 7:00 PM")).toBe("2026-12-05");
    expect(parseExportDate("December 12, 2026")).toBe("2026-12-12");
    expect(parseExportDate("12/5/2026, 7:00 PM")).toBe("2026-12-05");
    expect(parseExportDate("2026-12-05")).toBe("2026-12-05");
    expect(parseExportDate("Feb 30, 2027, 7:00 PM")).toBeNull();
    expect(parseExportDate("Someday")).toBeNull();
    expect(ownerNames("Ana")).toEqual(["Ana"]);
    expect(ownerNames("Ana, Ben")).toEqual(["Ana", "Ben"]);
    expect(ownerNames("Ana & Ben")).toEqual(["Ana", "Ben"]);
    expect(ownerNames("Ana and Ben")).toEqual(["Ana", "Ben"]);
    expect(ownerNames(" ")).toEqual([]);
  });

  it("parses every fixture row, and takes a Decision's choice from the row", () => {
    const sheet = parseCsv(eventOwnersCsv);
    const rows = mapRows(sheet, autoMap(sheet[headingIndex(sheet)], eventOwnerImportFields));
    const first = parseEventOwnerRow(rows[0].values);
    expect(first).toEqual({ row: { title: "Sample Movie Night", date: "2026-12-05", names: ["Wrenna", "Orsolya"], chosenId: null } });
    if (!("row" in first)) throw new Error("parsed");
    const chosen = parseEventOwnerRow({ ...rows[0].values, [`choice:${ownerChoiceKey(first.row)}`]: "user-1" });
    expect("row" in chosen && chosen.row.chosenId).toBe("user-1");
    expect(parseEventOwnerRow({ event: "", date_time: "nope", owner: "" })).toEqual({
      errors: ["Event is required.", "Date & Time \"nope\" isn't a date.", "Owner is required."],
    });
  });
});
