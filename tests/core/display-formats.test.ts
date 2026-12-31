// @vitest-environment node
import { expect, it } from "vitest";
import {
  businessToday, formatBusinessDate, formatBusinessDateTime, formatBusinessInstant, formatBusinessMonth,
  formatBusinessTime, formatBusinessWeekdayDate, formatLongDate, parseTimeText, timeSuggestions, wholeTimes,
} from "../../shared/time";
import { csvDate } from "../../src/services/csv";
import { formatPhone } from "../../shared/phone";
import { fieldRegistry } from "../../shared/fields";
import { businessDefaultsSchema, defaultBusinessDefaults } from "../../shared/settings";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

it("shows wall times in the 12-hour clock", () => {
  expect(formatBusinessTime("14:30")).toBe("2:30 PM");
  expect(formatBusinessTime("00:00")).toBe("12:00 AM");
  expect(formatBusinessTime("12:00")).toBe("12:00 PM");
  expect(formatBusinessTime(null)).toBe("");
});

it("keeps a clock time whole and lets a range break only after its dash", () => {
  expect(wholeTimes("6:00 PM – 10:00 PM")).toBe("6:00\u00a0PM\u00a0– 10:00\u00a0PM");
  expect(wholeTimes("6 pm - 10 p.m.")).toBe("6\u00a0pm\u00a0- 10\u00a0p.m.");
  // Words, and a dash inside one, are left as they are.
  expect(wholeTimes("Call at 5 am, set-up first")).toBe("Call at 5\u00a0am, set-up first");
  expect(wholeTimes("12 amber lamps")).toBe("12 amber lamps");
});

it("uses New York wall time on both sides of daylight saving time", () => {
  expect(formatBusinessInstant("2026-03-08T06:59:00Z")).toBe("1:59 AM");
  expect(formatBusinessInstant("2026-03-08T07:00:00Z")).toBe("3:00 AM");
});

it("formats plain North American phones and preserves others", () => {
  expect(formatPhone("5403761139")).toBe("(540) 376-1139");
  expect(formatPhone("+1 540-376-1139")).toBe("(540) 376-1139");
  expect(formatPhone("540.376.1139")).toBe("(540) 376-1139");
  expect(formatPhone("+44 20 7946 0958")).toBe("+44 20 7946 0958");
  expect(formatPhone("540-376-1139 x12")).toBe("540-376-1139 x12");
});

it("marks all registry phone fields as phone", () => {
  for (const source of Object.values(fieldRegistry))
    for (const field of source.fields.filter((field) => /phone|mobile/i.test(field.key))) expect(field.type).toBe("phone");
});

// One date format, "Dec 11, 2026", everywhere.
it("shows dates as Dec 11, 2026", () => {
  expect(formatBusinessDate("2026-12-11")).toBe("Dec 11, 2026");
  expect(formatBusinessDate("2027-01-03")).toBe("Jan 3, 2027");
  expect(formatBusinessDate("2026-12-31")).toBe("Dec 31, 2026");
  expect(formatBusinessDate(null)).toBe("");
  expect(formatBusinessDate("")).toBe("");
  // Not a stored date: shown as given, so formatting twice changes nothing.
  expect(formatBusinessDate("Dec 11, 2026")).toBe("Dec 11, 2026");
  expect(formatBusinessDate("TBD")).toBe("TBD");
  expect(formatBusinessDate("2026-02-30")).toBe("2026-02-30");
});

it("never moves a date-only value to another day", () => {
  // Calendar dates, whatever the device's time zone, on DST and year-end days.
  expect(formatBusinessDate("2026-03-08")).toBe("Mar 8, 2026");
  expect(formatBusinessDate("2026-11-01")).toBe("Nov 1, 2026");
  expect(formatBusinessDate("2026-12-31")).toBe("Dec 31, 2026");
  expect(formatBusinessDate("2027-01-01")).toBe("Jan 1, 2027");
});

it("shows an instant's New York date near midnight, DST and the new year", () => {
  // 11:30 PM in New York is already the next day in UTC.
  expect(formatBusinessDate("2026-12-12T04:30:00Z")).toBe("Dec 11, 2026");
  expect(formatBusinessDate("2026-12-12T05:00:00Z")).toBe("Dec 12, 2026");
  expect(formatBusinessDate("2027-01-01T04:59:00Z")).toBe("Dec 31, 2026");
  // Clocks spring forward (Mar 8) and fall back (Nov 1).
  expect(formatBusinessDate("2026-03-09T03:59:00Z")).toBe("Mar 8, 2026");
  expect(formatBusinessDate("2026-11-02T04:59:00Z")).toBe("Nov 1, 2026");
  expect(formatBusinessDate(new Date("2026-12-11T17:00:00Z"))).toBe("Dec 11, 2026");
});

it("joins a date and a time as Dec 11, 2026, 7:00 PM", () => {
  expect(formatBusinessDateTime("2026-12-12T00:00:00Z")).toBe("Dec 11, 2026, 7:00 PM");
  expect(formatBusinessWeekdayDate("2026-12-11")).toBe("Fri, Dec 11, 2026");
  expect(formatBusinessMonth("2026-12")).toBe("December 2026");
  expect(formatLongDate("2026-11-14")).toBe("November 14, 2026");
  expect(businessToday(new Date("2026-12-12T04:30:00Z"))).toBe("2026-12-11");
});

it("exports dates in CSV as the screens show them", () => {
  expect(csvDate("2026-12-11")).toBe("Dec 11, 2026");
  expect(csvDate("2026-12-11T19:00")).toBe("Dec 11, 2026, 7:00 PM");
  expect(csvDate("2026-12-12T00:00:00.000Z")).toBe("Dec 11, 2026, 7:00 PM");
  expect(csvDate("Gala")).toBe("Gala");
  expect(csvDate(42)).toBe(42);
});

// A typed time box saves a real time.
it("reads typed times", () => {
  expect(parseTimeText("7pm")).toBe("19:00");
  expect(parseTimeText("7 PM")).toBe("19:00");
  expect(parseTimeText("7 p.m.")).toBe("19:00");
  expect(parseTimeText("7:30 PM")).toBe("19:30");
  expect(parseTimeText("730pm")).toBe("19:30");
  expect(parseTimeText("19:30")).toBe("19:30");
  // A bare 1–11 is PM; a leading zero or 12–23 is the 24-hour clock.
  expect(parseTimeText("7")).toBe("19:00");
  expect(parseTimeText("7:30")).toBe("19:30");
  expect(parseTimeText("11")).toBe("23:00");
  expect(parseTimeText("07:30")).toBe("07:30");
  expect(parseTimeText("12")).toBe("12:00");
  expect(parseTimeText("19")).toBe("19:00");
  expect(parseTimeText("7am")).toBe("07:00");
  expect(parseTimeText("9:05a")).toBe("09:05");
  // Noon and midnight, by name and on the 12-hour clock.
  expect(parseTimeText("noon")).toBe("12:00");
  expect(parseTimeText("12pm")).toBe("12:00");
  expect(parseTimeText("midnight")).toBe("00:00");
  expect(parseTimeText("12am")).toBe("00:00");
  expect(parseTimeText("0:00")).toBe("00:00");
  expect(formatBusinessTime(parseTimeText("7pm"))).toBe("7:00 PM");
});

// Time boxes suggest times at the business's interval, 15 by default.
it("suggests times every interval minutes, 15 by default", () => {
  expect(defaultBusinessDefaults.timeIntervalMinutes).toBe(15);
  const quarter = timeSuggestions(defaultBusinessDefaults.timeIntervalMinutes);
  expect(quarter).toHaveLength(96);
  expect(quarter.slice(76, 79)).toEqual(["19:00", "19:15", "19:30"]);
  expect(timeSuggestions(30)).toHaveLength(48);
  expect(timeSuggestions(60).at(-1)).toBe("23:00");
  expect(businessDefaultsSchema.safeParse({ timeIntervalMinutes: 30 }).success).toBe(true);
  expect(businessDefaultsSchema.safeParse({ timeIntervalMinutes: 20 }).success).toBe(false);
});

it("refuses times it can't read", () => {
  for (const text of ["", "soon", "25:00", "7:60", "13pm", "0am", "7:3", "7-11 PM", "19:30:00"])
    expect(parseTimeText(text), text).toBeNull();
});

// Ad-hoc date or clock display formatting: shared/time.ts
// holds the only formatters.
const adHocDateFormatting =
  /\.toLocaleTimeString\s*\(|\.toLocaleDateString\s*\(|\bhourCycle\s*:|\bIntl\.DateTimeFormat\b|\bdateStyle\s*:|new Date\([^)]*\)\.toLocaleString\s*\(/;

it("flags a direct toLocaleDateString call", () => {
  expect("<td>{new Date(row.at).toLocaleDateString()}</td>").toMatch(adHocDateFormatting);
  expect('new Intl.DateTimeFormat("en-US", { month: "short" })').toMatch(adHocDateFormatting);
  expect("{new Date(at).toLocaleString()}").toMatch(adHocDateFormatting);
  expect("formatBusinessDate(row.at)").not.toMatch(adHocDateFormatting);
  expect('(cents / 100).toLocaleString("en-US")').not.toMatch(adHocDateFormatting);
});

it("keeps direct display date and clock formatting out of screens", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.(ts|tsx)$/.test(entry.name) ? [join(dir, entry.name)] : []);
  for (const file of [...files("src"), ...files("shared"), ...files("worker")].filter((name) => !name.replaceAll("\\", "/").endsWith("shared/time.ts"))) {
    const source = readFileSync(file, "utf8");
    expect(source, file).not.toMatch(adHocDateFormatting);
  }
});
