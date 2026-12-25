import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { testCounts } from "../../scripts/e2e-shards.mjs";
import type { Selection } from "../../scripts/select-e2e.mjs";
import {
  FULL_SHARDS, MAX_SELECTED_SHARDS, globToRegExp, listSpecs, readMap, selectSpecs, shardCount, shardMatrix,
} from "../../scripts/select-e2e.mjs";

// The Playwright selection for draft PRs. Shard lists.
const map = readMap();
const specs = listSpecs();
const counts = testCounts(specs);
const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
const matches = (file: string, globs: string[]) => globs.some((glob) => globToRegExp(glob).test(file));
const find = (pattern: RegExp) => {
  const file = tracked.find((path) => pattern.test(path));
  if (!file) throw new Error(`No tracked file matches ${pattern}`);
  return file;
};
const draft = (changed: string[]) => selectSpecs(changed, map, { draft: true, specs, counts });
const shardSpecs = (result: Selection) => result.shards.flatMap((shard) => shard.specs.split(" ")).sort();

describe("area map", () => {
  it("puts every spec in the smoke set, core or an area", () => {
    const placed = (spec: string) =>
      matches(spec, map.smoke) || matches(spec, map.core) ||
      Object.values(map.areas).some((area) => matches(spec, area.specs));
    expect(specs.filter((spec) => !placed(spec))).toEqual([]);
  });
  it("names only files and folders that exist", () => {
    const globs = [
      ...map.smoke,
      ...Object.values(map.areas).flatMap((area) => [...area.paths, ...area.specs]),
    ];
    expect(globs.filter((glob) => !tracked.some((file) => globToRegExp(glob).test(file)))).toEqual([]);
  });
});

describe("selection", () => {
  it("runs smoke plus the kitchen specs for a kitchen screen change", () => {
    const result = draft([find(/^src\/features\/(kitchen\/)?kitchen-screen\.tsx$/)]);
    expect(result.mode).toBe("selected");
    expect(result.shards).toHaveLength(shardCount(result.specs.reduce((sum, spec) => sum + counts.get(spec)!, 0)));
    expect(shardSpecs(result)).toEqual(result.specs);
    expect(result.specs).toEqual(expect.arrayContaining(specs.filter((spec) => matches(spec, map.smoke))));
    expect(result.specs).toContain(find(/^tests\/e2e\/(kitchen\/)?kitchen-screen\.spec\.ts$/));
    expect(result.specs.some((spec) => /leads\.spec\.ts$/.test(spec))).toBe(false);
  });
  it("runs the full suite for a shared foundation even on a draft", () => {
    expect(draft(["worker/hono.ts"]).mode).toBe("full");
    expect(draft(["src/app/router.tsx"]).mode).toBe("full");
  });
  it("runs the full suite for a file that maps to no area", () => {
    expect(draft(["scripts/seed.mjs"]).mode).toBe("full");
  });
  it("runs the full suite once the PR is ready for review", () => {
    const kitchen = find(/^src\/features\/(kitchen\/)?kitchen-screen\.tsx$/);
    const result = selectSpecs([kitchen], map, { draft: false, specs, counts });
    expect(result.mode).toBe("full");
    expect(result.specs).toEqual([]);
  });
  it("runs nothing for Markdown, docs and unit or DB tests", () => {
    for (const ready of [true, false])
      expect(selectSpecs(["README.md", "docs/architecture.md", "tests/db/x.test.ts"], map, { draft: ready, specs, counts })).toEqual({
        mode: "skip", specs: [], shards: [],
      });
  });
  it("runs a changed spec file itself", () => {
    const spec = find(/^tests\/e2e\/(tasks\/)?sops\.spec\.ts$/);
    expect(draft([spec]).specs).toContain(spec);
  });
  it("runs the lead specs for a collector change", () => {
    expect(draft(["collector/src/sites/bark.ts"]).specs).toContain(find(/^tests\/e2e\/(leads\/)?collector-sites\.spec\.ts$/));
  });
});

// 15 shards of about as many tests each for the full suite, one shard for
// every 60 tests of a selection.
describe("shards", () => {
  it("runs the full suite on 15 shards that cover every spec once", () => {
    const result = selectSpecs(["worker/hono.ts"], map, { draft: false, specs, counts });
    expect(FULL_SHARDS).toBe(15);
    expect(result.shards.map((shard) => shard.shard)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(shardSpecs(result)).toEqual(specs);
  });
  it("gives each matrix entry a shard number, its spec list and its number of tests", () => {
    const tests = new Map([["tests/e2e/a.spec.ts", 10], ["tests/e2e/b.spec.ts", 6], ["tests/e2e/c.spec.ts", 5]]);
    expect(shardMatrix([...tests.keys()], 2, tests)).toEqual([
      { shard: 1, specs: "tests/e2e/a.spec.ts", tests: 10 },
      { shard: 2, specs: "tests/e2e/b.spec.ts tests/e2e/c.spec.ts", tests: 11 },
    ]);
  });
  it("uses one shard for every 60 selected tests, from 1 to 8", () => {
    expect([0, 1, 60, 61, 120, 121, 480, 481, 5000].map(shardCount)).toEqual([1, 1, 1, 2, 2, 3, 8, 8, 8]);
    expect(MAX_SELECTED_SHARDS).toBe(8);
  });
  it("splits a draft selection by its number of tests", () => {
    const selected = specs.filter((spec) => spec.startsWith("tests/e2e/settings/"));
    const result = selectSpecs(selected, map, { draft: true, specs, counts });
    expect(result.mode).toBe("selected");
    const total = result.specs.reduce((sum, spec) => sum + counts.get(spec)!, 0);
    expect(result.shards).toHaveLength(shardCount(total));
    expect(result.shards.length).toBeGreaterThan(1);
    expect(shardSpecs(result)).toEqual(result.specs);
  });
});
