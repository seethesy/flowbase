// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { copyUsages } from "../../scripts/live-edit-keys.mjs";
import { crmNameSchema, DEFAULT_CRM_NAME, STATIC_CRM_NAME, withCrmName } from "../../shared/crm-name";
import { changeEntrySchema } from "../../shared/changelog";
import { companyProfileInputSchema, companyProfileSchema, defaultCompanyProfile } from "../../shared/settings";

// The CRM is called what Company settings says, so no text a person can see
// writes a name out: wording uses {crmName}, other code asks for the current
// name (shared/crm-name.ts). Every string, template and JSX text of the app, the
// Worker and what they share is read here; comments aren't.

const written = /\bFlowbase\b|\bAce CRM\b/;
// Names inside a web address are part of the address.
const withoutAddresses = (text: string) => text.replace(/\b(?:https?:\/\/|www\.)\S+/g, "");

type Found = { where: string; text: string };
function namesIn(path: string, source: string): Found[] {
  // Reading a file's strings is slow, and most files don't have the name at all.
  if (!written.test(source)) return [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Found[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)
      || ts.isRegularExpressionLiteral(node))
      if (written.test(withoutAddresses(node.text)))
        found.push({ where: `${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`, text: node.text.trim() });
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}
const filesIn = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? filesIn(join(folder, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(folder, entry.name)] : []);

// The few strings that name it on purpose, each with why.
const allowed: { file: string; text: string; why: string }[] = [
  { file: "shared/crm-name.ts", text: DEFAULT_CRM_NAME, why: "the name a new database starts with" },
  { file: "shared/crm-name.ts", text: STATIC_CRM_NAME, why: "the name in the static files, shown when the name can't be read" },
  { file: "shared/settings.ts", text: "Flowbase Catering & Events", why: "the sample company name a new database starts with" },
  { file: "shared/changelog.ts", text: "/\\b(?:Flowbase|Ace CRM)\\b/i", why: "refuses the name in What's new" },
  { file: "worker/records/events/calendar-feed.ts", text: "PRODID:-//Flowbase//Calendar feed//EN", why: "the feed's program id, which calendar apps don't show" },
  { file: "worker/ingest/sources.ts", text: "X-Flowbase-Token", why: "a request header" },
  { file: "shared/realtime.ts", text: "X-Flowbase-Client", why: "a request header" },
  { file: "src/features/documents/render/fonts.ts", text: "Flowbase Playfair Display", why: "a font's name in the browser" },
];

describe("the name written out", () => {
  it("is in no visible string outside the allowlist", () => {
    const found = ["src", "worker", "shared"].flatMap(filesIn).flatMap((path) => namesIn(path, readFileSync(path, "utf8")));
    const extra = found.filter((one) => !allowed.some((entry) => one.where.startsWith(`${entry.file}:`) && one.text === entry.text));
    expect(extra.map((one) => `${one.where} "${one.text}"`), "write {crmName} in wording, or use useCrmName or loadCrmName").toEqual([]);
    // An entry that is gone comes off the list.
    expect(allowed.filter((entry) => !found.some((one) => one.where.startsWith(`${entry.file}:`) && one.text === entry.text))).toEqual([]);
  });

  it("is found wherever it is added to a string, and only there", () => {
    const names = (source: string) => namesIn("src/sample.tsx", source).length;
    expect(names('const a = <T id="x.y">Open Flowbase</T>;')).toBe(1);
    expect(names('const a = <T id="x.y">{"Open {count} in Flowbase"}</T>;')).toBe(1);
    expect(names("const a = <input placeholder=\"Search Ace CRM\" />;")).toBe(1);
    expect(names("const a = `Open ${name} in Flowbase today`;")).toBe(1);
    expect(names("const a = `Flowbase: ${name}`;")).toBe(1);
    expect(names('throw new ApiError(400, "BAD", "Flowbase can\'t do that.");')).toBe(1);
    expect(names('// Flowbase\nconst key = "flowbase.sidebar"; /* Ace CRM */ const flowbaseEventId = 1;')).toBe(0);
    expect(names('const a = "https://github.com/example/Flowbase/blob/main/README.md";')).toBe(0);
  });

  it("is in no built-in wording in any case", () => {
    expect(copyUsages(".").filter((usage) => /\bflowbase\b|\bace crm\b/i.test(usage.text)).map((usage) => `${usage.where} "${usage.text}"`)).toEqual([]);
  });

  it("is refused in What's new, where {crmName} is the only placeholder", () => {
    const entry = (text: string) => changeEntrySchema.safeParse({ kind: "New", text, area: "Other" });
    expect(entry("{crmName} opens faster.").success).toBe(true);
    expect(entry("Flowbase opens faster.").error?.issues[0].message).toBe("Write {crmName} for the app's name.");
    expect(entry("{count} pages open faster.").success).toBe(false);
  });
});

describe("the CRM Name setting", () => {
  it("is 1 to 40 characters on one line, trimmed", () => {
    expect(crmNameSchema.parse("  Harbor CRM ")).toBe("Harbor CRM");
    expect(crmNameSchema.parse("x".repeat(40))).toHaveLength(40);
    const message = (name: string) => crmNameSchema.safeParse(name).error?.issues[0].message;
    expect(message("   ")).toBe("Enter the CRM name.");
    expect(message("x".repeat(41))).toBe("Use 40 characters or fewer for the CRM name.");
    for (const name of ["Harbor\nCRM", "Harbor\r\nBcc: x@example.com", "Harbor\u2028CRM", "Harbor\u0007"])
      expect(message(name), JSON.stringify(name)).toBe("Keep the CRM name on one line.");
  });

  it("starts as Flowbase, apart from the company's name, and a save that leaves it out says so", () => {
    expect(defaultCompanyProfile.crmName).toBe("Flowbase");
    expect(companyProfileSchema.parse({ name: "Example Catering" })).toMatchObject({ name: "Example Catering", crmName: "Flowbase" });
    expect(companyProfileInputSchema.parse({ name: "Example Catering" }).crmName).toBeUndefined();
  });

  it("goes into a text as it is, even with characters that mean something elsewhere", () => {
    expect(withCrmName("Open {crmName}. {crmName} is open.", "$& {crmName}")).toBe("Open $& {crmName}. $& {crmName} is open.");
  });
});
