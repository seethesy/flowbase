import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// The repo's ESLint config refuses the browser's confirm()
// (use confirmDialog), a raw z-index in a stylesheet (use a
// --z-* token) and a box measured inside expect.poll in a browser test.
// Rules: eslint.config.js, scripts/eslint-z-index.mjs.

const eslint = new ESLint({ cwd: process.cwd() });
const rulesHit = async (code: string, filePath: string) =>
  (await eslint.lintText(code, { filePath }))[0].messages.flatMap((message) => (message.ruleId ? [message.ruleId] : []));

describe("lint rules", () => {
  it("fails on window.confirm( and a bare confirm( in app code", async () => {
    expect(await rulesHit('export const ask = () => window.confirm("Delete?");\n', "src/features/fixture/ask.ts")).toContain("no-restricted-properties");
    expect(await rulesHit('export const ask = () => confirm("Delete?");\n', "src/features/fixture/ask.ts")).toContain("no-restricted-globals");
  });

  it("fails on z-index: 50 in a component stylesheet, not on a token or in tokens.css", async () => {
    expect(await rulesHit(".menu { z-index: 50; }\n", "src/features/fixture/menu.css")).toEqual(["flowbase/no-raw-z-index"]);
    expect(await rulesHit(".menu { z-index: var(--z-popover); }\n.under { z-index: auto; }\n", "src/features/fixture/menu.css")).toEqual([]);
    expect(await rulesHit(":root { --z-popover: 50; }\n.x { z-index: 50; }\n", "src/styles/tokens.css")).toEqual([]);
  });

  // A new hard-coded colour outside tokens.css fails the lint.
  it("fails on color: #123456 in a component stylesheet, not on a token, in tokens.css, in print rules or a document renderer", async () => {
    const file = "src/features/fixture/card.css";
    expect(await rulesHit(".card { color: #123456; }\n", file)).toEqual(["flowbase-colors/no-raw-color"]);
    for (const value of ["rgb(0 0 0 / 12%)", "rgba(1, 2, 3, 0.5)", "hsl(120 50% 50%)", "white", "0 2px 8px #0002"])
      expect(await rulesHit(`.card { box-shadow: ${value}; }\n`, file), value).toEqual(["flowbase-colors/no-raw-color"]);
    expect(await rulesHit(".card { --card-bg: #fff; }\n", file)).toEqual(["flowbase-colors/no-raw-color"]);
    expect(await rulesHit(".card { color: var(--text); background: var(--surface, var(--soft)); border-color: transparent; }\n.x { color: currentColor; content: \"#fff white\"; }\n", file)).toEqual([]);
    expect(await rulesHit(".card { background: var(--picker-white); grid-area: blue-sidebar; }\n", file)).toEqual([]);
    expect(await rulesHit("@media print { .card { color: #000; } }\n@page { @bottom-right { color: #666; } }\n", file)).toEqual([]);
    expect(await rulesHit(":root { --text: #123456; }\n", "src/styles/tokens.css")).toEqual([]);
    expect(await rulesHit(".page { color: #123456; }\n", "src/features/documents/render/fixture.css")).toEqual([]);
  });

  // `expect.poll` ends at the first error, and an element has no box while it
  // is redrawn.
  it("fails on a box measured inside expect.poll in a browser test, not inside a retry or through boxOf", async () => {
    const file = "tests/e2e/fixture/layout.spec.ts";
    const spec = (body: string) => `import { test, expect } from "@playwright/test";\nimport { boxOf } from "../box";\ntest("stacks", async ({ page }) => {\n  const [mine, other] = [page.locator(".mine"), page.locator(".other")];\n  void boxOf;\n${body}\n});\n`;
    expect(await rulesHit(spec("  await expect.poll(async () => (await other.boundingBox())!.y > (await mine.boundingBox())!.y + 20).toBe(true);"), file))
      .toEqual(["no-restricted-syntax", "no-restricted-syntax"]);
    expect(await rulesHit(spec("  await expect(async () => {\n    const [top, bottom] = [(await mine.boundingBox())!, (await other.boundingBox())!];\n    expect(bottom.y).toBeGreaterThan(top.y + 20);\n  }).toPass({ timeout: 5_000 });"), file)).toEqual([]);
    expect(await rulesHit(spec("  await expect.poll(async () => (await boxOf(other)).y - (await boxOf(mine)).y).toBeGreaterThan(20);"), file)).toEqual([]);
  });

  it("fails on a colour literal in a component's inline style", async () => {
    const file = "src/features/fixture/badge.tsx";
    expect(await rulesHit('export const B = () => <b style={{ color: "#123456" }}>x</b>;\n', file)).toContain("flowbase-colors/no-inline-color");
    expect(await rulesHit('export const B = () => <b style={{ background: "var(--surface)", width: 2 }}>x</b>;\n', file)).not.toContain("flowbase-colors/no-inline-color");
  });
});
