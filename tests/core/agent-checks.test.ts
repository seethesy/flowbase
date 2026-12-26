import { describe, expect, it } from "vitest";
import { describeAnnotation, failuresFrom, format, logErrors } from "../../scripts/ci-failures.mjs";
import { listSpecs } from "../../scripts/e2e-shards.mjs";
import { SMOKE } from "../../scripts/select-e2e.mjs";
import { clip, readTests, relatedTests, verifyChecks } from "../../scripts/verify.mjs";
import { database, failures, localSelection } from "../../scripts/verify-e2e.mjs";
import { isPush } from "../../scripts/verify-hook.mjs";

// The pre-push checks agents run, and
// the CI triage summary.
const specs = listSpecs();
const tests = readTests();
const checksFor = (changed: string[]) => verifyChecks(changed, { tests, exists: () => true });
const names = (changed: string[]) => checksFor(changed).checks.map((check) => check.name);
const vitestArgs = (changed: string[]) =>
  checksFor(changed).checks.filter((check) => check.phase === 2).flatMap((check) => check.args);

describe("npm run verify", () => {
  it("runs both typechecks, the typed lint, ESLint on the changed files, docs links, the repo index, the FLOW key check, the loading-line check, the import circle check, the migration order check and the manifest check", () => {
    const { checks } = checksFor(["src/features/tasks/task-form.tsx", "README.md"]);
    expect(checks.map((check) => check.name)).toEqual([
      "typecheck",
      "typecheck:worker",
      "typed lint",
      "eslint (1 file)",
      "docs links",
      "repo index",
      "FLOW keys",
      "loading lines",
      "import circles",
      "migration order",
      "live-edit keys manifest",
      expect.stringMatching(/^Vitest frontend \(related to \d+ files\)$/),
      "Vitest Worker (related)",
    ]);
    expect(checks.find((check) => check.name.startsWith("eslint"))?.args).toContain("src/features/tasks/task-form.tsx");
    expect(checks.find((check) => check.name === "live-edit keys manifest")?.args).toEqual(["scripts/live-edit-keys.mjs", "--check"]);
  });

  it("a stylesheet change runs the source-scanning design-token test without naming it", () => {
    const args = vitestArgs(["src/features/beo/beo-list.css"]);
    expect(args).toContain("tests/core/design-tokens.test.ts");
    expect(names(["src/features/beo/beo-list.css"])).toContain("eslint (1 file)");
  });

  it("a wording change checks the live-edit manifest and runs its tests", () => {
    expect(names(["src/features/tasks/task-form.tsx"])).toContain("live-edit keys manifest");
    expect(vitestArgs(["src/features/tasks/task-form.tsx"])).toContain("tests/settings/live-edit-keys.test.ts");
  });

  it("runs the related files, and both suites in full for shared test config", () => {
    expect(vitestArgs(["src/features/tasks/task-form.tsx"]).slice(0, 4)).toEqual(["vitest", "related", "--run", "--passWithNoTests"]);
    expect(names(["package.json"])).toEqual(expect.arrayContaining(["Vitest frontend (full: shared test config changed)", "Vitest Worker (full)"]));
    expect(vitestArgs(["package.json"])).toEqual(["vitest", "run", "vitest", "run", "--config", "vitest.worker.config.ts"]);
  });

  it("a docs-only branch skips Vitest, the typechecks and both linters, as CI skips its tests", () => {
    const { checks, skipped } = checksFor(["docs/development.md", "README.md"]);
    expect(checks.map((check) => check.name)).toEqual(["docs links", "repo index", "FLOW keys"]);
    expect(skipped).toEqual(["typechecks and lint: docs only", "Vitest: docs only, as in CI"]);
  });

  it("no changes run nothing", () => {
    expect(checksFor([]).checks).toEqual([]);
  });

  it("clips long output to its start and end", () => {
    const text = Array.from({ length: 200 }, (_, i) => `row ${i}`).join("\n");
    const clipped = clip(text, 10).split("\n");
    expect(clipped).toHaveLength(11);
    expect(clipped[0]).toBe("row 0");
    expect(clipped[6]).toBe("… 190 lines cut …");
    expect(clipped.at(-1)).toBe("row 199");
  });
});

describe("pre-push hook", () => {
  it("catches git push in its usual forms", () => {
    for (const command of [
      "git push -u origin claude/FLOW-1-x",
      "cd /repo && git push",
      "git -C /home/user/flowbase -c push.negotiate=true push -u origin b",
      "git merge origin/main && git push origin b",
      "GIT_TRACE=1 git push",
    ])
      expect(isPush(command), command).toBe(true);
  });

  it("leaves other commands and branch deletes alone", () => {
    for (const command of ["git status", "git pushd", "echo git push", "npm run verify", "git push origin --delete old", "git push origin :old", undefined])
      expect(isPush(command), String(command)).toBe(false);
  });
});

describe("tests vitest related cannot find", () => {
  const fake = [
    { path: "tests/a.test.ts", source: 'import { x } from "../src/a";' },
    { path: "tests/fixture.test.ts", source: 'readFileSync("tests/fixtures/menu.csv")' },
    { path: "tests/scan.test.ts", source: 'readdirSync("src")' },
    { path: "tests/git.test.ts", source: 'execFileSync("git", ["ls-files"])' },
  ];
  it("adds changed tests, tests naming a changed file, and tree scans", () => {
    expect(relatedTests(["tests/fixtures/menu.csv"], fake)).toEqual(["tests/fixture.test.ts", "tests/git.test.ts", "tests/scan.test.ts"]);
    expect(relatedTests(["tests/a.test.ts"], fake)).toEqual(["tests/a.test.ts", "tests/git.test.ts", "tests/scan.test.ts"]);
  });
  it("adds nothing for docs-only changes", () => {
    expect(relatedTests(["docs/x.md"], fake)).toEqual([]);
  });
  it("finds the repo's own tree-scanning guards", () => {
    const related = relatedTests(["src/features/kitchen/kitchen-screen.tsx"], tests);
    expect(related).toContain("tests/core/select-e2e.test.ts");
    expect(related).toContain("tests/settings/page-layout-coverage.test.ts");
  });
});

describe("npm run verify:e2e", () => {
  it("runs the smoke specs and the spec files the branch changes, nothing else", () => {
    const spec = specs.find((path) => path.startsWith("tests/e2e/tasks/"))!;
    expect(localSelection(["src/features/tasks/task-form.tsx", "tests/e2e/core/deleted.spec.ts", spec], specs)).toEqual([...SMOKE, spec].sort());
    expect(localSelection(["src/app/app-shell.tsx"], specs)).toEqual([...SMOKE].sort());
  });

  it("runs nothing for docs and unit tests", () => {
    expect(localSelection(["docs/development.md", "tests/core/units.test.ts"], specs)).toEqual([]);
  });

  it("stops with the start-Postgres message when there is no database", async () => {
    const none = await database({});
    expect(none.ok).toBe(false);
    expect(none).toMatchObject({ message: expect.stringMatching(/DATABASE_URL is not set[\s\S]*brew services start postgresql@17/) });
    const closed = await database({ DATABASE_URL: "postgres://flowbase:flowbase@127.0.0.1:1/flowbase_ci" });
    expect(closed.ok).toBe(false);
    expect(closed).toMatchObject({ message: expect.stringMatching(/not reachable at DATABASE_URL \(127\.0\.0\.1:1\)/) });
  });

  it("keeps only the failure part of Playwright's output", () => {
    const output = ["Running 3 tests", "  ✓ ok", "  ✘ broken", "", "  1) [desktop] › tests/e2e/a.spec.ts:3:1 › broken", "    Error: nope", "", "  1 failed", "  2 passed"].join("\n");
    expect(failures(output).split("\n")[0]).toBe("  1) [desktop] › tests/e2e/a.spec.ts:3:1 › broken");
  });
});

describe("ci-triage summary", () => {
  const playwright = (retry: string) => ({
    path: "tests/e2e/tasks/board.spec.ts",
    start_line: 11,
    annotation_level: "failure",
    title: "[desktop] › tests/e2e/tasks/board.spec.ts:10:3 › moves a ca",
    message: `  2) [desktop] › tests/e2e/tasks/board.spec.ts:10:3 › moves a card between lanes\n\n${retry}    Error: expect(received).toBe(expected) // Object.is equality\n\n    Expected: 0\n    Received: 5\n\n       9 | for (const n of [1])\n`,
  });

  it("gives one entry per test with file:line, the full name and the error", () => {
    const list = failuresFrom([
      playwright(""),
      playwright("    Retry #1 ──────────\n"),
      { path: ".github", start_line: 2, annotation_level: "failure", title: "", message: "Process completed with exit code 1." },
      { path: ".github", start_line: 2, annotation_level: "warning", title: "", message: "Node.js 20 is deprecated." },
      { path: "src/a.ts", start_line: 6, annotation_level: "failure", title: "", message: "Type 'string' is not assignable to type 'number'." },
    ]);
    expect(list).toEqual([
      {
        where: "tests/e2e/tasks/board.spec.ts:11",
        test: "[desktop] › tests/e2e/tasks/board.spec.ts:10:3 › moves a card between lanes",
        error: "Error: expect(received).toBe(expected) // Object.is equality — Expected: 0 — Received: 5",
      },
      { where: "src/a.ts:6", test: "", error: "Type 'string' is not assignable to type 'number'." },
    ]);
  });

  it("reads a Vitest failure", () => {
    expect(
      describeAnnotation({
        path: "tests/db/core/seed.test.ts",
        start_line: 70,
        annotation_level: "failure",
        title: "tests/db/core/seed.test.ts > seeds counts",
        message: "AssertionError: expected [] to deeply equal [ 'A' ]\n\n ❯ tests/db/core/seed.test.ts:70:48\n",
      }),
    ).toEqual({ where: "tests/db/core/seed.test.ts:70", test: "tests/db/core/seed.test.ts > seeds counts", error: "AssertionError: expected [] to deeply equal [ 'A' ]" });
  });

  it("falls back to a log's error lines, without timestamps", () => {
    const log = ["2026-12-04T17:30:01.1Z Run npm ci", "2026-12-04T17:30:02.2Z ##[error]Cannot find module 'x'", "2026-12-04T17:30:03.3Z ##[error]Process completed with exit code 1."].join("\n");
    expect(logErrors(log)).toEqual(["Cannot find module 'x'"]);
  });

  it("formats jobs as a short list", () => {
    expect(format([])).toBe("No failed jobs.");
    expect(format([{ name: "e2e (2)", step: "Playwright", failures: [{ where: "a.spec.ts:3", test: "t", error: "Error: x" }] }])).toBe(
      "e2e (2) (step: Playwright)\n- a.spec.ts:3 t\n    Error: x",
    );
  });
});
