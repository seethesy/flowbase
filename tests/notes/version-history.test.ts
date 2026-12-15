import { describe, expect, it } from "vitest";
import { groupSittings, sittingTime, type VersionRow } from "../../shared/version-history";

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
    expect(entries[1]).toMatchObject({ id: rows[1].id, from: "2026-12-11T16:00:00.000Z", to: "2026-12-11T16:40:00.000Z", hasVersion: true });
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

  it("lists renames, pins, deletes and restores as entries of their own", () => {
    const entries = groupSittings([
      row("2026-12-11T16:20:00.000Z", ana),
      row("2026-12-11T16:15:00.000Z", ana, "restore", { restoredFrom: "2026-12-10T12:00:00.000Z" }),
      row("2026-12-11T16:10:00.000Z", ana),
      row("2026-12-11T16:08:00.000Z", ana, "rename", { title: "Kitchen house rules", hasVersion: false }),
      row("2026-12-11T16:06:00.000Z", ana, "pin", { hasVersion: false }),
      row("2026-12-11T16:04:00.000Z", ana),
      row("2026-12-11T16:02:00.000Z", ana),
      row("2026-12-11T16:00:00.000Z", ana, "create"),
    ]);
    expect(entries.map((entry) => [entry.kind, entry.saves, entry.hasVersion])).toEqual([
      ["edit", 1, true],
      ["restore", 1, true],
      ["edit", 1, true],
      ["rename", 1, false],
      ["pin", 1, false],
      ["edit", 2, true],
      ["create", 1, true],
    ]);
    expect(entries[1].restoredFrom).toBe("2026-12-10T12:00:00.000Z");
    expect(entries[3].title).toBe("Kitchen house rules");
  });

  it("shows a sitting's start and end in New York time", () => {
    expect(sittingTime({ from: "2026-12-11T19:05:00.000Z", to: "2026-12-11T19:40:00.000Z" })).toBe("Dec 11, 2026, 2:05 PM – 2:40 PM");
    expect(sittingTime({ from: "2026-12-11T19:05:00.000Z", to: "2026-12-11T19:05:30.000Z" })).toBe("Dec 11, 2026, 2:05 PM");
    expect(sittingTime({ from: "2026-12-12T04:50:00.000Z", to: "2026-12-12T05:10:00.000Z" })).toBe("Dec 11, 2026, 11:50 PM – Dec 12, 2026, 12:10 AM");
  });
});
