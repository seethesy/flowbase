// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { TaskSuggestions } from "../../shared/tasks";
import {
  blankRow,
  untickOpen,
  errorsByKey,
  hasWork,
  isEntryRow,
  ownsDue,
  pasteTasks,
  removeRow,
  rowAssignees,
  rowDue,
  rowFlags,
  suggestionRows,
  toManyRows,
  typeTitle,
  type ReviewRow,
  type SharedValues,
} from "../../src/features/tasks/review-rows";

// The task review list's rules: rows follow the For All Rows strip until
// given their own value, typing and pasting rows, and duplicate flags.

const eventId = "11111111-1111-4111-8111-111111111111";
const itemA = "22222222-2222-4222-8222-222222222222";
const itemB = "33333333-3333-4333-8333-333333333333";
const sam = "44444444-4444-4444-8444-444444444444";
const rae = "55555555-5555-4555-8555-555555555555";

const suggestions: TaskSuggestions = {
  eventId,
  groups: [{ templateId: "66666666-6666-4666-8666-666666666666", templateName: "Wedding prep", suggestions: [
    { templateItemId: itemA, title: "Order flowers", notes: "", type: "production", position: null, dueAt: "2027-06-10T14:00:00.000Z", assignees: [{ id: sam, name: "Sam" }] },
    { templateItemId: itemB, title: "Confirm cake", notes: "SOP: https://example.com", type: "production", position: null, dueAt: null, assignees: [] },
  ] }],
  alreadyOn: [],
  count: 2,
  templates: 1,
};
const generateShared: SharedValues = { record: { kind: "event", id: eventId, title: "Wedding" }, due: "template", assigneeIds: "template", managerIds: null };

describe("rows and the shared values", () => {
  it("starts every suggestion unticked with the template's due and assignee", () => {
    const rows = suggestionRows(suggestions);
    expect(rows.map((row) => row.ticked)).toEqual([false, false]);
    expect(rowDue(rows[0], generateShared)).toEqual({ date: "2027-06-10", time: "10:00" });
    expect(rowAssignees(rows[0], generateShared)).toEqual([sam]);
    expect(rowDue(rows[1], generateShared)).toBeNull();
  });

  it("keeps a row's own due date when the shared due changes, and moves the others", () => {
    const [own, follows] = suggestionRows(suggestions);
    const edited = { ...own, due: { date: "2027-06-01", time: null } };
    const shared = { ...generateShared, due: { date: "2027-06-05", time: null } };
    expect(rowDue(edited, shared)).toEqual({ date: "2027-06-01", time: null });
    expect(rowDue(follows, shared)).toEqual({ date: "2027-06-05", time: null });
    // Back to "from template": the edited row still keeps its own.
    expect(rowDue(edited, generateShared)).toEqual({ date: "2027-06-01", time: null });
  });

  it("keeps a row's own assignee when the shared assignee changes", () => {
    const [own, follows] = suggestionRows(suggestions);
    const edited = { ...own, assigneeIds: [rae] };
    const shared = { ...generateShared, assigneeIds: [sam] };
    expect(rowAssignees(edited, shared)).toEqual([rae]);
    expect(rowAssignees(follows, shared)).toEqual([sam]);
  });

  it("sends only the ticked, titled rows, with the record and each row's values", () => {
    const rows = suggestionRows(suggestions).map((row, index) => ({ ...row, ticked: index === 1 }));
    const shared = { ...generateShared, due: { date: "2027-06-05", time: null } };
    expect(toManyRows(rows, shared)).toEqual([{
      title: "Confirm cake", notes: "SOP: https://example.com", dueAt: "2027-06-06T03:59:59.999Z", dueHasTime: false,
      assigneeIds: [], eventId, leadId: null, templateItemId: itemB,
    }]);
    const lead = toManyRows([{ ...blankRow(), title: "Call back", ticked: true }],
      { record: { kind: "lead", id: eventId, title: "Lead" }, due: null, assigneeIds: [sam], managerIds: [rae] });
    expect(lead).toEqual([{ title: "Call back", notes: "", dueAt: null, dueHasTime: true, assigneeIds: [sam], managerIds: [rae],
      eventId: null, leadId: eventId, templateItemId: null }]);
  });

  it("marks the row the server refused, counting only the rows sent", () => {
    const rows = suggestionRows(suggestions).map((row) => ({ ...row, ticked: true }));
    const unticked = { ...blankRow(), title: "Not sent" };
    const errors = errorsByKey([unticked, ...rows], [{ row: 1, field: "title", message: "Enter a title." }]);
    expect([...errors]).toEqual([[rows[1].key, "Enter a title."]]);
  });
});

describe("typing rows", () => {
  const typed = (titles: string[], open: string[] = []) => {
    let rows: ReviewRow[] = [blankRow()];
    for (const title of titles) rows = typeTitle(rows, rows.at(-1)!.key, title, open);
    return rows;
  };

  it("ticks a row once it has a title, keeps one blank row last, and lets a row be unticked", () => {
    const rows = typed(["Buy ice", "Call florist"]);
    expect(rows.map((row) => [row.title, row.ticked])).toEqual([["Buy ice", true], ["Call florist", true], ["", false]]);
    const unticked = rows.map((row, index) => (index === 0 ? { ...row, ticked: false } : row));
    expect(typeTitle(unticked, unticked[0].key, "Buy more ice", [])[0].ticked).toBe(false);
  });

  const now = new Date("2026-12-16T15:00:00Z");
  it("makes one ticked row per pasted line, split as Taskify splits text", () => {
    const start = [blankRow()];
    const pasted = pasteTasks(start, start[0].key, "- Book florist\n- Confirm cake\n\n1. Print menus\n• Seat plan\n", ["seat plan"], now);
    expect(pasted.leftOut).toBe(0);
    expect(pasted.rows.map((row) => [row.title, row.ticked])).toEqual([
      ["Book florist", true], ["Confirm cake", true], ["Print menus", true], ["Seat plan", false], ["", false],
    ]);
    expect(pasted.rows[0].key).toBe(start[0].key);
    // Rows follow the strip's Due unless a heading or date line gave them one.
    expect(pasted.rows.some(ownsDue)).toBe(false);
    const dated = pasteTasks(start, start[0].key, "12/18\nBook florist\n\nConfirm cake", [], now).rows;
    expect(dated.map((row) => [row.title, row.due])).toEqual([["Book florist", { date: "2026-12-18", time: null }], ["Confirm cake", undefined], ["", undefined]]);
  });

  it("a list pasted into a named row goes under it and leaves the name", () => {
    const rows = typed(["Buy ice", "Pack linens"]);
    expect(pasteTasks(rows, rows[0].key, "Book florist\nSeat plan", [], now).rows.map((row) => row.title))
      .toEqual(["Buy ice", "Book florist", "Seat plan", "Pack linens", ""]);
  });

  it("keeps a blank last row when a row is removed", () => {
    const rows = typed(["Buy ice"]);
    const left = removeRow(rows, rows[0].key);
    expect(left.map((row) => row.title)).toEqual([""]);
    expect(isEntryRow(left, left[0])).toBe(true);
    expect(isEntryRow(rows, rows[0])).toBe(false);
    expect(removeRow(left, left[0].key)).toHaveLength(1);
  });

  it("starts a row whose title is an open task on the record unticked, flagged as already there", () => {
    const rows = typed(["Order linens"], ["order linens"]);
    expect(rows[0].ticked).toBe(false);
    expect(rowFlags(rows, ["order linens"]).get(rows[0].key)).toBe("already-on");
  });

  it("flags the same title typed twice", () => {
    const rows = typed(["Buy ice", "buy ice ", "Call"]);
    const flags = rowFlags(rows, []);
    expect(flags.get(rows[0].key)).toBeUndefined();
    expect(flags.get(rows[1].key)).toBe("same-title");
    expect(flags.get(rows[2].key)).toBeUndefined();
  });
});

describe("open tasks arriving after a title was typed", () => {
  it("unticks a row already open on the record and leaves the others", () => {
    const rows = [{ ...blankRow(), title: "Buy ice", ticked: true }, { ...blankRow(), title: "Order cake", ticked: true }];
    expect(untickOpen(rows, ["buy ice "]).map((row) => row.ticked)).toEqual([false, true]);
    expect(untickOpen(rows, [])).toBe(rows);
  });
});

describe("closing", () => {
  it("asks before discarding only when a row is ticked or changed", () => {
    const initial = suggestionRows(suggestions);
    expect(hasWork(initial, initial)).toBe(false);
    expect(hasWork(initial.map((row, index) => (index === 0 ? { ...row, ticked: true } : row)), initial)).toBe(true);
    expect(hasWork(initial.map((row, index) => (index === 0 ? { ...row, notes: "Changed" } : row)), initial)).toBe(true);
    expect(hasWork([...initial, blankRow()], initial)).toBe(false);
  });
});
