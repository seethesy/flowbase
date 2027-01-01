import { describe, expect, it } from "vitest";
import { FULL_SHARDS, SLOW_SPECS, countTests, formatSplit, listSpecs, splitSpecs, testCounts } from "../../scripts/e2e-shards.mjs";

// The splitter, on synthetic spec files (invented test counts).
const synthetic = Array.from({ length: 139 }, (_, i) => `tests/e2e/area-${i % 9}/spec-${String(i).padStart(3, "0")}.spec.ts`)
  .concat("tests/e2e/beo/offline.spec.ts");
// Deterministic spread from 1 to 38 tests a file, like the real suite.
const counts = new Map(synthetic.map((spec, i) => [spec, 1 + ((i * 37) % 38)]));
const spread = (shards: { tests: number }[]) => {
  const tests = shards.map((shard) => shard.tests);
  return Math.max(...tests) / Math.min(...tests);
};
const coverage = (shards: { specs: string[] }[]) => shards.flatMap((shard) => shard.specs).sort();

describe("test count", () => {
  it("counts both test forms, and no describe, skip or step", () => {
    const source = [
      'test("one", async () => {});',
      'databaseTest("two", async () => {});',
      'for (const role of roles) test(`three as ${role}`, async () => {});',
      'test.describe("group", () => {',
      '  test.skip(isMobile, "desktop only");',
      '  await test.step("part", async () => {});',
      '  expectTest("no");',
      "});",
    ].join("\n");
    expect(countTests(source)).toBe(3);
    expect(countTests("// no tests here")).toBe(0);
  });

  it("weighs every real spec file by its tests, and a file without any as one", () => {
    const real = testCounts(listSpecs());
    expect([...real.values()].every((tests) => tests >= 1)).toBe(true);
    expect([...real.values()].reduce((sum, tests) => sum + tests, 0)).toBeGreaterThan(1500);
  });

  it("weighs a slow spec file by its time, and names only files that are there", () => {
    expect(listSpecs()).toEqual(expect.arrayContaining([...SLOW_SPECS.keys()]));
    expect(testCounts([...SLOW_SPECS.keys()])).toEqual(SLOW_SPECS);
  });
});

describe("splitter", () => {
  it("balances 15 shards within 10%", () => {
    const split = splitSpecs(synthetic, 15, counts);
    expect(split.shards).toHaveLength(15);
    expect(spread(split.shards)).toBeLessThanOrEqual(1.1);
  });

  it("covers every spec exactly once for 1, 4, 8 and 15 shards", () => {
    for (const n of [1, 4, 8, 15])
      expect(coverage(splitSpecs(synthetic, n, counts).shards)).toEqual([...synthetic].sort());
    expect(coverage(splitSpecs([...synthetic, synthetic[0]], 8, counts).shards)).toEqual([...synthetic].sort());
  });

  it("gives identical output for identical inputs, whatever the input order", () => {
    const once = splitSpecs(synthetic, 15, counts);
    expect(splitSpecs(synthetic, 15, counts)).toEqual(once);
    expect(splitSpecs([...synthetic].reverse(), 15, counts)).toEqual(once);
  });

  it("puts offline.spec.ts in exactly one shard", () => {
    const split = splitSpecs(synthetic, 15, counts);
    expect(split.shards.filter((shard) => shard.specs.includes("tests/e2e/beo/offline.spec.ts"))).toHaveLength(1);
  });

  it("warns about one spec with more tests than an average shard", () => {
    const big = new Map(counts).set(synthetic[5], 900);
    const split = splitSpecs(synthetic, 8, big);
    expect(split.oversized).toEqual([synthetic[5]]);
    expect(formatSplit(split)).toContain(`warning: ${synthetic[5]}`);
    expect(split.shards.find((shard) => shard.specs.includes(synthetic[5]))?.specs).toEqual([synthetic[5]]);
  });
});

describe("the real spec list", () => {
  it("splits across the full suite's shards from the files alone, the same way twice", () => {
    const split = splitSpecs(listSpecs(), FULL_SHARDS);
    expect(coverage(split.shards)).toEqual(listSpecs());
    expect(split.shards.filter((shard) => shard.specs.includes("tests/e2e/beo/offline.spec.ts"))).toHaveLength(1);
    expect(spread(split.shards)).toBeLessThanOrEqual(1.1);
    expect(splitSpecs(listSpecs(), FULL_SHARDS)).toEqual(split);
  });
});
