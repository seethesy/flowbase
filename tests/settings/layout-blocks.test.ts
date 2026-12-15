import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSchema, layoutProblems, MAX_BLOCKS, styleContrastOk, styleSchema } from "../../shared/layout";
import { cleanStyle, styleClass, styleVars } from "../../src/app/live-edit/layout-style";
import { blockClass } from "../../src/app/live-edit/page-grid";
// Light's variables only: styleVars also writes each colour's Dark twin.
const lightVars = (vars: object | undefined) => Object.fromEntries(Object.entries(vars ?? {}).filter(([name]) => !name.endsWith("-dark")));

// More appearance options and hide on phone (size controls moved to
// the page grid, and the card grid). Fit content
// is dropped on the page grid.

// Card boxes no longer have width presets or free arrow-key moves: they sit on
// the card's own grid (tests/settings/card-grid.test.ts).

describe("fit content and hide on phone", () => {
  const block = { kind: "builtin" as const, id: "list", x: 0, y: 3, w: 6, h: 10 };
  it("hides a block on phones and no longer lets it fit its content", () => {
    expect(blockClass({ ...block, hidePhone: true })).toBe("layout-hide-phone");
    expect(blockClass({ ...block, fit: true })).toBe("");
    expect(blockClass(block)).toBe("");
  });
  it("keeps Hide on phone on every block kind and drops Fit content when a saved layout converts", () => {
    const doc = layoutDocSchema.parse({
      version: 1,
      blocks: [
        { ...block, fit: true, hidePhone: true },
        { kind: "text", id: "text-1", x: 0, y: 0, w: 12, h: 2, variant: "note", text: "Hi", hidePhone: true },
      ],
    });
    expect(doc.blocks[0]).toMatchObject({ hidePhone: true });
    expect(doc.blocks[0]).not.toHaveProperty("fit");
    expect(doc.blocks[1]).toMatchObject({ hidePhone: true });
  });
  it("holds 40 blocks for pages with many sections", () => {
    expect(MAX_BLOCKS).toBe(40);
  });
});

describe("appearance options", () => {
  it("saves border, corners, padding, title and accent", () => {
    const style = styleSchema.parse({
      border: "#AA0000",
      radius: "large",
      padding: "roomy",
      titleHidden: true,
      titleSize: "small",
      accent: "#327459",
    });
    expect(style.border).toBe("#aa0000");
    expect(styleSchema.parse({ border: "none" }).border).toBe("none");
    expect(styleSchema.safeParse({ radius: "huge" }).success).toBe(false);
    expect(styleSchema.safeParse({ border: "red" }).success).toBe(false);
    expect(styleSchema.safeParse({ shadow: true }).success).toBe(false);
    expect(styleClass(style).split(" ")).toEqual(
      expect.arrayContaining([
        "layout-styled-border",
        "layout-radius-large",
        "layout-padding-roomy",
        "layout-title-hidden",
        "layout-title-small",
        "layout-styled-accent",
      ]),
    );
    expect(lightVars(styleVars(style))).toEqual({ "--layout-border": "#aa0000", "--layout-accent": "#327459" });
    expect(styleClass({ border: "none" })).toContain("layout-border-none");
  });

  it("still accepts the looks saved from the old preset list", () => {
    const saved = [
      { border: "#d6ddd8", radius: "large", padding: "normal" },
      { border: "none", radius: "large", padding: "normal", shadow: "large" },
      { border: "#e8ede9", radius: "small", padding: "compact", shadow: "none" },
      { background: "#edf3ee", accent: "#327459", radius: "large", padding: "roomy" },
    ];
    for (const style of saved) {
      expect(styleSchema.safeParse(style).success).toBe(true);
      expect(styleContrastOk(styleSchema.parse(style))).toBe(true);
    }
  });

  it("clears to the default look when nothing is set", () => {
    expect(cleanStyle({ titleHidden: false, radius: undefined })).toBeUndefined();
    expect(cleanStyle({ radius: "small", titleHidden: false })).toEqual({ radius: "small" });
  });

  it("refuses low-contrast colors on the server", () => {
    const doc = layoutDocSchema.parse({
      ...emptyLayout(),
      blocks: [{ kind: "builtin", id: "list", x: 0, y: 0, w: 1, h: 1, style: { text: "#eeeeee", background: "#ffffff", radius: "large" } }],
    });
    expect(layoutProblems("recipes.list", doc).map((problem) => problem.path)).toContain("blocks.0.style");
  });
});
