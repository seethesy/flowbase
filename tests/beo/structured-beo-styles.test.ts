import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// FLOW-844 AC3: the BEO editor uses the proposal editor's shared styles
// (editor-chrome.css) and its own stylesheet keeps no copy of them, so a change
// to a shared style shows in both editors.

const chromeCss = readFileSync("src/features/sales/structured-editor/editor-chrome.css", "utf8");
const beoCss = readFileSync("src/features/beo/structured-beo.css", "utf8");
const beoEditor = readFileSync("src/features/beo/structured-beo-editor.tsx", "utf8");
const proposalEditor = readFileSync("src/features/sales/structured-editor/structured-editor.tsx", "utf8");
const chromeSource = readFileSync("src/features/sales/structured-editor/editor-chrome.tsx", "utf8");

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const selectorsOf = (css: string) =>
  [...stripComments(css).matchAll(/([^{}]+)\{[^{}]*\}/g)]
    .map((rule) => rule[1].trim())
    .filter((selector) => !selector.startsWith("@"))
    .flatMap((selector) => selector.split(",").map((part) => part.trim()));
// The element a selector styles is its last compound selector (what is inside
// :has() or :not() does not count).
const subjectOf = (selector: string) =>
  selector.replace(/\([^()]*\)/g, "()").split(/\s+|\s*[>+~]\s*/).filter(Boolean).at(-1) ?? "";
const firstClass = (compound: string) => /^\.([\w-]+)/.exec(compound)?.[1];

// The editor chrome's own classes (doc-…, structured-…); the app-wide ones it
// also names (.btn, .pill) are not its own.
const sharedClasses = new Set([...stripComments(chromeCss).matchAll(/\.((?:doc|structured)-[\w-]+)/g)].map((match) => match[1]));

describe("the BEO editor's styles (FLOW-844 AC3)", () => {
  it("both editors draw their cards, chips and header with the shared components", () => {
    for (const source of [beoEditor, proposalEditor]) {
      expect(source).toMatch(/from "\.\.?\/(sales\/structured-editor\/)?editor-chrome"/);
      expect(source).toContain("EditorCard");
      expect(source).toContain("EditorToolbar");
    }
  });

  it("the BEO stylesheet restyles none of the shared elements", () => {
    const copies = selectorsOf(beoCss).filter((selector) => {
      const subject = firstClass(subjectOf(selector));
      return subject !== undefined && sharedClasses.has(subject);
    });
    expect(copies).toEqual([]);
  });

  it("the BEO stylesheet repeats no shared selector and draws no kind bar or kind colour of its own", () => {
    const shared = new Set(selectorsOf(chromeCss));
    expect(selectorsOf(beoCss).filter((selector) => shared.has(selector))).toEqual([]);
    expect(beoCss).not.toMatch(/--kind-color|inset\s+4px/);
  });

  // FLOW-847 AC6: on a phone both editors use the one header, chip row and
  // bottom bar, defined (and styled) only in the shared chrome.
  it("on a phone both editors use the shared header, section chips, bottom bar and line sheet", () => {
    for (const name of ["PhoneHeader", "PhoneChips", "PhoneBar", "RowSheet", "SheetActions"])
      expect(chromeSource).toMatch(new RegExp(`export function ${name}\\b`));
    for (const source of [beoEditor, proposalEditor]) {
      for (const name of ["PhoneHeader", "PhoneChips", "PhoneBar"]) expect(source).toContain(`<${name} `);
      expect(source).not.toMatch(/function Phone(Header|Chips|Bar)\b/);
    }
    expect(beoEditor).toContain("<RowSheet ");
    expect(beoCss).not.toMatch(/doc-phone-|doc-sheet-|drawer-sheet/);
  });
});
