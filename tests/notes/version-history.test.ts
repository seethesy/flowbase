import { describe, expect, it } from "vitest";
import { groupSittings, noteChangedAt, noteSavedAt, sittingTime, type VersionRow } from "../../shared/version-history";

// Note History: saves grouped into sittings. Rows come newest
// first, as the history reads them. Synthetic people only.

const ana = "a8120000-0000-4000-8000-000000000001";
const ben = "a8120000-0000-4000-8000-000000000002";
let next = 0;
const row = (at: string, actorId: string, kind: VersionRow["kind"] = "edit", extra: Partial<VersionRow> = {}): VersionRow => ({
  id: `a8120000-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`,
  at, actorId, actorName: actorId === ana ? "Ana" : "Ben", kind, ...extra,
});

describe("groupSittings", () => {
  it("joins one person's saves with gaps of 30 minutes or less into one entry", () => {
    const rows = [
      row("2026-12-11T16:50:00.000Z", ben),
      row("2026-12-11T16:40:00.000Z", ana),
      row("2026-12-11T16:20:00.000Z", ana),
      row("2026-12-11T16:00:00.000Z", ana),
    ];
    const entries = groupSittings(rows);
    expect(entries.map((entry) => [entry.actorName, entry.saves])).toEqual([["Ben", 1], ["Ana", 3]]);
    // The entry's version is its newest save; it spans first to last save.
    expect(entries[1]).toMatchObject({ id: rows[1].id, from: "2026-12-11T16:00:00.000Z", to: "2026-12-11T16:40:00.000Z" });
  });

  it("starts a new sitting after a gap over 30 minutes", () => {
    const entries = groupSittings([
      row("2026-12-11T17:00:00.000Z", ana),
      row("2026-12-11T16:30:00.000Z", ana),
      row("2026-12-11T15:59:59.000Z", ana),
    ]);
    expect(entries.map((entry) => entry.saves)).toEqual([2, 1]);
  });

  it("starts a new sitting when another person saves in between", () => {
    const entries = groupSittings([
      row("2026-12-11T16:10:00.000Z", ana),
      row("2026-12-11T16:05:00.000Z", ben),
      row("2026-12-11T16:00:00.000Z", ana),
    ]);
    expect(entries.map((entry) => entry.actorName)).toEqual(["Ana", "Ben", "Ana"]);
  });

  it("lists the note's creation and each restore as entries of their own", () => {
    const entries = groupSittings([
      row("2026-12-11T16:20:00.000Z", ana),
      row("2026-12-11T16:15:00.000Z", ana, "restore", { restoredFrom: "2026-12-10T12:00:00.000Z" }),
      row("2026-12-11T16:04:00.000Z", ana),
      row("2026-12-11T16:02:00.000Z", ana),
      row("2026-12-11T16:00:00.000Z", ana, "create"),
    ]);
    expect(entries.map((entry) => [entry.kind, entry.saves])).toEqual([["edit", 1], ["restore", 1], ["edit", 2], ["create", 1]]);
    expect(entries[1].restoredFrom).toBe("2026-12-10T12:00:00.000Z");
  });
});

describe("a note's times, in New York", () => {
  const now = new Date("2026-12-11T20:00:00.000Z");

  it("names a sitting's day and its first and last save", () => {
    const span = (from: string, to: string) => sittingTime({ from, to }, now);
    expect(span("2026-12-11T19:02:00.000Z", "2026-12-11T19:14:00.000Z")).toBe("Today, 2:02 – 2:14 PM");
    expect(span("2026-12-11T19:05:00.000Z", "2026-12-11T19:05:30.000Z")).toBe("Today, 2:05 PM");
    expect(span("2026-12-10T16:50:00.000Z", "2026-12-10T17:10:00.000Z")).toBe("Dec 10, 11:50 AM – 12:10 PM");
    expect(span("2026-12-10T04:50:00.000Z", "2026-12-10T05:10:00.000Z")).toBe("Dec 9, 11:50 PM – Dec 10, 12:10 AM");
    expect(span("2025-12-10T16:50:00.000Z", "2025-12-10T16:50:00.000Z")).toBe("Dec 10, 2025, 11:50 AM");
  });

  it("shows the time alone for today, and the day for an older change", () => {
    expect([noteChangedAt("2026-12-11T19:14:00.000Z", now), noteChangedAt("2026-12-04T19:14:00.000Z", now)]).toEqual(["2:14 PM", "Dec 4"]);
    expect([noteSavedAt("2026-12-11T19:14:00.000Z", now), noteSavedAt("2026-12-04T19:14:00.000Z", now)]).toEqual(["2:14 PM", "2:14 PM, Dec 4"]);
  });
});
