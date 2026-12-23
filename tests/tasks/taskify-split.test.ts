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

  it("dates with a time after tasks belong to the task above; a task without one has none", () => {
    const { rows } = split("Call the florist\nDec 28, 2 PM\nOrder glassware\nJan 4, 9 AM\nConfirm the bar count");
    expect(rows).toEqual([
      { title: "Call the florist", notes: "", due: { date: "2026-12-28", time: "14:00" } },
      { title: "Order glassware", notes: "", due: { date: "2027-01-04", time: "09:00" } },
      { title: "Confirm the bar count", notes: "", due: null },
    ]);
  });

  it("each day belongs to the task below it", () => {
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

describe("headings", () => {
  const day = (date: string) => ({ date, time: null });
  const dues = (text: string, at = now) => taskifyText(text, { now: at }).rows.map((row) => [row.title, row.due]);

  it("a date dates every line under it, up to the blank line", () => {
    expect(dues("12/17\nCall the florist\nOrder glassware\nBook the band\nPack linens\n\nBuy ice\nLoad the truck")).toEqual([
      ["Call the florist", day("2026-12-17")], ["Order glassware", day("2026-12-17")],
      ["Book the band", day("2026-12-17")], ["Pack linens", day("2026-12-17")],
      ["Buy ice", null], ["Load the truck", null],
    ]);
  });

  it("This Week's To-Do and Next Week are that week's Friday, on any day of a Monday to Sunday week", () => {
    const list = "Call the florist\nOrder glassware\nBook the band\nPack linens";
    for (const [at, friday, next] of [
      ["2026-12-14T15:00:00Z", "2026-12-18", "2026-12-25"], // a Monday
      ["2026-12-18T15:00:00Z", "2026-12-18", "2026-12-25"], // a Friday
      ["2026-12-20T15:00:00Z", "2026-12-18", "2026-12-25"], // a Sunday, the week's last day
      ["2026-12-21T03:00:00Z", "2026-12-18", "2026-12-25"], // still Sunday in New York
    ]) {
      for (const heading of ["This Week's To-Do", "This Week’s To Do:", "this week"])
        expect(dues(`${heading}\n${list}`, new Date(at)).map(([, due]) => due)).toEqual(Array(4).fill(day(friday)));
      expect(dues(`Next Week\n${list}`, new Date(at)).map(([, due]) => due)).toEqual(Array(4).fill(day(next)));
    }
  });

  it("Today, Tomorrow, Next Week, a weekday and a date each date the lines under them, and none is a task", () => {
    expect(dues("Today\nCall the florist\nTOMORROW:\nOrder glassware\nBook the band\nFriday\nPack linens\nNext Week\nBuy ice\nWednesday\nLoad the truck\nDecember 28:\nLabel bins")).toEqual([
      ["Call the florist", day("2026-12-16")],
      ["Order glassware", day("2026-12-17")], ["Book the band", day("2026-12-17")],
      ["Pack linens", day("2026-12-18")],
      ["Buy ice", day("2026-12-25")],
      ["Load the truck", day("2026-12-16")],
      ["Label bins", day("2026-12-28")],
    ]);
  });

  it("can come after other lines", () => {
    expect(dues("Buy ice\nDec 17\nCall the florist\n\nLoad the truck")).toEqual([
      ["Buy ice", null], ["Call the florist", day("2026-12-17")], ["Load the truck", null],
    ]);
  });

  it("a line under it keeps its own date or time", () => {
    expect(dues("12/17\nCall the florist 12/19 at 3pm\nOrder glassware by Friday\nMeet the crew at 9 AM\nPack linens\n2 PM\nBuy ice")).toEqual([
      ["Call the florist 12/19 at 3pm", { date: "2026-12-19", time: "15:00" }],
      ["Order glassware by Friday", day("2026-12-18")],
      ["Meet the crew at 9 AM", { date: "2026-12-17", time: "09:00" }],
      ["Pack linens", { date: "2026-12-17", time: "14:00" }],
      ["Buy ice", day("2026-12-17")],
    ]);
  });

  it("dates that say something else in a line leave the heading's", () => {
    for (const line of ["Confirm the menu for Friday", "Email the Sunday brunch menu", "Set up at 10 tables of glassware", "Order trays for 10", "Hold rentals until Friday 3pm"])
      expect(dues(`12/17\n${line}`)).toEqual([[line, day("2026-12-17")]]);
    for (const [line, due] of [["Call the florist on 12/19 at 3pm about roses", { date: "2026-12-19", time: "15:00" }], ["12/19: call the florist", day("2026-12-19")], ["Meet at 3pm at the dock", { date: "2026-12-17", time: "15:00" }]] as const)
      expect(dues(`12/17\n${line}`)).toEqual([[line, due]]);
  });

  it("with nothing under it, a day belongs to the task above, or is ignored after another heading's tasks", () => {
    expect(dues("Call the florist\nOrder glassware\nThis week\n\nBuy ice")).toEqual([
      ["Call the florist", null], ["Order glassware", day("2026-12-18")], ["Buy ice", null],
    ]);
    expect(dues("12/17\nCall the florist\n12/18\n\nBuy ice\n12/19")).toEqual([
      ["Call the florist", day("2026-12-17")], ["Buy ice", day("2026-12-19")],
    ]);
  });

  it("Due Friday is a task's date, not a heading", () => {
    expect(dues("Call the florist\nDue Friday\nOrder glassware")).toEqual([["Call the florist", day("2026-12-18")], ["Order glassware", null]]);
  });

  it("a week named inside a task is not a heading", () => {
    expect(titles("Plan next week\nThis week the band confirms")).toEqual(["Plan next week", "This week the band confirms"]);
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
