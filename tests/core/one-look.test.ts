import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Buttons, pills, badges, status bubbles and cards have one look,
// set by the shared styles (src/styles/globals.css, src/styles/tokens.css and
// src/components). No other stylesheet sets a background or a border on them;
// a feature may set only the colors a pill or status says (--pill-bg/-fg,
// --status-bg/-fg). Rules about what is inside one (a card's table) are fine.

const shared = [join("src", "styles", "globals.css"), join("src", "styles", "tokens.css")];
const isShared = (file: string) => shared.includes(file) || file.startsWith(join("src", "components") + "/");

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? cssFiles(path) : name.endsWith(".css") ? [path] : [];
  });
}

// The element a selector part styles is its last compound selector.
const subjectOf = (part: string) => part.trim().split(/\s+|\s*[>+~]\s*/).filter(Boolean).at(-1) ?? "";
const element = /\.(btn|pill|status-pill|badge|panel|dashboard-card|kpi-card)(?![\w-])/;
const look = /(^|;)\s*(background(-color|-image)?|border(-(top|right|bottom|left|width|color|style))?(-(width|color|style))?)\s*:/;

export function oneLookProblems(file: string, css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const problems: string[] = [];
  for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const [selector, body] = [rule[1].trim(), rule[2]];
    if (selector.startsWith("@")) continue;
    const parts = selector.split(",").filter((part) => element.test(subjectOf(part)));
    if (parts.length && look.test(body)) problems.push(`${file}: ${parts.map((part) => part.trim()).join(", ")}`);
  }
  return problems;
}

describe("one look per element", () => {
  it("no stylesheet outside the shared ones sets a background or border on a button, pill, badge or card", () => {
    const problems = cssFiles("src").filter((file) => !isShared(file)).flatMap((file) => oneLookProblems(file, readFileSync(file, "utf8")));
    expect(problems).toEqual([]);
  });

  it("finds one, and lets a feature set a pill's colors or style what's inside a card", () => {
    expect(oneLookProblems("a.css", ".btn.task-drop { background: red; }")).toEqual(["a.css: .btn.task-drop"]);
    expect(oneLookProblems("a.css", ".x .badge.done { border: 1px solid; }")).toEqual(["a.css: .x .badge.done"]);
    expect(oneLookProblems("a.css", ".dashboard-card { border-bottom-color: red; }")).toEqual(["a.css: .dashboard-card"]);
    expect(oneLookProblems("a.css", ".kind--a { --pill-bg: red; }")).toEqual([]);
    expect(oneLookProblems("a.css", ".dashboard-card table { border-collapse: collapse; background: white; }")).toEqual([]);
    expect(oneLookProblems("a.css", ".panel { padding: 4px; }")).toEqual([]);
  });
});
