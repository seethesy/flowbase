import { describe, expect, it } from "vitest";
import { endStep, JOIN_MS, MAX_STEPS, record, redo, resetHistory, startHistory, undo } from "../../src/app/live-edit/edit-history";

// Undo and Redo over every kind of live edit until Save.

type State = { wording: Record<string, string>; layout: string; nav: string };
const start: State = { wording: {}, layout: "saved", nav: "saved" };

describe("the live-edit undo stack", () => {
  it("steps back and forward through a move, a wording change and a nav rename", () => {
    let history = startHistory(start);
    const moved = { ...start, layout: "moved" };
    history = record(history, moved, "layout:events.detail", 0);
    const worded = { ...moved, wording: { "events.title": "Gigs" } };
    history = record(history, worded, "copy:events.title", 5000);
    const renamed = { ...worded, nav: "renamed" };
    history = record(history, renamed, "nav-layout", 10000);
    expect(history.past).toEqual([start, moved, worded]);
    history = undo(history);
    expect(history.present).toBe(worded);
    history = undo(undo(history));
    expect(history.present).toBe(start);
    expect(undo(history)).toBe(history);
    history = redo(history);
    expect(history.present).toBe(moved);
    history = redo(redo(history));
    expect(history.present).toBe(renamed);
    expect(redo(history)).toBe(history);
  });

  it("joins typing into one field into one step, and a new change clears Redo", () => {
    let history = startHistory(start);
    history = record(history, { ...start, wording: { a: "H" } }, "copy:a", 0);
    history = record(history, { ...start, wording: { a: "He" } }, "copy:a", 300);
    history = record(history, { ...start, wording: { a: "Hey" } }, "copy:a", 600);
    expect(history.past).toEqual([start]);
    // A pause longer than JOIN_MS starts a new step.
    history = record(history, { ...start, wording: { a: "Hey!" } }, "copy:a", 600 + JOIN_MS + 1);
    expect(history.past).toHaveLength(2);
    history = undo(history);
    expect(history.future).toHaveLength(1);
    history = record(history, { ...start, layout: "x" }, "layout:p", 9000);
    expect(history.future).toEqual([]);
  });

  it("keeps changes to one page apart, however close together, when a step has ended", () => {
    let history = record(startHistory(start), { ...start, layout: "card added" }, "layout:p", 0);
    history = record(endStep(history), { ...start, layout: "row added" }, "layout:p", 200);
    expect(undo(history).present.layout).toBe("card added");
  });

  it("records nothing for an unchanged state, keeps at most MAX_STEPS, and resets on Save or Cancel", () => {
    const history = startHistory(start);
    expect(record(history, start, "layout:p", 0)).toBe(history);
    let long = history;
    for (let n = 0; n < MAX_STEPS + 20; n++) long = record(long, { ...start, layout: String(n) }, `layout:${n}`, n * 5000);
    expect(long.past).toHaveLength(MAX_STEPS);
    expect(resetHistory(start)).toEqual({ present: start, past: [], future: [] });
  });
});
