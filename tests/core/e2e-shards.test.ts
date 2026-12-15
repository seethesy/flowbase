import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatSplit, readManifest, splitSpecs, weigh } from "../../scripts/e2e-shards.mjs";
import type { TimingRecord } from "../../scripts/e2e-timings.mjs";
import { buildManifest, writeManifest } from "../../scripts/e2e-timings.mjs";
import { listSpecs } from "../../scripts/select-e2e.mjs";

// The time-balanced splitter, on a synthetic manifest (invented seconds).
const synthetic = Array.from({ length: 139 }, (_, i) => `tests/e2e/area-${i % 9}/spec-${String(i).padStart(3, "0")}.spec.ts`)
  .concat("tests/e2e/beo/offline.spec.ts");
// Deterministic spread from 2 s to about 40 s, like the real suite.
const seconds = Object.fromEntries(synthetic.map((spec, i) => [spec, 2 + ((i * 37) % 38) + (i % 3) * 0.5]));
const manifest = { runs: ["1-1"], seconds };
const spread = (shards: { seconds: number }[]) => {
  const times = shards.map((shard) => shard.seconds);
  return Math.max(...times) / Math.min(...times);
};
const coverage = (shards: { specs: string[] }[]) => shards.flatMap((shard) => shard.specs).sort();

describe("splitter", () => {
  it("balances eight shards within 10%", () => {
    const split = splitSpecs(synthetic, 8, manifest);
    expect(split.shards).toHaveLength(8);
    expect(spread(split.shards)).toBeLessThanOrEqual(1.1);
  });

  it("covers every spec exactly once for 1, 4 and 8 shards", () => {
    for (const n of [1, 4, 8])
      expect(coverage(splitSpecs(synthetic, n, manifest).shards)).toEqual([...synthetic].sort());
    expect(coverage(splitSpecs([...synthetic, synthetic[0]], 8, manifest).shards)).toEqual([...synthetic].sort());
  });

  it("weights a missing spec at the median and ignores a deleted one, reporting both", () => {
    const specs = [...synthetic.slice(1), "tests/e2e/new/new.spec.ts"];
    const { weights, median, missing, stale } = weigh(specs, manifest);
    expect(missing).toEqual(["tests/e2e/new/new.spec.ts"]);
    expect(stale).toEqual([synthetic[0]]);
    expect(weights.get("tests/e2e/new/new.spec.ts")).toBe(median);
    const values = synthetic.slice(1).map((spec) => seconds[spec]).sort((a, b) => a - b);
    expect(values).toHaveLength(139);
    expect(median).toBe(values[69]);
    const report = formatSplit(splitSpecs(specs, 8, manifest));
    expect(report).toContain("tests/e2e/new/new.spec.ts");
    expect(report).toContain(synthetic[0]);
    expect(coverage(splitSpecs(specs, 8, manifest).shards)).not.toContain(synthetic[0]);
  });

  it("gives identical output for identical inputs, whatever the input order", () => {
    const once = splitSpecs(synthetic, 8, manifest);
    expect(splitSpecs(synthetic, 8, manifest)).toEqual(once);
    expect(splitSpecs([...synthetic].reverse(), 8, manifest)).toEqual(once);
  });

  it("puts offline.spec.ts in exactly one shard", () => {
    const split = splitSpecs(synthetic, 8, manifest);
    expect(split.shards.filter((shard) => shard.specs.includes("tests/e2e/beo/offline.spec.ts"))).toHaveLength(1);
  });

  it("warns about one spec longer than an average shard", () => {
    const big = { runs: [], seconds: { ...seconds, [synthetic[5]]: 900 } };
    const split = splitSpecs(synthetic, 8, big);
    expect(split.oversized).toEqual([synthetic[5]]);
    expect(formatSplit(split)).toContain(`warning: ${synthetic[5]}`);
    expect(split.shards.find((shard) => shard.specs.includes(synthetic[5]))?.specs).toEqual([synthetic[5]]);
  });

  it("splits by file count while the manifest is empty", () => {
    const split = splitSpecs(synthetic, 4, { runs: [], seconds: {} });
    expect(split.shards.map((shard) => shard.specs.length)).toEqual([35, 35, 35, 35]);
  });
});

describe("committed manifest", () => {
  it("is readable and splits the real spec list across eight shards", () => {
    const split = splitSpecs(listSpecs(), 8, readManifest());
    expect(coverage(split.shards)).toEqual(listSpecs());
    expect(split.shards.filter((shard) => shard.specs.includes("tests/e2e/beo/offline.spec.ts"))).toHaveLength(1);
  });
});

describe("manifest command", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  const record = (run: string, shard: number, spec: string, secs: number): TimingRecord => ({
    version: 1, run, attempt: 1, mode: "full", shard, shards: 2, predictedSeconds: null, status: "passed", seconds: secs,
    files: [{ spec, tests: [{ title: "t", seconds: secs, attemptSeconds: secs, retries: 0, outcome: "passed" }] }],
  });
  const runs = (...values: number[]) => values.flatMap((secs, i) => [
    record(String(200 + i), 1, "tests/e2e/a.spec.ts", secs),
    record(String(200 + i), 2, "tests/e2e/b.spec.ts", secs * 2),
  ]);

  it("takes the median of complete full-suite runs and writes only on change", () => {
    const manifest = buildManifest([...runs(10, 30, 20), record("299", 1, "tests/e2e/a.spec.ts", 500)]);
    expect(manifest?.runs).toEqual(["200-1", "201-1", "202-1"]);
    expect(manifest?.seconds).toEqual({ "tests/e2e/a.spec.ts": 20, "tests/e2e/b.spec.ts": 40 });
    const root = mkdtempSync(join(tmpdir(), "e2e-manifest-"));
    dirs.push(root);
    mkdirSync(join(root, "tests/e2e"), { recursive: true });
    expect(writeManifest(manifest!, root)).toBe(true);
    expect(writeManifest(buildManifest(runs(10, 30, 20))!, root)).toBe(false);
    expect(JSON.parse(readFileSync(join(root, "tests/e2e/timings.json"), "utf8")).seconds["tests/e2e/b.spec.ts"]).toBe(40);
  });

  it("builds nothing without a complete full-suite run", () => {
    expect(buildManifest([record("300", 1, "tests/e2e/a.spec.ts", 5)])).toBeNull();
  });
});
