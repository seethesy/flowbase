import { describe, expect, it } from "vitest";
import { checkFiles, findKeys, isAllowedPath } from "../../scripts/check-tracking-keys.mjs";

// `npm run verify` and CI's static job fail when code, docs or skills cite a
// FLOW issue key; keys stay in branches, commits, PRs and Linear.
describe("FLOW key check", () => {
  it("finds a key in a comment, a test name or a doc, with its line", () => {
    expect(findKeys("const a = 1;\n// Added for FLOW-482\nit(\"FLOW-77 saves\", () => {});")).toEqual([
      { line: 2, key: "FLOW-482" },
      { line: 3, key: "FLOW-77" },
    ]);
  });

  it("allows the placeholder keys that show the key format", () => {
    expect(findKeys("Branch `claude/FLOW-12-slug`, PR `FLOW-12, FLOW-13: summary`, Closes FLOW-123, follow-up FLOW-130.")).toEqual([]);
  });

  it("does not take a longer key for a placeholder", () => {
    expect(findKeys("FLOW-1234 and FLOW-120")).toEqual([
      { line: 1, key: "FLOW-1234" },
      { line: 1, key: "FLOW-120" },
    ]);
  });

  it("skips migrations, changelog entries and the code that reads keys", () => {
    expect(isAllowedPath("drizzle/0142_leads.sql")).toBe(true);
    expect(isAllowedPath("changelog/unreleased/staffing-picker.json")).toBe(true);
    expect(isAllowedPath("shared/changelog.ts")).toBe(true);
    expect(isAllowedPath("shared/changelog.json")).toBe(true);
    expect(isAllowedPath("shared/changelog-view.ts")).toBe(false);
    expect(isAllowedPath("docs/features/leads.md")).toBe(false);
  });

  it("reports every key outside the allowed paths as file:line key", () => {
    const files: Record<string, string> = {
      "src/app.tsx": "// FLOW-501: show the banner\nexport {};",
      "drizzle/0001_init.sql": "-- FLOW-2",
      "docs/agents-workflow.md": "Commit message: `FLOW-123: <summary>`",
      "public/logo.png": "FLOW-9",
    };
    expect(checkFiles(Object.keys(files), (file) => files[file])).toEqual(["src/app.tsx:1 FLOW-501"]);
  });
});
