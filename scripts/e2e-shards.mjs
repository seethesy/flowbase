// Splits Playwright spec files across N shards by recorded duration.
//
// Weights come from the timing manifest (tests/e2e/timings.json, seconds per
// spec file, built by `node scripts/e2e-timings.mjs manifest|refresh`). Whole
// spec files are assigned, never split: `fullyParallel` is false and the tests
// in a file share state. The split is deterministic: the same specs, shard
// count and manifest give the same shards.
//
// CLI:
//   node scripts/e2e-shards.mjs [--shards 8] [spec ...]
// prints each shard's predicted minutes, untimed specs and stale entries.
//   node scripts/e2e-shards.mjs --shards 8 --shard 3
// prints only shard 3's spec files, one per line, to run it locally.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { listSpecs } from "./select-e2e.mjs";

export const MANIFEST = "tests/e2e/timings.json";
// The weight of every spec while the manifest is still empty.
export const DEFAULT_SECONDS = 10;

const round = (value) => Math.round(value * 10) / 10;
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function readManifest(root = ".") {
  const path = join(root, MANIFEST);
  if (!existsSync(path)) return { runs: [], seconds: {} };
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  return { runs: manifest.runs ?? [], seconds: manifest.seconds ?? {} };
}

function middle(values) {
  if (!values.length) return DEFAULT_SECONDS;
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

// Seconds per spec. A spec with no manifest entry gets the median of the
// entries for specs that exist; entries for deleted specs are ignored.
export function weigh(specs, manifest) {
  const known = new Set(specs);
  const timed = Object.entries(manifest.seconds).filter(([spec]) => known.has(spec));
  const median = round(middle(timed.map(([, seconds]) => seconds)));
  const weights = new Map(specs.map((spec) => [spec, manifest.seconds[spec] ?? median]));
  return {
    weights,
    median,
    missing: specs.filter((spec) => !(spec in manifest.seconds)).sort(byPath),
    stale: Object.keys(manifest.seconds).filter((spec) => !known.has(spec)).sort(byPath),
  };
}

const total = (shard, weights) => shard.reduce((sum, spec) => sum + weights.get(spec), 0);
const lightest = (loads) => loads.reduce((best, load, i) => (load < loads[best] ? i : best), 0);
const heaviest = (loads) => loads.reduce((best, load, i) => (load > loads[best] ? i : best), 0);

// Longest spec first onto the lightest shard, then moves and swaps between the
// slowest and fastest shard while they lower the slowest.
export function splitSpecs(specs, count, manifest) {
  const unique = [...new Set(specs)].sort(byPath);
  const { weights, median, missing, stale } = weigh(unique, manifest);
  const n = Math.max(1, Math.floor(count));
  const shards = Array.from({ length: n }, () => []);
  const loads = Array(n).fill(0);
  for (const spec of [...unique].sort((a, b) => weights.get(b) - weights.get(a) || byPath(a, b))) {
    const i = lightest(loads);
    shards[i].push(spec);
    loads[i] += weights.get(spec);
  }
  for (let step = 0; step < 10_000; step++) {
    const hi = heaviest(loads);
    const lo = lightest(loads);
    const gap = loads[hi] - loads[lo];
    // The best change brings the two shards closest to even.
    let best = null;
    for (const a of shards[hi]) {
      const wa = weights.get(a);
      if (wa < gap && (!best || Math.abs(gap / 2 - wa) < Math.abs(gap / 2 - best.delta))) best = { a, b: null, delta: wa };
      for (const b of shards[lo]) {
        const delta = wa - weights.get(b);
        if (delta > 0 && delta < gap && (!best || Math.abs(gap / 2 - delta) < Math.abs(gap / 2 - best.delta)))
          best = { a, b, delta };
      }
    }
    if (!best || Math.max(loads[hi] - best.delta, loads[lo] + best.delta) >= loads[hi] - 1e-9) break;
    shards[hi] = shards[hi].filter((spec) => spec !== best.a);
    shards[lo].push(best.a);
    if (best.b) {
      shards[lo] = shards[lo].filter((spec) => spec !== best.b);
      shards[hi].push(best.b);
    }
    loads[hi] = total(shards[hi], weights);
    loads[lo] = total(shards[lo], weights);
  }
  const average = loads.reduce((sum, load) => sum + load, 0) / n;
  return {
    shards: shards.map((list, i) => ({ shard: i + 1, specs: list.sort(byPath), seconds: round(loads[i]) })),
    median,
    missing,
    stale,
    // A spec longer than an average shard caps how evenly the split can balance.
    oversized: n > 1 ? unique.filter((spec) => weights.get(spec) > average).sort(byPath) : [],
  };
}

export function formatSplit(split) {
  const minutes = (seconds) => (seconds / 60).toFixed(1);
  const lines = split.shards.map((shard) => `shard ${shard.shard}: ${minutes(shard.seconds)} min, ${shard.specs.length} spec files`);
  const times = split.shards.map((shard) => shard.seconds);
  const fastest = Math.min(...times);
  if (fastest > 0) lines.push(`slowest/fastest: ${(Math.max(...times) / fastest).toFixed(2)}`);
  if (split.missing.length)
    lines.push(`not in the manifest, weighted at the median ${split.median}s:`, ...split.missing.map((spec) => `  ${spec}`));
  if (split.stale.length) lines.push("manifest entries for missing specs, ignored:", ...split.stale.map((spec) => `  ${spec}`));
  for (const spec of split.oversized)
    lines.push(`warning: ${spec} alone is longer than an average shard and limits the balance`);
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? Number(args.splice(i, 2)[1]) : undefined;
  };
  const count = option("--shards") ?? 8;
  const only = option("--shard");
  const split = splitSpecs(args.length ? args : listSpecs(), count, readManifest());
  if (only) console.log(split.shards[only - 1]?.specs.join("\n") ?? "");
  else console.log(formatSplit(split));
}
