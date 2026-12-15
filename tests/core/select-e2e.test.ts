import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { readManifest } from "../../scripts/e2e-shards.mjs";
import type { Selection } from "../../scripts/select-e2e.mjs";
import {
  FULL_SHARDS, globToRegExp, listSpecs, readMap, selectSpecs, shardCount, shardMatrix,
} from "../../scripts/select-e2e.mjs";

// The Playwright selection for draft PRs. Shard lists.
const map = readMap();
const specs = listSpecs();
const manifest = readManifest();
const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
const matches = (file: string, globs: string[]) => globs.some((glob) => globToRegExp(glob).test(file));
const find = (pattern: RegExp) => {
  const file = tracked.find((path) => pattern.test(path));
  if (!file) throw new Error(`No tracked file matches ${pattern}`);
  return file;
};
const draft = (changed: string[]) => selectSpecs(changed, map, { draft: true, specs, manifest });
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
  it("runs smoke plus the kitchen specs on one shard for a kitchen screen change", () => {
    const result = draft([find(/^src\/features\/(kitchen\/)?kitchen-screen\.tsx$/)]);
    expect(result.mode).toBe("selected");
    expect(result.shards).toHaveLength(1);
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
    const result = selectSpecs([kitchen], map, { draft: false, specs, manifest });
    expect(result.mode).toBe("full");
    expect(result.specs).toEqual([]);
  });
  it("runs nothing for Markdown, docs and unit or DB tests", () => {
    for (const ready of [true, false])
      expect(selectSpecs(["README.md", "docs/architecture.md", "tests/db/x.test.ts"], map, { draft: ready, specs, manifest })).toEqual({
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

// Eight time-balanced shards for the full suite, about three minutes
// of Playwright per shard for a selection.
describe("shards", () => {
  it("runs the full suite on eight shards that cover every spec once", () => {
    const result = selectSpecs(["worker/hono.ts"], map, { draft: false, specs, manifest });
    expect(result.shards.map((shard) => shard.shard)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(shardSpecs(result)).toEqual(specs);
  });
  it("gives each matrix entry a shard number, its spec list and predicted seconds", () => {
    const seconds = { "tests/e2e/a.spec.ts": 100, "tests/e2e/b.spec.ts": 60, "tests/e2e/c.spec.ts": 50 };
    expect(shardMatrix(Object.keys(seconds), 2, { runs: [], seconds })).toEqual([
      { shard: 1, specs: "tests/e2e/a.spec.ts", predicted: 100 },
      { shard: 2, specs: "tests/e2e/b.spec.ts tests/e2e/c.spec.ts", predicted: 110 },
    ]);
  });
  it("uses one shard per about three minutes of selected specs, from 1 to 8", () => {
    expect([0, 60, 180, 181, 360, 900, 1440, 1441, 5000].map(shardCount)).toEqual([1, 1, 1, 2, 2, 5, 8, 8, 8]);
    expect(FULL_SHARDS).toBe(8);
  });
  it("splits a large draft selection by its predicted time", () => {
    const selected = specs.filter((spec) => spec.startsWith("tests/e2e/settings/"));
    const seconds = Object.fromEntries(selected.map((spec) => [spec, 30]));
    const result = selectSpecs(selected, map, { draft: true, specs, manifest: { runs: [], seconds } });
    expect(result.mode).toBe("selected");
    const total = result.specs.reduce((sum, spec) => sum + (seconds[spec] ?? 30), 0);
    expect(result.shards).toHaveLength(shardCount(total));
    expect(result.shards.length).toBeGreaterThan(1);
    expect(shardSpecs(result)).toEqual(result.specs);
  });
});
