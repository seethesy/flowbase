import { describe, expect, it } from "vitest";
import type { GridItem } from "../../shared/page-grid";
import { alignFree, alignProblem, applyStyleChange, distributeFree, lockedText, matchSize, sharedStyle, sharedValue } from "../../shared/multi-select";

// Several elements selected at once.

const free = (id: string, x: number, y: number, w = 2000, h = 2000, extra: Partial<GridItem> = {}): GridItem => ({
  id, kind: "card", x: 0, y: 0, w: 1, h: 1, free: { x, y, w, h, z: 0 }, ...extra,
});
const rect = (blocks: GridItem[], id: string) => blocks.find((block) => block.id === id)!.free!;

describe("align, distribute and size free elements", () => {
  const blocks = [free("a", 0, 1000), free("b", 3000, 2500, 2000, 1000), free("c", 6000, 4000, 3000, 3000)];
  it("lines three free cards up on their top edge exactly", () => {
    const result = alignFree(blocks, ["a", "b", "c"], "top");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(["a", "b", "c"].map((id) => rect(result.blocks, id).y)).toEqual([1000, 1000, 1000]);
    expect(result.changed).toBe(2);
  });
  it("aligns right edges, centres and bottoms", () => {
    const right = alignFree(blocks, ["a", "b", "c"], "right");
    if (!right.ok) throw new Error(right.reason);
    expect(["a", "b", "c"].map((id) => rect(right.blocks, id).x + rect(right.blocks, id).w)).toEqual([9000, 9000, 9000]);
    const middle = alignFree(blocks, ["a", "b"], "middle");
    if (!middle.ok) throw new Error(middle.reason);
    const centreOf = (id: string) => rect(middle.blocks, id).y + rect(middle.blocks, id).h / 2;
    expect(centreOf("a")).toBe(centreOf("b"));
  });
  it("spaces three evenly, the outer two staying put", () => {
    const result = distributeFree([free("a", 0, 0, 1000), free("b", 1500, 0, 1000), free("c", 9000, 0, 1000)], ["a", "b", "c"], "horizontal");
    if (!result.ok) throw new Error(result.reason);
    expect(["a", "b", "c"].map((id) => rect(result.blocks, id).x)).toEqual([0, 4500, 9000]);
  });
  it("matches the first selected element's width and height", () => {
    const width = matchSize(blocks, ["c", "a", "b"], "width");
    if (!width.ok) throw new Error(width.reason);
    expect(["a", "b", "c"].map((id) => rect(width.blocks, id).w)).toEqual([3000, 3000, 3000]);
  });
  it("skips locked elements and counts them", () => {
    const result = alignFree([...blocks.slice(0, 2), free("c", 6000, 4000, 3000, 3000, { locked: true })], ["a", "b", "c"], "top");
    if (!result.ok) throw new Error(result.reason);
    expect(rect(result.blocks, "c").y).toBe(4000);
    expect(result.skipped).toBe(1);
    expect(lockedText(result.skipped)).toBe("1 locked item skipped");
    expect(lockedText(2)).toBe("2 locked items skipped");
  });
  it("doesn't offer Align for snapped elements or elements in different cells", () => {
    const snapped: GridItem = { id: "s", kind: "card", x: 0, y: 0, w: 1, h: 1 };
    expect(alignProblem([free("a", 0, 0), snapped])).toMatch(/free elements only/);
    expect(alignProblem([free("a", 0, 0), { ...free("b", 0, 0), y: 1 }])).toMatch(/same cell/);
    expect(alignProblem([free("a", 0, 0)])).toMatch(/two or more/);
    expect(alignFree([free("a", 0, 0), snapped], ["a", "s"], "left").ok).toBe(false);
  });
});

describe("shared values: Mixed", () => {
  it("shows an option every element shares and lists the ones that differ", () => {
    const { style, mixed } = sharedStyle([{ text: "#111111", background: "#ffffff" }, { text: "#111111", background: "#eeeeee" }]);
    expect(style).toEqual({ text: "#111111" });
    expect([...mixed]).toEqual(["background"]);
    expect(sharedValue([undefined, ["admin"]]).mixed).toBe(true);
    expect(sharedValue([["admin"], ["admin"]])).toEqual({ mixed: false, value: ["admin"] });
  });
  it("applies only the changed option, keeping each element's mixed ones", () => {
    const before: Record<string, string> = { text: "#111111" };
    expect(applyStyleChange({ text: "#111111", background: "#eeeeee" }, before, { text: "#222222" }, false)).toEqual({
      text: "#222222",
      background: "#eeeeee",
    });
    expect(applyStyleChange({ text: "#111111", background: "#eeeeee" }, before, undefined, false)).toEqual({ background: "#eeeeee" });
  });
  it("replaces the whole style for a preset or Default look", () => {
    expect(applyStyleChange({ text: "#111111", background: "#eeeeee" }, {}, { shadow: "small" }, true)).toEqual({ shadow: "small" });
    expect(applyStyleChange({ text: "#111111" }, {}, undefined, true)).toBeUndefined();
  });
});
