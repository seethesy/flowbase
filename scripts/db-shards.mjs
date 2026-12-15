// Splits the DB test files (tests/db/**/*.test.ts) across the CI
// `db (k)` jobs by recorded duration, with the e2e shards' time-balanced splitter. Whole files are
// assigned; every file lands in exactly one shard, and a new file (no timing
// yet) is weighted at the median, so it needs no workflow edit.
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
import { formatSplit, splitSpecs } from "./e2e-shards.mjs";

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

export const splitDbTests = (count, files = listDbTests(), manifest = readDbManifest()) => splitSpecs(files, count, manifest);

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
