import { describe, expect, it } from "vitest";
import { changesSummary, testChanges } from "../../scripts/test-changes.mjs";

// What CI's run summary says a pull request takes away from the checks
// (scripts/test-changes.mjs), read from the changed lines of its diff.

const DIFF = [
  "diff --git a/tests/core/sums.test.ts b/tests/core/sums.test.ts",
  "--- a/tests/core/sums.test.ts",
  "+++ b/tests/core/sums.test.ts",
  "@@ -4,3 +3,0 @@ describe(\"sums\", () => {",
  "-  it(\"adds two numbers\", () => {",
  "-    expect(add(1, 2)).toBe(3);",
  "-  });",
  "@@ -12 +9 @@",
  "-  it(\"rounds half up\", () => {",
  "+  it(\"rounds a half up\", () => {",
  "diff --git a/tests/e2e/home/home.spec.ts b/tests/e2e/home/home.spec.ts",
  "--- a/tests/e2e/home/home.spec.ts",
  "+++ b/tests/e2e/home/home.spec.ts",
  "@@ -20,0 +21 @@",
  "+test.skip(\"shows the week's events\", async ({ page }) => {",
  "@@ -30 +31 @@",
  "-  test(\"opens a lead\", async ({ page }) => {",
  "+    test(\"opens a lead\", async ({ page }) => {",
  "diff --git a/src/app/shell.tsx b/src/app/shell.tsx",
  "--- a/src/app/shell.tsx",
  "+++ b/src/app/shell.tsx",
  "@@ -7,0 +8 @@",
  "+    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once",
  "",
].join("\n");

describe("what a pull request takes away from the checks", () => {
  it("lists a deleted test, a new test.skip and a new disable comment with file and name, and counts a rename as one removed and one added", () => {
    const found = testChanges(DIFF);
    expect(found.removedTests.map((one) => [one.file, one.name])).toEqual([
      ["tests/core/sums.test.ts", "adds two numbers"],
      ["tests/core/sums.test.ts", "rounds half up"],
    ]);
    // The renamed test and the skipped one; the test that was only indented is neither.
    expect(found.addedTests).toBe(2);
    expect(found.marked.map((one) => [one.file, one.line])).toEqual([["tests/e2e/home/home.spec.ts", 21]]);
    expect(found.disabled.map((one) => [one.file, one.line])).toEqual([["src/app/shell.tsx", 8]]);
    const text = changesSummary(found);
    for (const part of [
      "Tests removed: 2 (2 tests added)",
      "`tests/core/sums.test.ts`: `adds two numbers`",
      "`tests/e2e/home/home.spec.ts:21`: `test.skip(\"shows the week's events\", async ({ page }) => {`",
      "`src/app/shell.tsx:8`: `// eslint-disable-next-line react-hooks/exhaustive-deps -- runs once`",
    ]) expect(text).toContain(part);
  });

  it("says so in one line when there is nothing to list", () => {
    const text = changesSummary(testChanges('--- a/tests/core/sums.test.ts\n+++ b/tests/core/sums.test.ts\n@@ -3,0 +4,3 @@\n+  it("adds three numbers", () => {\n+    expect(add(1, 2, 3)).toBe(6);\n+  });\n'));
    expect(text).toBe("**Tests and checks taken away:** none. No test removed or newly skipped, no disable comment added (1 test added).");
  });
});
