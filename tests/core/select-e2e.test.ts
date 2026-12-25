import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { testCounts } from "../../scripts/e2e-shards.mjs";
import { readAreas } from "../../scripts/repo-map.mjs";
import type { Selection } from "../../scripts/select-e2e.mjs";
import { FULL_SHARDS, SMOKE, browserSuite, globToRegExp, listSpecs, shardMatrix, smokeSuite } from "../../scripts/select-e2e.mjs";

// The browser suite runs whole or not at all. Shard lists.
const specs = listSpecs();
const counts = testCounts(specs);
const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
const suite = (changed: string[]) => browserSuite(changed, { specs, counts });
const shardSpecs = (result: Selection) => result.shards.flatMap((shard) => shard.specs.split(" ")).sort();

describe("lists", () => {
  it("the area list names only files and folders that exist", () => {
    const globs = Object.values(readAreas()).flatMap((area) => area.paths);
    expect(globs.filter((glob) => !tracked.some((file) => globToRegExp(glob).test(file)))).toEqual([]);
  });
  it("the smoke list names spec files that exist", () => {
    expect(SMOKE.filter((spec) => !specs.includes(spec))).toEqual([]);
  });
});

describe("suite", () => {
  it("runs every spec on 15 shards for a screen, a shared foundation and a script", () => {
    expect(FULL_SHARDS).toBe(15);
    for (const file of ["src/features/kitchen/kitchen-screen.tsx", "worker/hono.ts", "scripts/seed.mjs", "tests/e2e/tasks/sops.spec.ts"]) {
      const result = suite([file, "README.md"]);
      expect(result.mode).toBe("full");
      expect(result.shards.map((shard) => shard.shard)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
      expect(shardSpecs(result)).toEqual(specs);
    }
  });
  it("runs nothing for Markdown, docs, skills and unit or DB tests", () => {
    expect(suite(["README.md", "docs/architecture.md", ".claude/skills/x/SKILL.md", "tests/db/x.test.ts", "tests/core/x.test.tsx"])).toEqual({
      mode: "skip", specs: [], shards: [],
    });
  });
  it("runs the smoke specs on one shard for the essentials", () => {
    const result = smokeSuite(specs, counts);
    expect(result.mode).toBe("smoke");
    expect(result.shards).toHaveLength(1);
    expect(shardSpecs(result)).toEqual([...SMOKE].sort());
  });
});

describe("shards", () => {
  it("gives each matrix entry a shard number, its spec list and its number of tests", () => {
    const tests = new Map([["tests/e2e/a.spec.ts", 10], ["tests/e2e/b.spec.ts", 6], ["tests/e2e/c.spec.ts", 5]]);
    expect(shardMatrix([...tests.keys()], 2, tests)).toEqual([
      { shard: 1, specs: "tests/e2e/a.spec.ts", tests: 10 },
      { shard: 2, specs: "tests/e2e/b.spec.ts tests/e2e/c.spec.ts", tests: 11 },
    ]);
  });
});
