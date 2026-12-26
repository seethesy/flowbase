import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { listSpecs, testCounts } from "../../scripts/e2e-shards.mjs";
import { SMOKE } from "../../scripts/select-e2e.mjs";
import { chooseTier, mergeOnlyPush, plan, suitePlan, summary } from "../../scripts/select-tests.mjs";

// Every suite runs whole or not at all: all of them on main and on a PR push
// that changes code, the essentials on a push that only merges `main` in.
const specs = listSpecs();
const counts = testCounts(specs);
const run = (tier: "full" | "affected" | "merge-sync", changed: string[]) => plan({ tier, changed, specs, counts });
const shardSpecs = (result: ReturnType<typeof run>) => result.e2e.shards.flatMap((shard) => shard.specs.split(" ")).sort();
const everySuite = { unit: "full", db: "full", dbShards: [{ shard: 1, total: 2 }, { shard: 2, total: 2 }] };

describe("tier", () => {
  it("runs every suite on a push to main and on a manual run", () => {
    expect(chooseTier({ event: "push", mergeSync: null, prevOk: false })).toBe("full");
    expect(chooseTier({ event: "workflow_dispatch", mergeSync: null, prevOk: false })).toBe("full");
    const result = run("full", []);
    expect(result).toMatchObject({ ...everySuite, whole: true });
    expect(result.e2e.mode).toBe("full");
    expect(result.e2e.shards).toHaveLength(15);
  });
  it("uses merge sync only after a passing run", () => {
    expect(chooseTier({ event: "pull_request", mergeSync: [], prevOk: true })).toBe("merge-sync");
    expect(chooseTier({ event: "pull_request", mergeSync: [], prevOk: false })).toBe("affected");
    expect(chooseTier({ event: "pull_request", mergeSync: null, prevOk: true })).toBe("affected");
  });
  it("takes a result over only on a push to main, never in a run started by hand", () => {
    const passed = { mergeSync: null, prevOk: false, takenOver: true };
    expect(chooseTier({ event: "push", ...passed })).toBe("taken-over");
    expect(chooseTier({ event: "workflow_dispatch", ...passed })).toBe("full");
    expect(chooseTier({ event: "pull_request", ...passed })).toBe("affected");
  });
});

describe("taken-over tier", () => {
  const earlier = {
    id: 77, url: "https://github.com/acme/app/actions/runs/77", event: "pull_request", branch: "claude/x", tree: "a1b2",
    fork: false, workflow: ".github/workflows/ci.yml", whole: true, ciOk: "success", finishedAt: "2026-12-20T10:00:00Z",
  };
  it("runs no suite, is not a whole run itself, and its summary links the run it answers with", () => {
    const result = plan({ tier: "taken-over", changed: [], specs, counts, takenOver: earlier });
    expect(result).toMatchObject({ unit: "skip", db: "skip", dbShards: [], whole: false, lane: { specs: [], passes: 0 } });
    expect(result.e2e).toEqual({ mode: "skip", specs: [], shards: [] });
    expect(summary(result)).toContain("[run 77](https://github.com/acme/app/actions/runs/77)");
  });
});

describe("affected tier", () => {
  it("runs every suite whole for one Worker file", () => {
    const result = run("affected", ["worker/routes/kitchen/recipes.ts"]);
    expect(result).toMatchObject({ ...everySuite, whole: true });
    expect(result.e2e.mode).toBe("full");
    expect(result.e2e.shards).toHaveLength(15);
    expect(shardSpecs(result)).toEqual(specs);
  });
  it("leaves the DB suite out when only screens or browser tests change, and such a run is not whole", () => {
    const result = run("affected", ["src/features/kitchen/kitchen-screen.tsx", "tests/e2e/kitchen/recipes.spec.ts", "index.html"]);
    expect(result).toMatchObject({ unit: "full", db: "skip", dbShards: [], whole: false });
    expect(result.e2e.mode).toBe("full");
    expect(shardSpecs(result)).toEqual(specs);
    expect(run("affected", ["src/features/kitchen/kitchen-screen.tsx", "shared/api.ts"])).toMatchObject({ ...everySuite, whole: true });
  });
  it("leaves the browser suite out when only the other suites' tests change, and such a run is not whole", () => {
    const result = run("affected", ["tests/core/units.test.ts", "tests/db/kitchen/recipes.test.ts"]);
    expect(result).toMatchObject({ ...everySuite, whole: false });
    expect(result.e2e.mode).toBe("skip");
  });
  it("skips every suite for docs-only changes", () => {
    expect(suitePlan(["README.md", "docs/development.md", "changelog/unreleased/x.json"])).toEqual({ unit: "skip", db: "skip", e2e: "skip" });
    const result = run("affected", ["README.md", "docs/development.md"]);
    expect(result).toMatchObject({ unit: "skip", db: "skip", dbShards: [], whole: false });
    expect(result.e2e.mode).toBe("skip");
  });
});

describe("merge-sync tier", () => {
  it("runs the smoke specs on one shard, both Vitest suites for a file changed by hand, and no DB tests", () => {
    const result = run("merge-sync", ["worker/records/kitchen/recipes.ts"]);
    expect(result.e2e.mode).toBe("smoke");
    expect(result.e2e.specs).toEqual([...SMOKE].sort());
    expect(result.e2e.shards).toHaveLength(1);
    expect(result).toMatchObject({ unit: "full", db: "skip", dbShards: [], whole: false });
  });
  it("runs only static checks and smoke specs for a clean merge", () => {
    const result = run("merge-sync", []);
    expect(result).toMatchObject({ unit: "skip", db: "skip" });
    expect(result.e2e.specs).toEqual([...SMOKE].sort());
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
