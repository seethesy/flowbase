// Splits the DB test files (tests/db/**/*.test.ts) across the CI
// `db (k)` jobs by recorded duration, with the splitter the e2e shards use
// (scripts/e2e-shards.mjs). Whole files are assigned; every file lands in
// exactly one shard, and a new file (no timing yet) is weighted at the median,
// so it needs no workflow edit.
//
// Weights: tests/db/timings.json, seconds per file. Refresh it by hand from a
// CI run's Vitest output when the two jobs drift apart.
//
// CLI:
//   node scripts/db-shards.mjs [--shards 2]           predicted seconds per shard
//   node scripts/db-shards.mjs --shards 2 --shard 1   shard 1's files, one per line
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { splitByWeight } from "./e2e-shards.mjs";

export const DB_MANIFEST = "tests/db/timings.json";

export function listDbTests(root = ".") {
  const walk = (dir) =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      return entry.isDirectory() ? walk(path) : entry.name.endsWith(".test.ts") ? [path] : [];
    });
  return walk("tests/db").sort();
}

export function readDbManifest(root = ".") {
  const path = join(root, DB_MANIFEST);
  if (!existsSync(path)) return { runs: [], seconds: {} };
  return { runs: [], seconds: JSON.parse(readFileSync(path, "utf8")).seconds ?? {} };
}

// The weight of every file while the manifest is still empty.
export const DEFAULT_SECONDS = 10;
const round = (value) => Math.round(value * 10) / 10;
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function middle(values) {
  if (!values.length) return DEFAULT_SECONDS;
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

// Seconds per file. A file with no manifest entry gets the median of the
// entries for files that exist; entries for deleted files are ignored.
export function weigh(files, manifest) {
  const known = new Set(files);
  const timed = Object.entries(manifest.seconds).filter(([file]) => known.has(file));
  const median = round(middle(timed.map(([, seconds]) => seconds)));
  return {
    weights: new Map(files.map((file) => [file, manifest.seconds[file] ?? median])),
    median,
    missing: files.filter((file) => !(file in manifest.seconds)).sort(byPath),
    stale: Object.keys(manifest.seconds).filter((file) => !known.has(file)).sort(byPath),
  };
}

export function splitDbTests(count, files = listDbTests(), manifest = readDbManifest()) {
  const { weights, median, missing, stale } = weigh([...new Set(files)], manifest);
  const split = splitByWeight(files, count, weights);
  return {
    shards: split.shards.map(({ shard, specs, weight }) => ({ shard, specs, seconds: weight })),
    median,
    missing,
    stale,
    oversized: split.oversized,
  };
}

export function formatSplit(split) {
  const minutes = (seconds) => (seconds / 60).toFixed(1);
  const lines = split.shards.map((shard) => `shard ${shard.shard}: ${minutes(shard.seconds)} min, ${shard.specs.length} files`);
  const times = split.shards.map((shard) => shard.seconds);
  const fastest = Math.min(...times);
  if (fastest > 0) lines.push(`slowest/fastest: ${(Math.max(...times) / fastest).toFixed(2)}`);
  if (split.missing.length)
    lines.push(`not in the manifest, weighted at the median ${split.median}s:`, ...split.missing.map((file) => `  ${file}`));
  if (split.stale.length) lines.push("manifest entries for missing files, ignored:", ...split.stale.map((file) => `  ${file}`));
  for (const file of split.oversized)
    lines.push(`warning: ${file} alone is longer than an average shard and limits the balance`);
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? Number(args.splice(i, 2)[1]) : undefined;
  };
  const split = splitDbTests(option("--shards") ?? 2);
  const only = option("--shard");
  if (only) console.log(split.shards[only - 1]?.specs.join("\n") ?? "");
  else console.log(formatSplit(split));
}
