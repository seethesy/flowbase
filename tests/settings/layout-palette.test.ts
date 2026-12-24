import { describe, expect, it } from "vitest";
import {
  addCustomColor,
  APP_RED,
  flowbaseColorGroups,
  flowbaseColors,
  MAX_CUSTOM_COLORS,
  paletteSchema,
  swatchLabel,
} from "../../shared/layout-palette";
import { contrastRatio, MIN_CONTRAST, styleContrastOk } from "../../shared/contrast";

// The live-edit color palette and the app's red.
describe("Flowbase colors", () => {
  it("lists the fixed colors in their set order", () => {
    expect(flowbaseColors.map((color) => color.hex)).toEqual([
      "#ffffff", "#327459", "#20543f", "#202c27", "#edf3ee", "#f7faf6", "#64746b", "#1d4ed8", "#92400e", "#a91e34",
      "#e8e7e7", "#f8d5cc", "#c9d9df", "#d9d3fb", "#fbe4a7", "#f7d0c9", "#a1261d", "#3f3f3f",
      "#fde4e1", "#fdf3c8", "#e0f2e4",
    ]);
    expect(new Set(flowbaseColors.map((color) => color.hex)).size).toBe(flowbaseColors.length);
    expect(swatchLabel(flowbaseColors[1])).toBe("Brand green #327459");
    expect(flowbaseColors.find((color) => color.name === "Red")?.hex).toBe(APP_RED);
  });

  // Grouping changes no color: every name keeps its value.
  it("keeps every Flowbase color's name and value (Closed stays dark red)", () => {
    expect(Object.fromEntries(flowbaseColors.map((color) => [color.name, color.hex]))).toMatchInlineSnapshot(`
      {
        "Amber": "#92400e",
        "Background": "#f7faf6",
        "Blue": "#1d4ed8",
        "Brand green": "#327459",
        "Closed": "#a1261d",
        "Closing": "#f7d0c9",
        "Complete pastel": "#e0f2e4",
        "Dark green": "#20543f",
        "Due today pastel": "#fdf3c8",
        "Inquiry": "#e8e7e7",
        "Lost": "#3f3f3f",
        "Muted": "#64746b",
        "Negotiation": "#fbe4a7",
        "Overdue pastel": "#fde4e1",
        "P Creation": "#c9d9df",
        "P Sent": "#d9d3fb",
        "Pitching": "#f8d5cc",
        "Red": "#a91e34",
        "Sidebar": "#202c27",
        "Soft green": "#edf3ee",
        "White": "#ffffff",
      }
    `);
  });

  // Each Flowbase color is in exactly one named group.
  it("puts every Flowbase color in exactly one group", () => {
    const grouped = flowbaseColorGroups.flatMap((group) => group.colors);
    expect(grouped).toHaveLength(flowbaseColors.length);
    expect(new Set(grouped)).toEqual(new Set(flowbaseColors));
    expect(flowbaseColorGroups.map((group) => group.name)).toEqual(["Brand", "Neutrals and text", "Accents", "Status backgrounds", "Pastels"]);
    for (const group of flowbaseColorGroups) expect(group.colors.length).toBeGreaterThan(0);
  });

  it("keeps the red readable: white on it and it on white pass 4.5:1", () => {
    expect(contrastRatio("#ffffff", APP_RED)).toBeGreaterThan(7);
    expect(contrastRatio("#ffffff", "#8a1829")).toBeGreaterThan(MIN_CONTRAST);
  });
});

describe("Your colors", () => {
  it("adds a hex color once, lowercased, with or without #", () => {
    expect(addCustomColor([], "#0F766E")).toEqual({ colors: ["#0f766e"] });
    expect(addCustomColor([], "0f766e")).toEqual({ colors: ["#0f766e"] });
    expect(addCustomColor(["#0f766e"], "#0f766e")).toEqual({ error: "That color is already in Your Colors." });
    expect(addCustomColor([], "#327459")).toEqual({ error: "That's already one of the app's colors." });
    expect(addCustomColor([], "teal")).toEqual({ error: "Use a color such as #0f766e." });
    const full = Array.from({ length: MAX_CUSTOM_COLORS }, (_, index) => `#0000${index.toString(16).padStart(2, "0")}`);
    expect(addCustomColor(full, "#0f766e")).toEqual({ error: "Your Colors holds up to 24 colors." });
  });

  it("checks the saved document", () => {
    expect(paletteSchema.parse({ version: 1, colors: ["#0F766E"] })).toEqual({ version: 1, colors: ["#0f766e"] });
    for (const doc of [
      { version: 1, colors: ["red"] },
      { version: 1, colors: ["#0f766e", "#0f766e"] },
      { version: 1, colors: Array.from({ length: 25 }, (_, index) => `#0000${index.toString(16).padStart(2, "0")}`) },
      { version: 2, colors: [] },
      { version: 1, colors: [], extra: true },
    ])
      expect(paletteSchema.safeParse(doc).success).toBe(false);
  });
});

describe("contrast guard", () => {
  it("still refuses a text and background pair under 4.5:1", () => {
    expect(styleContrastOk({ text: "#e8e7e7", background: "#ffffff" })).toBe(false);
    expect(styleContrastOk({ text: "#a91e34", background: "#f7d0c9" })).toBe(true);
    expect(styleContrastOk({ text: "#a1261d", background: "#a91e34" })).toBe(false);
  });
});
