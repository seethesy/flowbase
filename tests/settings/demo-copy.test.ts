import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// No screen text left over from the prototype or written for
// developers: a ticket key, "simulated", "sample data" or "prototype". It reads
// every string and JSX text in src (code comments aren't text), so it covers
// <T> defaults, toasts and labels alike.
const banned = /\bFLOW-\d+|\bsimulated\b|\bsample data\b|\bprototype\b/i;

// Text that names a ticket on purpose, with the reason. Company settings › Connections
// (Admin only) links each service to its setup ticket.
const allowed: { file: string; property: string }[] = [
  { file: "src/features/settings/tabs/connections.tsx", property: "ticket" },
];

function demoText(file: string, source: string): string[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const isAllowed = (node: ts.Node) =>
    ts.isPropertyAssignment(node.parent) && ts.isIdentifier(node.parent.name) &&
    allowed.some((entry) => entry.file === file && entry.property === (node.parent as ts.PropertyAssignment).name.getText(sourceFile));
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
      || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const text = node.text;
      if (banned.test(text) && !isAllowed(node))
        found.push(`${file}:${sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1}: ${text.trim().slice(0, 100)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(path) ? [path.split("\\").join("/")] : [];
  });
}

describe("screen text has no prototype or developer leftovers", () => {
  it("no string or JSX text in src mentions a ticket key, simulated changes, sample data or the prototype", () => {
    const found = sourceFiles("src").flatMap((file) => demoText(file, readFileSync(file, "utf8")));
    expect(found).toEqual([]);
  });

  it("fails on a reintroduced ticket key or demo sentence, but not on a code comment", () => {
    const file = "src/features/example.tsx";
    expect(demoText(file, `export const A = () => <p><T id="a.b">Hide it from Admin (FLOW-123).</T></p>;`)).toHaveLength(1);
    expect(demoText(file, `export const B = () => <p>Changes are simulated and reset when you refresh.</p>;`)).toHaveLength(1);
    expect(demoText(file, "notify(`Moved to ${stage} · simulated.`);")).toHaveLength(1);
    expect(demoText(file, `<span>Dashboard contains sample data</span>`)).toHaveLength(1);
    expect(demoText(file, `// FLOW-123: why this code exists\nexport const C = 1;`)).toEqual([]);
    // The allowance is for that one file's setup-ticket links only.
    expect(demoText(file, `const s = { ticket: "FLOW-628" };`)).toHaveLength(1);
    expect(demoText("src/features/settings/tabs/connections.tsx", `const s = { ticket: "FLOW-628" };`)).toEqual([]);
  });
});
