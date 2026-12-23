import { describe, expect, it } from "vitest";
import { applyStyleChange, lockedText, sharedStyle, sharedValue } from "../../shared/multi-select";

// Several elements selected at once.

it("counts the locked elements an action skipped", () => {
  expect(lockedText(1)).toBe("1 locked item skipped");
  expect(lockedText(2)).toBe("2 locked items skipped");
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
