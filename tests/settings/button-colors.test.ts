import { describe, expect, it } from "vitest";
import { buttonContrastOk, contrastRatio, darker, DEFAULT_BUTTON_FILL, MIN_CONTRAST, styleContrastOk } from "../../shared/contrast";
import { emptyLayout, layoutDocSchema, layoutProblems, styleSchema, TABLE_PAGE_SIZES, type LayoutDoc } from "../../shared/layout";
import { styleClass, styleVars } from "../../src/app/live-edit/layout-style-view";

// A button's own colors (fill, text, border), the contrast guard,
// hover a little darker, and a table's settings. The color picker replaced the color
// presets and picks readable words automatically.

describe("button colors", () => {
  it("keeps saved colors valid, the brand red included", () => {
    const style = { buttonFill: "#a91e34", buttonText: "#ffffff", buttonBorder: "#a91e34" };
    expect(styleSchema.safeParse(style).success).toBe(true);
    expect(contrastRatio(style.buttonText, style.buttonFill)).toBeGreaterThanOrEqual(MIN_CONTRAST);
    expect(styleContrastOk(style)).toBe(true);
  });

  it("refuses button text too close to its fill, with white text on the default green as the baseline", () => {
    expect(buttonContrastOk(undefined)).toBe(true);
    // A light fill with no words color gets dark words automatically.
    expect(buttonContrastOk({ buttonFill: "#fef3c7" })).toBe(true);
    expect(buttonContrastOk({ buttonFill: "#fef3c7", buttonText: "#ffffff" })).toBe(false);
    expect(buttonContrastOk({ buttonFill: "#fef3c7", buttonText: "#92400e" })).toBe(true);
    expect(buttonContrastOk({ buttonText: "#4a8a6f" })).toBe(false);
    expect(styleSchema.safeParse({ buttonFill: "red" }).success).toBe(false);
  });

  it("hovers about 10% darker", () => {
    expect(darker("#ffffff")).toBe("#e6e6e6");
    expect(contrastRatio(darker(DEFAULT_BUTTON_FILL), "#ffffff")).toBeGreaterThan(contrastRatio(DEFAULT_BUTTON_FILL, "#ffffff"));
    const style = { buttonFill: "#4f46e5", buttonText: "#ffffff", buttonBorder: "#4f46e5" };
    expect(styleVars(style)).toMatchObject({ "--button-fill": "#4f46e5", "--button-fill-hover": darker("#4f46e5"), "--button-text": "#ffffff" });
    expect(styleClass(style)).toContain("layout-button-fill");
  });

  it("refuses a saved button whose colors fail the guard", () => {
    const doc: LayoutDoc = {
      ...emptyLayout(),
      rows: { "page-actions": { items: { "a.delete": { style: { buttonFill: "#ffffff", buttonText: "#f5f5f5" } } } } },
    };
    expect(layoutDocSchema.safeParse(doc).success).toBe(true);
    expect(layoutProblems("events.overview", doc).map((problem) => problem.path)).toContain("rows.page-actions.items.a.delete.style");
  });

  it("keeps a table's rows per page, header and hidden flags", () => {
    expect(TABLE_PAGE_SIZES).toEqual([10, 25, 50, 100]);
    const doc: LayoutDoc = { ...emptyLayout(), tables: { "venues.venue-list": { columns: [{ key: "name" }], pageSize: 50, headerHidden: true, hidden: true } } };
    expect(layoutDocSchema.safeParse(doc).success).toBe(true);
    expect(layoutDocSchema.safeParse({ ...doc, tables: { "venues.venue-list": { columns: [], pageSize: 30 } } }).success).toBe(false);
  });
});
