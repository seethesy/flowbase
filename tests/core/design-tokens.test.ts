import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { styleClass } from "../../src/app/live-edit/layout-style-view";

// app-wide visual defaults as design tokens.
const cssFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? cssFiles(path) : entry.name.endsWith(".css") ? [path] : [];
  });
const TOKENS = join("src", "styles", "tokens.css");
const tokens = readFileSync(TOKENS, "utf8");
const defined = new Set([...tokens.matchAll(/(--[a-z0-9-]+):/g)].map((match) => match[1]));
const order = (name: string) => Number(tokens.match(new RegExp(`${name}:\\s*(\\d+);`))?.[1]);

describe("layer scale", () => {
  it("no z-index in src/**/*.css is a raw number outside the token definitions", () => {
    const raw: string[] = [];
    for (const file of cssFiles("src")) {
      if (file === TOKENS) continue;
      readFileSync(file, "utf8").split("\n").forEach((line, index) => {
        for (const match of line.matchAll(/z-index:\s*([^;}]+)/g)) {
          const value = match[1].trim();
          if (value === "auto") continue;
          if (!/^var\(--z-[a-z-]+\)$/.test(value)) raw.push(`${file}:${index + 1} ${value}`);
          else if (!defined.has(value.slice(4, -1))) raw.push(`${file}:${index + 1} ${value} (not defined in tokens.css)`);
        }
      });
    }
    expect(raw).toEqual([]);
  });

  it("orders the layers page < sticky < dock < popover < dialog < toast, with dialogs above the dock", () => {
    const layers = ["--z-page", "--z-sticky", "--z-dock", "--z-popover", "--z-dialog", "--z-toast"].map(order);
    expect(layers.every((value) => Number.isFinite(value))).toBe(true);
    expect([...layers].sort((a, b) => a - b)).toEqual(layers);
    expect(order("--z-dialog")).toBeGreaterThan(Math.max(order("--z-dock-menu"), order("--z-popover")));
    // Select lists and the wording editor open from inside dialogs.
    expect(order("--z-menu")).toBeGreaterThan(order("--z-dialog-panel"));
    // The action bar works over drawers and dialogs, under menus and toasts.
    expect(order("--z-action-bar")).toBeGreaterThan(order("--z-dialog-panel"));
    expect(order("--z-action-bar")).toBeLessThan(order("--z-menu"));
  });
});

describe("design tokens", () => {
  // The light values (also paper's, .theme-light) and the Dark ones.
  it("tokens.css is only declarations once comments are removed (a stray */ drops the whole block)", () => {
    const body = tokens.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    const blocks = body.match(/^:root,\s*\.theme-light \{([^{}]*)\}\s*@media screen \{\s*:root\[data-theme="dark"\] \{([^{}]*)\}\s*:where\(:root\[data-theme="dark"\] \.theme-light\) \{([^{}]*)\}\s*\}$/);
    expect(blocks).not.toBeNull();
    const leftovers = blocks!.slice(1, 3).flatMap((block) => block.split(";")).map((part) => part.trim()).filter(Boolean)
      .filter((part) => !/^--[a-z0-9_-]+:\s*\S/.test(part) && part !== "color-scheme: dark");
    expect(leftovers).toEqual([]);
  });

  it("defines the card, spacing and gap tokens", () => {
    for (const name of ["--shadow-card", "--hairline", "--radius", "--gap-control", "--gap-items"]) expect(defined.has(name)).toBe(true);
    expect([1, 2, 3, 4, 5, 6].map((n) => tokens.match(new RegExp(`--space-${n}:\\s*(\\d+)px`))?.[1])).toEqual(["4", "8", "12", "16", "24", "32"]);
  });

  it("gives cards the hairline, the radius and the card shadow", () => {
    const globals = readFileSync(join("src", "styles", "globals.css"), "utf8").replaceAll("\r\n", "\n");
    const panel = globals.match(/\n\.panel \{([^}]*)\}/)?.[1] ?? "";
    expect(panel).toContain("border: var(--hairline)");
    expect(panel).toContain("border-radius: var(--radius)");
    expect(panel).toContain("box-shadow: var(--shadow-card)");
  });

  it("a saved shadow, None included, replaces the default card shadow", () => {
    expect(styleClass({ shadow: "none" })).toContain("layout-shadow-none");
    expect(styleClass({ shadow: "large" })).toContain("layout-shadow-large");
    const globals = readFileSync(join("src", "styles", "globals.css"), "utf8").replaceAll("\r\n", "\n");
    // The card, also inside the block's own fold.
    expect(globals).toMatch(/:is\(\.layout-shadow-small, \.layout-shadow-large, \.layout-shadow-none\) > :is\(\.panel, \.dashboard-card, section\),\n:is\(\.layout-shadow-small, \.layout-shadow-large, \.layout-shadow-none\) > \.organizer-fold > \.organizer-fold__body > :is\(\.panel, \.dashboard-card, section\) \{ box-shadow: none; \}/);
  });
});
