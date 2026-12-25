import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { triageJobs } from "../../scripts/ci-failures.mjs";
import { FULL_SHARDS, listSpecs, readMap } from "../../scripts/select-e2e.mjs";
import { plan, summary } from "../../scripts/select-tests.mjs";

// The lane: a pull request's own spec files, in a CI job of their own.
const specs = listSpecs();
const run = (tier: "full" | "affected" | "merge-sync", changed: string[]) =>
  plan({ tier, changed, map: readMap(), specs, tests: [], exists: () => true });

describe("what the lane runs", () => {
  it("takes exactly the spec files a pull request adds or changes, and the summary lists them", () => {
    const own = [specs[3], specs[0]];
    const result = run("affected", ["src/features/kitchen/kitchen-screen.tsx", "tests/e2e/dropdown.ts", "tests/e2e/core/deleted.spec.ts", ...own]);
    expect(result.lane.specs).toEqual([specs[0], specs[3]]);
    for (const spec of own) expect(summary(result)).toContain(`  - \`${spec}\``);
  });

  it("runs 1 to 10 files three times and 11 to 30 once", () => {
    const passes = (count: number) => run("affected", specs.slice(0, count)).lane.passes;
    expect([1, 10, 11, 30].map(passes)).toEqual([3, 3, 1, 1]);
  });

  it("is left out without a changed spec file, with more than 30, for a merge-only push and for a full run", () => {
    const none = { specs: [], passes: 0 };
    expect(run("affected", ["tests/e2e/fixtures.ts"]).lane).toMatchObject(none);
    const many = run("affected", specs.slice(0, 31));
    expect(many.lane).toMatchObject(none);
    expect(summary(many)).toContain("Lane: none, 31 spec files changed and it takes 30 at most");
    expect(run("merge-sync", [specs[0]]).lane).toMatchObject(none);
    expect(run("full", []).lane).toMatchObject(none);
  });

  it("takes its machine from the full suite's shards, which still run every file", () => {
    const shards = (changed: string[]) => run("affected", ["playwright.config.ts", ...changed]).e2e.shards;
    expect(shards([])).toHaveLength(FULL_SHARDS);
    expect(shards([specs[0]])).toHaveLength(FULL_SHARDS - 1);
    expect(shards([specs[0]]).flatMap((shard) => shard.specs.split(" ")).sort()).toEqual(specs);
  });
});

// scripts/e2e-ci.mjs with a stand-in for Playwright, which notes its arguments,
// writes the record the reporter would, and fails in the pass it is told to.
describe("the lane's passes", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const lane = (passes: number, failsIn?: "first" | "repeat") => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-lane-"));
    dirs.push(dir);
    mkdirSync(join(dir, "node_modules/@playwright/test"), { recursive: true });
    mkdirSync(join(dir, "e2e-timings"));
    writeFileSync(join(dir, "node_modules/@playwright/test/cli.js"), `
      const { appendFileSync, writeFileSync } = require("node:fs");
      const args = process.argv.slice(3);
      const failed = process.env.FAILS_IN === (args.some((arg) => arg.startsWith("--repeat-each")) ? "repeat" : "first");
      appendFileSync("calls", args.join(" ") + "\\n");
      const test = { title: "saves the count", line: 12, error: "Error: not visible", outcome: failed ? "failed" : "passed" };
      writeFileSync("e2e-timings/shard-" + process.env.E2E_SHARD + ".json", JSON.stringify({ version: 1, files: [{ spec: "tests/e2e/a.spec.ts", tests: [test, test] }] }));
      process.exit(failed ? 1 : 0);
    `);
    let output: string;
    let ok = true;
    try {
      output = execFileSync(process.execPath, [resolve("scripts/e2e-ci.mjs"), "tests/e2e/a.spec.ts"], {
        cwd: dir, encoding: "utf8",
        env: { ...process.env, E2E_SHARD: "lane", E2E_LANE_PASSES: String(passes), FAILS_IN: failsIn ?? "", GITHUB_OUTPUT: "", GITHUB_STEP_SUMMARY: join(dir, "summary") },
      });
    } catch (error) {
      ok = false;
      output = (error as { stdout: string }).stdout;
    }
    return { ok, output, calls: readFileSync(join(dir, "calls"), "utf8").trim().split("\n") };
  };
  const strict = "tests/e2e/a.spec.ts --retries=0 --max-failures=0";

  it("runs the files once, then the repeats, and retries nothing", () => {
    expect(lane(3)).toMatchObject({ ok: true, calls: [strict, `${strict} --repeat-each=2`] });
    expect(lane(1)).toMatchObject({ ok: true, calls: [strict] });
  });

  it("ends after a failed first pass and names the test", () => {
    const result = lane(3, "first");
    expect(result).toMatchObject({ ok: false, calls: [strict] });
    expect(result.output).toContain("::error title=The lane failed in its first pass::Failed: tests/e2e/a.spec.ts:12 › saves the count.");
  });

  it("fails when a test that passed fails in a repeat", () => {
    const result = lane(3, "repeat");
    expect(result.ok).toBe(false);
    expect(result.output).toContain("The lane failed in a repeat (these tests are unsteady)::Passed in the first pass and failed when run again: tests/e2e/a.spec.ts:12 › saves the count.");
  });
});

it("a failed lane comes first in the list of a run's failures", () => {
  const failed = (name: string) => ({ name, conclusion: "failure" });
  const annotationsOf = () => [{ annotation_level: "failure", path: "tests/e2e/a.spec.ts", start_line: 12, message: "Error: not visible" }];
  expect(triageJobs([failed("e2e (3)"), failed("lane")] as never, { annotationsOf } as never).map((job) => job.name)).toEqual(["lane", "e2e (3)"]);
});
