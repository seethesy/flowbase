import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readManifest } from "../../scripts/e2e-shards.mjs";
import { globToRegExp, listSpecs, readMap } from "../../scripts/select-e2e.mjs";
import {
  chooseTier, dbShards, mergeOnlyPush, plan, readTests, relatedTests, summary, vitestPlan,
} from "../../scripts/select-tests.mjs";

// Full suite on main, affected tests on PR pushes, essentials on
// pushes that only merge `main` in.
const map = readMap();
const specs = listSpecs();
const manifest = readManifest();
const tests = readTests();
const smoke = specs.filter((spec) => map.smoke.some((glob) => globToRegExp(glob).test(spec)));
const run = (tier: "full" | "affected" | "merge-sync", changed: string[]) =>
  plan({ tier, changed, map, specs, manifest, tests, exists: () => true });

describe("tier", () => {
  it("runs the full suite on a push to main and on a manual run", () => {
    expect(chooseTier({ event: "push", mergeSync: null, prevOk: false })).toBe("full");
    expect(chooseTier({ event: "workflow_dispatch", mergeSync: null, prevOk: false })).toBe("full");
    const result = run("full", []);
    expect(result).toMatchObject({ unit: "full", db: "full", dbShards: [{ shard: 1, total: 2 }, { shard: 2, total: 2 }] });
    expect(result.e2e.mode).toBe("full");
    expect(result.e2e.shards).toHaveLength(8);
  });
  it("uses merge sync only after a passing run", () => {
    expect(chooseTier({ event: "pull_request", mergeSync: [], prevOk: true })).toBe("merge-sync");
    expect(chooseTier({ event: "pull_request", mergeSync: [], prevOk: false })).toBe("affected");
    expect(chooseTier({ event: "pull_request", mergeSync: null, prevOk: true })).toBe("affected");
  });
});

describe("affected tier", () => {
  it("runs related Vitest and the area's specs for one feature file", () => {
    const file = "src/features/kitchen/kitchen-screen.tsx";
    const result = run("affected", [file]);
    expect(result.unit).toBe("related");
    expect(result.db).toBe("skip");
    expect(result.related).toContain(file);
    expect(result.e2e.mode).toBe("selected");
    expect(result.e2e.specs.some((spec) => spec.includes("kitchen"))).toBe(true);
    expect(result.e2e.specs.some((spec) => /leads\.spec\.ts$/.test(spec))).toBe(false);
  });
  it("runs related DB tests for a Worker record change", () => {
    expect(vitestPlan(["worker/records/kitchen/recipes.ts"])).toEqual({ unit: "related", db: "related" });
    expect(dbShards("related")).toEqual([{ shard: 1, total: 1 }]);
  });
  it("runs a suite in full when its shared config changes", () => {
    expect(vitestPlan(["package-lock.json"])).toEqual({ unit: "full", db: "full" });
    expect(vitestPlan(["vitest.db.config.ts"])).toEqual({ unit: "full", db: "full" });
    expect(vitestPlan(["drizzle/0200_x.sql"])).toEqual({ unit: "related", db: "full" });
    // shared/ reaches almost every DB file: two jobs, not one.
    expect(vitestPlan(["shared/layout.ts"])).toEqual({ unit: "related", db: "full" });
    expect(vitestPlan(["worker/db/schema.ts"]).db).toBe("full");
  });
  it("skips every test for docs-only changes", () => {
    const result = run("affected", ["README.md", "docs/development.md"]);
    expect(result).toMatchObject({ unit: "skip", db: "skip", dbShards: [], related: [] });
    expect(result.e2e.mode).toBe("skip");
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

describe("merge-sync tier", () => {
  it("runs smoke specs on one shard, related Vitest for hand-resolved files, and no DB tests", () => {
    const result = run("merge-sync", ["worker/records/kitchen/recipes.ts"]);
    expect(result.e2e.specs).toEqual(smoke);
    expect(result.e2e.shards).toHaveLength(1);
    expect(result.unit).toBe("related");
    expect(result.db).toBe("skip");
    expect(result.related).toContain("worker/records/kitchen/recipes.ts");
  });
  it("runs only static checks and smoke specs for a clean merge", () => {
    const result = run("merge-sync", []);
    expect(result).toMatchObject({ unit: "skip", db: "skip", related: [] });
    expect(result.e2e.specs).toEqual(smoke);
    expect(summary(result)).toContain("Merge sync");
  });
});

describe("mergeOnlyPush", () => {
  const dir = mkdtempSync(join(tmpdir(), "select-tests-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const sh = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const commit = (file: string, text: string, message: string) => {
    writeFileSync(join(dir, file), text);
    sh("add", file);
    sh("commit", "-q", "-m", message);
    return sh("rev-parse", "HEAD");
  };
  sh("init", "-q", "-b", "main");
  sh("config", "user.email", "ci@example.com");
  sh("config", "user.name", "CI");
  commit("a.txt", "a1\n", "a");
  commit("b.txt", "b1\n", "b");
  sh("switch", "-q", "-c", "feature");
  const before = commit("a.txt", "feature\n", "feature edit");
  sh("switch", "-q", "main");
  commit("b.txt", "b2\n", "main edit b");
  commit("a.txt", "main\n", "main edit a");
  const base = sh("rev-parse", "HEAD");
  sh("switch", "-q", "feature");
  try {
    sh("merge", "-q", "main");
  } catch {
    // a.txt conflicts: resolve it by hand.
  }
  writeFileSync(join(dir, "a.txt"), "resolved\n");
  sh("add", "a.txt");
  sh("commit", "-q", "--no-edit");
  const merged = sh("rev-parse", "HEAD");

  it("returns only the files resolved by hand", () => {
    expect(mergeOnlyPush({ base, before, head: merged, cwd: dir })).toEqual(["a.txt"]);
  });
  it("refuses a push that adds a normal commit", () => {
    const next = commit("c.txt", "c\n", "more work");
    expect(mergeOnlyPush({ base, before, head: next, cwd: dir })).toBeNull();
  });
  it("refuses a first push and a force-push", () => {
    expect(mergeOnlyPush({ base, before: undefined, head: merged, cwd: dir })).toBeNull();
    expect(mergeOnlyPush({ base, before: "0000000000000000000000000000000000000000", head: merged, cwd: dir })).toBeNull();
    expect(mergeOnlyPush({ base, before: base, head: before, cwd: dir })).toBeNull();
  });
});
