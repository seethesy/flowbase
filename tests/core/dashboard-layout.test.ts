import { describe, expect, it } from "vitest";
import {
  adminDashboardCards,
  cleanDashboardLayout,
  dashboardColumnsOf,
  dashboardLayoutSchema,
  hideCard,
  moveCard,
  moveNear,
  offeredPart,
  placeOf,
  showCard,
  stepCard,
  stepInOrder,
  withColumnCount,
  withUnoffered,
  type DashboardLayout,
} from "../../shared/dashboard-layout";
import { asLatest } from "../../shared/page-grid";
import type { StoredLayoutDoc } from "../../shared/layout";

// A person's own Dashboard arrangement: what may be saved, how it
// reads against the Admin's layout, and the Customize moves.
const code = ["all-tasks", "approvals", "my-leads", "my-tasks", "upcoming-events", "working-staff"];
const stored = (blocks: object[]) => asLatest({ version: 1, blocks, tables: {}, fieldBoxes: {} } as unknown as StoredLayoutDoc);
const builtin = (id: string, x: number, y: number, w: number, extra: object = {}) => ({ kind: "builtin", id, x, y, w, h: 12, ...extra });

describe("the saved layout's schema", () => {
  it("takes 1 to 3 columns, each card once, at most 200 cards", () => {
    expect(dashboardLayoutSchema.safeParse({ columns: [["my-tasks"], []], hidden: ["my-leads"] }).success).toBe(true);
    expect(dashboardLayoutSchema.safeParse({ columns: [[]], hidden: [] }).success).toBe(true);
    const refused = [
      { columns: [], hidden: [] },
      { columns: [[], [], [], []], hidden: [] },
      { columns: [["my-tasks"], ["my-tasks"]], hidden: [] },
      { columns: [["my-tasks"]], hidden: ["my-tasks"] },
      { columns: [Array.from({ length: 150 }, (_, i) => `a-${i}`)], hidden: Array.from({ length: 51 }, (_, i) => `b-${i}`) },
      { columns: [["My Tasks"]], hidden: [] },
      { columns: [["my-tasks"]], hidden: [], extra: true },
    ];
    for (const layout of refused) expect(dashboardLayoutSchema.safeParse(layout).success).toBe(false);
    expect(dashboardLayoutSchema.safeParse({ columns: [["my-tasks"], ["my-tasks"]], hidden: [] }).error?.issues[0].message)
      .toBe('The card "my-tasks" can be in only one place.');
    expect(dashboardLayoutSchema.safeParse({ columns: [[], [], [], []], hidden: [] }).error?.issues[0].message)
      .toBe("A dashboard has 1 to 3 columns.");
  });
});

describe("reading a saved layout against the Admin's layout", () => {
  it("lists the Admin's shown cards in reading order, then code cards it doesn't name", () => {
    const doc = stored([
      builtin("my-leads", 0, 0, 6),
      builtin("my-tasks", 6, 0, 6),
      builtin("working-staff", 0, 12, 6, { hidden: true }),
      builtin("upcoming-events", 6, 12, 6, { deleted: { at: "2026-12-01T10:00:00.000Z", by: "x", name: "Upcoming Events" } }),
      { kind: "text", id: "note-1", variant: "note", text: "Synthetic note", x: 0, y: 24, w: 12, h: 4 },
    ]);
    expect(adminDashboardCards(doc, code)).toEqual(["my-leads", "my-tasks", "note-1", "all-tasks", "approvals"]);
    expect(adminDashboardCards(null, code)).toEqual(code);
  });

  it("drops cards no longer on the Admin's layout and adds new ones to the bottom of the first column", () => {
    const saved: DashboardLayout = { columns: [["my-tasks", "gone-card"], ["my-leads"]], hidden: ["working-staff", "old-card"] };
    expect(cleanDashboardLayout(saved, ["my-leads", "my-tasks", "working-staff", "card-1", "all-tasks"])).toEqual({
      columns: [["my-tasks", "card-1", "all-tasks"], ["my-leads"]],
      hidden: ["working-staff"],
    });
  });
});

describe("the Admin's layout as columns", () => {
  it("puts each card in the column it sits in, up to 3", () => {
    const doc = stored([
      builtin("approvals", 0, 0, 12, { h: 4 }),
      builtin("my-leads", 0, 4, 6),
      builtin("my-tasks", 6, 4, 6),
      builtin("upcoming-events", 0, 16, 6),
      builtin("all-tasks", 6, 16, 6),
      builtin("working-staff", 0, 28, 6),
    ]);
    const cards = adminDashboardCards(doc, code);
    expect(dashboardColumnsOf(doc, cards)).toEqual([["approvals", "my-leads", "upcoming-events", "working-staff"], ["my-tasks", "all-tasks"]]);
  });

  it("reads three columns, and a narrow middle column, as three", () => {
    const doc = stored([builtin("my-leads", 0, 0, 3), builtin("my-tasks", 3, 0, 6), builtin("all-tasks", 9, 0, 3), builtin("working-staff", 0, 12, 12)]);
    expect(dashboardColumnsOf(doc, adminDashboardCards(doc, ["my-leads", "my-tasks", "all-tasks", "working-staff"])))
      .toEqual([["my-leads", "working-staff"], ["my-tasks"], ["all-tasks"]]);
  });

  it("keeps a page of four side by side to three columns", () => {
    const doc = stored([builtin("my-leads", 0, 0, 3), builtin("my-tasks", 3, 0, 3), builtin("all-tasks", 6, 0, 3), builtin("working-staff", 9, 0, 3)]);
    const columns = dashboardColumnsOf(doc, ["my-leads", "my-tasks", "all-tasks", "working-staff"]);
    expect(columns).toHaveLength(3);
    expect(columns.flat().sort()).toEqual(["all-tasks", "my-leads", "my-tasks", "working-staff"]);
  });

  it("puts cards the layout doesn't place at the bottom of the first column", () => {
    const doc = stored([builtin("my-leads", 0, 0, 12)]);
    expect(dashboardColumnsOf(doc, ["my-leads", "my-tasks"])).toEqual([["my-leads", "my-tasks"]]);
  });
});

describe("Customize", () => {
  const layout: DashboardLayout = { columns: [["a", "b"], ["c"], ["d", "e"]], hidden: ["f"] };

  it("moves the removed columns' cards to the bottom of the last remaining column, in order", () => {
    expect(withColumnCount(layout, 2).columns).toEqual([["a", "b"], ["c", "d", "e"]]);
    expect(withColumnCount(layout, 1).columns).toEqual([["a", "b", "c", "d", "e"]]);
    expect(withColumnCount({ ...layout, columns: [["a"]] }, 3).columns).toEqual([["a"], [], []]);
  });

  it("hides a card and shows it again at the bottom of the first column", () => {
    expect(hideCard(layout, "c")).toEqual({ columns: [["a", "b"], [], ["d", "e"]], hidden: ["f", "c"] });
    expect(showCard(layout, "f")).toEqual({ columns: [["a", "b", "f"], ["c"], ["d", "e"]], hidden: [] });
  });

  it("moves with the keyboard within and between columns", () => {
    expect(stepCard(layout, "b", "up").columns[0]).toEqual(["b", "a"]);
    expect(stepCard(layout, "a", "up")).toEqual(layout);
    expect(stepCard(layout, "b", "right").columns).toEqual([["a"], ["c", "b"], ["d", "e"]]);
    expect(stepCard(layout, "e", "left").columns).toEqual([["a", "b"], ["c", "e"], ["d"]]);
    expect(stepCard(layout, "a", "left")).toEqual(layout);
    expect(placeOf(stepCard(layout, "a", "right"), "a")).toEqual({ column: 1, index: 0, count: 2 });
    expect(moveCard(layout, "a", { column: 2, index: 9 }).columns[2]).toEqual(["d", "e", "a"]);
  });

  it("drags a card before or after another, in its column or another", () => {
    expect(moveNear(layout, "a", "b", true).columns[0]).toEqual(["b", "a"]);
    expect(moveNear(layout, "b", "a", false).columns[0]).toEqual(["b", "a"]);
    expect(moveNear(layout, "a", "e", false).columns).toEqual([["b"], ["c"], ["d", "a", "e"]]);
    expect(moveNear(layout, "a", "a", true)).toEqual(layout);
  });

  it("moves up and down through the columns in phone order", () => {
    expect(stepInOrder(layout, "c", "up").columns).toEqual([["a", "b", "c"], [], ["d", "e"]]);
    expect(stepInOrder(layout, "c", "down").columns).toEqual([["a", "b"], [], ["c", "d", "e"]]);
    expect(stepInOrder(layout, "a", "up")).toEqual(layout);
    expect(stepInOrder(layout, "e", "down")).toEqual(layout);
    expect(stepInOrder(layout, "d", "down").columns[2]).toEqual(["e", "d"]);
  });

  it("keeps the cards a person can't see where they were when saving", () => {
    const offered = (id: string) => id !== "b" && id !== "f";
    const part = offeredPart(layout, offered);
    expect(part).toEqual({ columns: [["a"], ["c"], ["d", "e"]], hidden: [] });
    const edited = withColumnCount(hideCard(part, "a"), 2);
    expect(withUnoffered(edited, layout, offered)).toEqual({ columns: [["b"], ["c", "d", "e"]], hidden: ["a", "f"] });
    // Each goes back after the card it followed, wherever that card went.
    const only = (id: string) => id !== "x";
    expect(withUnoffered({ columns: [["y", "a"]], hidden: [] }, { columns: [["x", "a", "y"]], hidden: [] }, only).columns).toEqual([["x", "y", "a"]]);
    expect(withUnoffered({ columns: [[], ["a"]], hidden: [] }, { columns: [["a", "x"], []], hidden: [] }, only).columns).toEqual([[], ["a", "x"]]);
  });
});
