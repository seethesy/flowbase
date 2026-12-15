import type { ImportField } from "./imports";
import { parseImportDate } from "./import-events";
import { isLocalDate } from "./schema-primitives";

// Row parsing for the Event owners importer. Pure, so the browser,
// the Worker and the tests share it. The file is an events export (Status,
// Date & Time, Event, an unlabelled column D with the owner's first name(s),
// Guests, ...); only Date & Time, Event and column D are read. Flowbase is
// public (ADR-27): nothing here or in the tests holds a row of the real file.

export const eventOwnerImportFields: ImportField[] = [
  { key: "event", label: "Event", required: true, aliases: ["Event Name", "Title"] },
  { key: "date_time", label: "Date & Time", required: true, aliases: ["Date", "Event Date"] },
  // Column D has no heading in the export; a blank heading there maps to it.
  // Never the export's Salesperson column.
  { key: "owner", label: "Owner", required: true, aliases: ["Owner first name"], blankColumn: 3 },
];

export type EventOwnerImportRow = {
  title: string;
  date: string;
  // The first names in the owner cell, as written: one, or two for a Decision.
  names: string[];
  // The user chosen in the review for a cell with several names.
  chosenId: string | null;
};

const clean = (value: string | undefined) => (value ?? "").trim();
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (value: number) => String(value).padStart(2, "0");

// "Dec 5, 2026, 7:00 PM" or "December 5, 2026" (the export's form), else the
// Events importer's forms (2026-12-05, 12/5/2026, a spreadsheet serial with or
// without a time fraction). Only the date is used.
export function parseExportDate(text: string): string | null {
  const named = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/i.exec(text);
  if (named) {
    const month = months.indexOf(named[1].slice(0, 3).toLowerCase());
    if (month === -1) return null;
    const date = `${named[3]}-${pad(month + 1)}-${pad(Number(named[2]))}`;
    return isLocalDate(date) ? date : null;
  }
  const dateOnly = /^(\S+?)(?:,?\s+\d{1,2}(?::\d{2})?\s*[ap]\.?m?\.?)?$/i.exec(text)?.[1] ?? text;
  return parseImportDate(dateOnly);
}

// "Ana", "Ana, Ben", "Ana & Ben", "Ana and Ben" or "Ana/Ben".
export const ownerNames = (cell: string) =>
  cell.split(/\s*(?:,|&|\/|\band\b|\+)\s*/i).map((name) => name.trim()).filter(Boolean);

// The same event is the same name on the same day (unique in the file).
export const eventOwnerExternalKey = (row: Pick<EventOwnerImportRow, "title" | "date">) =>
  `event-owner:${row.date}|${row.title}`.slice(0, 200);
// One Decision per row with several names.
export const ownerChoiceKey = (row: Pick<EventOwnerImportRow, "title" | "date">) =>
  `owner:${row.date}|${row.title}`.slice(0, 300);

export function parseEventOwnerRow(
  values: Record<string, string>,
): { row: EventOwnerImportRow } | { errors: string[] } {
  const errors: string[] = [];
  const title = clean(values.event);
  if (!title) errors.push("Event is required.");
  const dateText = clean(values.date_time);
  const date = dateText ? parseExportDate(dateText) : null;
  if (!dateText) errors.push("Date & Time is required.");
  else if (!date) errors.push(`Date & Time "${dateText}" isn't a date.`);
  const names = ownerNames(clean(values.owner));
  if (!names.length) errors.push("Owner is required.");
  if (errors.length || !date) return { errors };
  const row = { title, date, names };
  return { row: { ...row, chosenId: clean(values[`choice:${ownerChoiceKey(row)}`]) || null } };
}
