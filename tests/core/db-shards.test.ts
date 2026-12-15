import { describe, expect, it } from "vitest";
import { listDbTests, readDbManifest, splitDbTests } from "../../scripts/db-shards.mjs";

// The two CI DB jobs split tests/db by recorded seconds.
describe("DB test shards", () => {
  const files = listDbTests();

  it("puts every DB test file in exactly one of the two jobs", () => {
    const split = splitDbTests(2);
    const assigned = split.shards.flatMap((shard) => shard.specs);
    expect(assigned).toHaveLength(files.length);
    expect([...assigned].sort()).toEqual(files);
    expect(split.shards.every((shard) => shard.specs.length > 0)).toBe(true);
  });

  it("balances the jobs by recorded seconds", () => {
    const [a, b] = splitDbTests(2).shards.map((shard) => shard.seconds);
    expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(1.15);
  });

  it("places a file with no timing yet, weighted at the median", () => {
    const extra = "tests/db/zz/brand-new.test.ts";
    const split = splitDbTests(2, [...files, extra], readDbManifest());
    expect(split.missing).toContain(extra);
    expect(split.shards.filter((shard) => shard.specs.includes(extra))).toHaveLength(1);
  });

  it("is deterministic", () => {
    expect(splitDbTests(2)).toEqual(splitDbTests(2));
  });
});
