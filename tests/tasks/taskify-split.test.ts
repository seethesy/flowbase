// @vitest-environment node
import { describe, expect, it } from "vitest";
import { dateLine, selectedLines, sentences, taskifyText, TASKIFY_MAX_ROWS } from "../../src/features/tasks/taskify-split";

// Taskify's splitting rules: lines, bullets and sentences become task rows,
// and date or time lines become the due date of the task beside them. The
// clock is fixed: Wednesday, December 16, 2026, 10 AM in New York.

const now = new Date("2026-12-16T15:00:00Z");
const split = (text: string, speech = false) => taskifyText(text, { now, speech });
const titles = (text: string, speech = false) => split(text, speech).rows.map((row) => row.title);

describe("selected text", () => {
  it("two lines make two rows", () => {
    expect(titles("Call the florist\nOrder glassware")).toEqual(["Call the florist", "Order glassware"]);
  });

  it("date lines after tasks belong to the task above; a task without one has none", () => {
    const { rows } = split("Call the florist\nDec 28, 2 PM\nOrder glassware\nJan 4\nConfirm the bar count");
    expect(rows).toEqual([
      { title: "Call the florist", notes: "", due: { date: "2026-12-28", time: "14:00" } },
      { title: "Order glassware", notes: "", due: { date: "2027-01-04", time: null } },
      { title: "Confirm the bar count", notes: "", due: null },
    ]);
  });

  it("when the first line is a date line, each date line belongs to the task below", () => {
    const { rows } = split("Dec 28\nCall the florist\nJan 4\nOrder glassware");
    expect(rows).toEqual([
      { title: "Call the florist", notes: "", due: { date: "2026-12-28", time: null } },
      { title: "Order glassware", notes: "", due: { date: "2027-01-04", time: null } },
    ]);
  });

  it("a date line with no task on its side is ignored", () => {
    expect(split("Call the florist\nOrder glassware\nDec 28").rows.map((row) => row.due))
      .toEqual([null, { date: "2026-12-28", time: null }]);
    expect(split("Dec 28\nCall the florist\nJan 4").rows).toEqual([
      { title: "Call the florist", notes: "", due: { date: "2026-12-28", time: null } },
    ]);
  });

  it("bullets, numbers and checkbox marks are taken off, blank lines dropped and spaces trimmed", () => {
    expect(titles("• Buy ice\n\n  - Pack linens  \n* Load the truck")).toEqual(["Buy ice", "Pack linens", "Load the truck"]);
    expect(titles("1. Buy ice\n2) Pack linens\n10. Load the truck")).toEqual(["Buy ice", "Pack linens", "Load the truck"]);
    expect(titles("[ ] Buy ice\n[x] Pack linens\n- [ ] Load the truck\n☐ Label bins")).toEqual(["Buy ice", "Pack linens", "Load the truck", "Label bins"]);
  });

  it("one paragraph of three sentences makes three rows", () => {
    expect(titles("Call the florist about the centerpieces. Order extra glassware! Is the bar count confirmed?"))
      .toEqual(["Call the florist about the centerpieces", "Order extra glassware!", "Is the bar count confirmed?"]);
  });

  it("doesn't split after a short abbreviation", () => {
    expect(sentences("Meet Dr. Lane at the side door. Bring the ramp.")).toEqual(["Meet Dr. Lane at the side door.", "Bring the ramp."]);
  });

  it("a long line keeps its first sentence as the title and the rest as notes", () => {
    const line = "Call the florist about the centerpieces. They need the final table count, the linen colours and the delivery window for the side entrance.";
    expect(line.length).toBeGreaterThan(120);
    expect(split(`${line}\nOrder glassware`).rows[0]).toEqual({
      title: "Call the florist about the centerpieces",
      notes: "They need the final table count, the linen colours and the delivery window for the side entrance.",
      due: null,
    });
    const one = `Ask ${"the venue about the loading dock and ".repeat(4)}the parking`;
    const long = split(`${one}\nOrder glassware`).rows[0];
    expect(long.title.length).toBeLessThanOrEqual(120);
    expect(`${long.title} ${long.notes}`).toBe(one);
  });

  it("makes at most the create limit of rows and counts the rest", () => {
    const text = Array.from({ length: TASKIFY_MAX_ROWS + 3 }, (_, index) => `Task ${index + 1}`).join("\n");
    const result = split(text);
    expect(result.rows).toHaveLength(TASKIFY_MAX_ROWS);
    expect(result.leftOut).toBe(3);
  });

  it("counts the lines that hold something", () => {
    expect(selectedLines("Buy ice\n\n - \nPack linens")).toEqual(["Buy ice", "Pack linens"]);
  });
});

describe("date lines", () => {
  const due = (line: string) => dateLine(line, now);
  it("reads dates, times and both", () => {
    expect(due("Dec 28")).toEqual({ date: "2026-12-28", time: null });
    expect(due("December 28th, 2027")).toEqual({ date: "2027-12-28", time: null });
    expect(due("12/28")).toEqual({ date: "2026-12-28", time: null });
    expect(due("1/4/27")).toEqual({ date: "2027-01-04", time: null });
    expect(due("2027-01-04")).toEqual({ date: "2027-01-04", time: null });
    expect(due("28 Dec")).toEqual({ date: "2026-12-28", time: null });
    expect(due("Jan 4, 9:00 AM")).toEqual({ date: "2027-01-04", time: "09:00" });
    expect(due("Due Jan 4 at 5pm")).toEqual({ date: "2027-01-04", time: "17:00" });
    expect(due("2 PM")).toEqual({ date: null, time: "14:00" });
    expect(due("at noon")).toEqual({ date: null, time: "12:00" });
  });

  it("a date with no year is the next such date", () => {
    expect(due("Dec 10")).toEqual({ date: "2027-12-10", time: null });
    expect(due("Dec 16")).toEqual({ date: "2026-12-16", time: null });
  });

  it("today, tomorrow and weekdays are New York days", () => {
    expect(due("today")).toEqual({ date: "2026-12-16", time: null });
    expect(due("tomorrow 2 PM")).toEqual({ date: "2026-12-17", time: "14:00" });
    expect(due("Friday")).toEqual({ date: "2026-12-18", time: null });
    expect(due("Monday")).toEqual({ date: "2026-12-21", time: null });
    expect(due("Wednesday")).toEqual({ date: "2026-12-16", time: null });
    expect(due("next Wednesday")).toEqual({ date: "2026-12-23", time: null });
    // 11:30 PM on the 16th in New York is already the 17th in UTC.
    expect(dateLine("tomorrow", new Date("2026-12-17T04:30:00Z"))).toEqual({ date: "2026-12-17", time: null });
  });

  it("is not a date line when anything else is on it", () => {
    for (const line of ["Call the florist on Friday", "Order 2 cases", "5", "Dec 32", "Friday the menu", "two"]) expect(due(line)).toBeNull();
  });

  it("a time line merges with a date line for the same task", () => {
    expect(split("Call the florist\nDec 28\n2 PM").rows[0].due).toEqual({ date: "2026-12-28", time: "14:00" });
    expect(split("Call the florist\n2 PM").rows[0].due).toEqual({ date: "2026-12-16", time: "14:00" });
  });
});

describe("what was said", () => {
  it("starts a new task at each sentence end and at next, also and then", () => {
    expect(titles("Call the florist. Next, order extra glassware. Also confirm the bar count.", true))
      .toEqual(["Call the florist", "Order extra glassware", "Confirm the bar count"]);
    expect(titles("Call the florist, then order extra glassware and also confirm the bar count", true))
      .toEqual(["Call the florist", "Order extra glassware", "Confirm the bar count"]);
  });

  it("a phrase that is only a date or time belongs to the task before it", () => {
    expect(split("Order rentals. Friday at two.", true).rows).toEqual([
      { title: "Order rentals", notes: "", due: { date: "2026-12-18", time: "14:00" } },
    ]);
    expect(split("Call the florist, Dec 28 at 2 PM. Order rentals.", true).rows).toEqual([
      { title: "Call the florist", notes: "", due: { date: "2026-12-28", time: "14:00" } },
      { title: "Order rentals", notes: "", due: null },
    ]);
    // Said first, with no task before it, a date is ignored.
    expect(split("Friday. Order rentals.", true).rows).toEqual([{ title: "Order rentals", notes: "", due: null }]);
  });

  it("leaves next, also and then alone inside a phrase", () => {
    expect(titles("Ask what comes next on the run sheet.", true)).toEqual(["Ask what comes next on the run sheet"]);
  });
});
