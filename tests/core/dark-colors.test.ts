import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, MIN_CONTRAST } from "../../shared/contrast";
import { DARK_SURFACE, darkAccent, darkFill, darkText, darkWordsOn } from "../../shared/dark-colors";
import { flowbaseColors } from "../../shared/layout-palette";
import { styleVars } from "../../src/app/live-edit/layout-style-view";
import type { BlockStyle } from "../../shared/layout";

// Colours an Admin picked keep their hue in Dark; pale fills
// become dark fills of the same hue; words on any picked colour read.

function hsl(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: l > 0.5 ? d / (2 - max - min) : d / (max + min), l };
}
const hueGap = (a: string, b: string) => {
  const gap = Math.abs(hsl(a).h - hsl(b).h) % 360;
  return Math.min(gap, 360 - gap);
};

describe("Admin colours in Dark", () => {
  it("turns a pale fill into a dark fill of the same hue", () => {
    for (const pale of ["#fbe4a7", "#f8d5cc", "#d9d3fb", "#e0f2e4", "#c9d9df", "#edf3ee"]) {
      const dark = darkFill(pale);
      expect(hsl(dark).l, pale).toBeLessThan(0.3);
      expect(hueGap(dark, pale), pale).toBeLessThan(4);
    }
    // White, the default card colour, becomes Dark's card colour.
    expect(darkFill("#ffffff")).toBe(DARK_SURFACE);
  });

  it("leaves a strong colour as picked", () => {
    for (const strong of ["#327459", "#1d4ed8", "#a91e34", "#a1261d", "#3f3f3f", "#202c27"]) expect(darkFill(strong)).toBe(strong);
  });

  it("keeps a pale accent visible on Dark's cards, in its hue", () => {
    const accent = darkAccent("#fbe4a7");
    expect(hueGap(accent, "#fbe4a7")).toBeLessThan(4);
    expect(contrastRatio(accent, DARK_SURFACE)).toBeGreaterThan(1.4);
    expect(darkAccent("#7c3aed")).toBe("#7c3aed");
  });

  it("lightens text the Admin coloured until it reads, keeping its hue", () => {
    const texts = ["#202c27", "#1d4ed8", "#a91e34", "#327459", "#92400e"];
    for (const text of texts) expect(contrastRatio(darkText(text), DARK_SURFACE), text).toBeGreaterThanOrEqual(MIN_CONTRAST);
    // A near-grey has no hue to keep.
    for (const text of texts.filter((text) => hsl(text).s > 0.2)) expect(hueGap(darkText(text), text), text).toBeLessThan(6);
    expect(darkText("#e2eae5")).toBe("#e2eae5");
  });

  it("picks light or dark words, whichever reads, on every palette colour", () => {
    for (const { hex } of flowbaseColors) {
      const fill = darkFill(hex);
      expect(contrastRatio(darkWordsOn(fill), fill), hex).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
    // The Admin's own words colour stays while it still reads.
    expect(darkWordsOn("#a1261d", "#ffffff")).toBe("#ffffff");
    expect(darkWordsOn("#f2b35e", "#ffffff")).not.toBe("#ffffff");
  });
});

describe("an organizer's styles in Dark", () => {
  const twins = (style: BlockStyle) => styleVars(style) as Record<string, string>;

  it("gives an Oreo organizer with a custom accent a band in that hue with readable title words", () => {
    for (const accent of ["#7c3aed", "#fbe4a7", "#e0a800", "#0f766e", "#3f7fbf", "#c9d9df", "#64746b"]) {
      const vars = twins({ preset: "oreo", accent });
      expect(vars["--layout-accent"]).toBe(accent);
      const band = vars["--layout-accent-dark"];
      expect(hueGap(band, accent), accent).toBeLessThan(4);
      expect(contrastRatio(vars["--layout-accent-text-dark"], band), accent).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
    const titled = twins({ preset: "oreo", accent: "#fbe4a7", titleColor: "#20543f" });
    expect(contrastRatio(titled["--layout-title-dark"], titled["--layout-accent-dark"])).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });

  it("adds a Dark twin for every picked colour, and none for Light-only settings", () => {
    const vars = twins({
      text: "#202c27", background: "#fdf3c8", border: "#d5e5da", accent: "#1d4ed8", titleColor: "#327459", tableHeader: "#e0f2e4",
      buttonFill: "#fbe4a7", buttonText: "#463b29", buttonVariant: "filled", font: { highlight: "#fde68a" },
    } as BlockStyle);
    expect(contrastRatio(vars["--layout-text-dark"], vars["--layout-bg-dark"])).toBeGreaterThanOrEqual(MIN_CONTRAST);
    expect(contrastRatio(vars["--layout-table-header-text-dark"], vars["--layout-table-header-dark"])).toBeGreaterThanOrEqual(MIN_CONTRAST);
    expect(contrastRatio(vars["--button-text-dark"], vars["--button-fill-dark"])).toBeGreaterThanOrEqual(MIN_CONTRAST);
    const darkNames = Object.keys(vars).filter((name) => name.endsWith("-dark"));
    expect(darkNames.length).toBeGreaterThanOrEqual(12);
    // globals.css swaps each twin in while Dark is on.
    const globals = readFileSync("src/styles/globals.css", "utf8");
    for (const name of darkNames) {
      const plain = name.replace(/-dark$/, "");
      expect(globals, name).toContain(`:root[data-theme="dark"] [style*="${name}:"] { ${plain}: var(${name}) !important; }`);
    }
    expect(Object.keys(twins({ radiusPx: 4, padding: "roomy" })).some((name) => name.endsWith("-dark"))).toBe(false);
  });

  it("titles an Oreo band with the accent's readable words in Dark and white in Light", () => {
    const globals = readFileSync("src/styles/globals.css", "utf8");
    expect(globals).toMatch(/\.block-heading \{\s*color: var\(--layout-accent-text, var\(--on-fill\)\);/);
    expect(globals).toMatch(/preset-oreo\) thead th \{\s*background: var\(--layout-accent, var\(--primary\)\);\s*color: var\(--layout-accent-text, var\(--on-fill\)\);/);
  });
});
