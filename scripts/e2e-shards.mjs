// Splits Playwright spec files across N shards by the number of tests in each.
//
// A spec file weighs as much as the `test(` and `databaseTest(` calls its
// source holds (a test written once inside a loop counts once). The count
// comes from the file itself, so it never goes stale and a new spec file needs
// no other change. The few files in SLOW_SPECS weigh more. Whole spec files are assigned, never split:
// `fullyParallel` is false and the tests in a file share state. The split is
// deterministic: the same files and shard count give the same shards.
//
// `splitByWeight` is the splitter itself; scripts/db-shards.mjs uses it with
// the DB files' recorded seconds.
//
// CLI:
//   node scripts/e2e-shards.mjs [--shards 15] [spec ...]
// prints each shard's tests and spec files.
//   node scripts/e2e-shards.mjs --shards 15 --shard 3
// prints only shard 3's spec files, one per line, to run it locally.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The whole suite's shards. Not more: GitHub runs 20 jobs of this account at a
// time, and a Release holds one of them while it waits for its own run.
export const FULL_SHARDS = 15;

const round = (value) => Math.round(value * 10) / 10;
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function listSpecs(root = ".") {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".spec.ts")) out.push(path);
    }
  };
  walk("tests/e2e");
  return out.sort();
}

// The tests a spec's source declares: `test(` and `databaseTest(`, not
// `test.describe(`, `test.skip(` or another member call.
export const countTests = (source) => source.match(/(?<![\w.])(?:test|databaseTest)\(/g)?.length ?? 0;

// Spec files that take far longer than their count says, because a test opens every
// screen or a loop makes most of the tests: how many average tests each takes as long
// as. Two of them on one shard would bring it to its time limit.
// `node scripts/e2e-timings.mjs summary` shows the seconds of each file.
export const SLOW_SPECS = new Map([
  ["tests/e2e/settings/default-styling.spec.ts", 70],
  ["tests/e2e/settings/page-grid-every-screen.spec.ts", 26],
  ["tests/e2e/settings/edit-every-card.spec.ts", 26],
]);

// Tests per spec file, read from the files; a file with none still weighs 1.
export function testCounts(specs, root = ".") {
  return new Map(specs.map((spec) => [spec, SLOW_SPECS.get(spec) ?? Math.max(1, countTests(readFileSync(join(root, spec), "utf8")))]));
}

const total = (shard, weights) => shard.reduce((sum, file) => sum + weights.get(file), 0);
const lightest = (loads) => loads.reduce((best, load, i) => (load < loads[best] ? i : best), 0);
const heaviest = (loads) => loads.reduce((best, load, i) => (load > loads[best] ? i : best), 0);

// Heaviest file first onto the lightest shard, then moves and swaps between
// the heaviest and lightest shard while they lower the heaviest. `weights`
// maps every file to a number.
export function splitByWeight(files, count, weights) {
  const unique = [...new Set(files)].sort(byPath);
  const n = Math.max(1, Math.floor(count));
  const shards = Array.from({ length: n }, () => []);
  const loads = Array(n).fill(0);
  for (const file of [...unique].sort((a, b) => weights.get(b) - weights.get(a) || byPath(a, b))) {
    const i = lightest(loads);
    shards[i].push(file);
    loads[i] += weights.get(file);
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
    shards[hi] = shards[hi].filter((file) => file !== best.a);
    shards[lo].push(best.a);
    if (best.b) {
      shards[lo] = shards[lo].filter((file) => file !== best.b);
      shards[hi].push(best.b);
    }
    loads[hi] = total(shards[hi], weights);
    loads[lo] = total(shards[lo], weights);
  }
  const average = loads.reduce((sum, load) => sum + load, 0) / n;
  return {
    shards: shards.map((list, i) => ({ shard: i + 1, specs: list.sort(byPath), weight: round(loads[i]) })),
    // A file heavier than an average shard caps how evenly the split can balance.
    oversized: n > 1 ? unique.filter((file) => weights.get(file) > average).sort(byPath) : [],
  };
}

// The spec files on `count` shards, each shard with its number of tests.
// `counts` (tests per spec) is read from the files unless given.
export function splitSpecs(specs, count, counts = testCounts(specs)) {
  const split = splitByWeight(specs, count, counts);
  return {
    shards: split.shards.map(({ shard, specs: list, weight }) => ({ shard, specs: list, tests: weight })),
    oversized: split.oversized,
  };
}

export function formatSplit(split) {
  const lines = split.shards.map((shard) => `shard ${shard.shard}: ${shard.tests} tests, ${shard.specs.length} spec files`);
  const tests = split.shards.map((shard) => shard.tests);
  const fewest = Math.min(...tests);
  if (fewest > 0) lines.push(`most/fewest tests: ${(Math.max(...tests) / fewest).toFixed(2)}`);
  for (const spec of split.oversized)
    lines.push(`warning: ${spec} alone holds more tests than an average shard and limits the balance`);
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? Number(args.splice(i, 2)[1]) : undefined;
  };
  const count = option("--shards") ?? FULL_SHARDS;
  const only = option("--shard");
  const split = splitSpecs(args.length ? args : listSpecs(), count);
  if (only) console.log(split.shards[only - 1]?.specs.join("\n") ?? "");
  else console.log(formatSplit(split));
}
