// Aggregates the per-spec duration records that every CI e2e shard
// uploads (tests/e2e/timing-reporter.ts, artifacts `e2e-timings-<run>-<attempt>-<shard>`).
//
// CLI:
//   node scripts/e2e-timings.mjs summary [--full] <artifact folder>...
// prints one row per spec file: median seconds across the given runs and the
// retry rate. --full keeps only runs that covered every spec (a full-suite run
// with every shard's record present and no test left unrun).
//   node scripts/e2e-timings.mjs manifest <artifact folder>...
// rebuilds the timing manifest tests/e2e/timings.json, the median
// seconds per spec file over the complete full-suite runs given, and prints
// the predicted 8-shard split.
//   node scripts/e2e-timings.mjs refresh [--runs 5] [--repo owner/name]
// downloads the duration artifacts of the most recent complete
// full-suite CI runs with `gh` and rebuilds the manifest from them. It starts
// no CI run, and says so when the manifest does not change.
//   node scripts/e2e-timings.mjs report <artifact folder>
// (CI's `ci-ok` job) writes each shard's predicted and actual minutes
// to the job summary and warns when the slowest shard is more than 25% slower
// than the fastest.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { formatSplit, MANIFEST, readManifest, splitSpecs, weigh } from "./e2e-shards.mjs";
import { listSpecs } from "./select-e2e.mjs";

const round = (value) => Math.round(value * 10) / 10;

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Every record (version 1) in the given files or folders, searched recursively.
export function readRecords(paths) {
  const records = [];
  const visit = (path) => {
    if (statSync(path).isDirectory()) {
      for (const entry of readdirSync(path).sort()) visit(join(path, entry));
      return;
    }
    if (!path.endsWith(".json")) return;
    const record = JSON.parse(readFileSync(path, "utf8"));
    if (record?.version === 1 && Array.isArray(record.files)) records.push(record);
  };
  for (const path of paths) visit(path);
  return records;
}

// Groups shard records into runs. A run is `full` when it ran the full suite,
// every shard's record is present and no test was left unrun (maxFailures).
export function groupRuns(records) {
  const runs = new Map();
  for (const record of records) {
    const id = `${record.run ?? "local"}-${record.attempt ?? 1}`;
    const run = runs.get(id) ?? { id, mode: record.mode, shards: record.shards, records: [] };
    // A re-downloaded shard counts once.
    if (!run.records.some((other) => other.shard === record.shard)) run.records.push(record);
    runs.set(id, run);
  }
  return [...runs.values()]
    .map((run) => {
      run.records.sort((a, b) => a.shard - b.shard);
      const unrun = run.records.some((record) =>
        record.files.some((file) => file.tests.some((test) => test.outcome === "notrun")));
      return { ...run, full: run.mode === "full" && run.records.length === run.shards && !unrun };
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

// Per spec file in one run: seconds is the sum of each test's final attempt
// (the passing one when it passed or was flaky); a retried test counts once.
export function fileStats(run) {
  const stats = new Map();
  for (const record of run.records)
    for (const file of record.files) {
      const stat = stats.get(file.spec) ?? { seconds: 0, tests: 0, retries: 0, flaky: 0, failed: 0 };
      for (const test of file.tests) {
        stat.seconds += test.seconds;
        stat.tests += 1;
        stat.retries += test.retries;
        if (test.outcome === "flaky") stat.flaky += 1;
        if (test.outcome === "failed") stat.failed += 1;
      }
      stats.set(file.spec, stat);
    }
  return stats;
}

export function summarize(records, { full = false } = {}) {
  const all = groupRuns(records);
  const runs = full ? all.filter((run) => run.full) : all;
  const perFile = new Map();
  for (const run of runs)
    for (const [spec, stat] of fileStats(run)) {
      const entry = perFile.get(spec) ?? { seconds: [], tests: 0, retries: 0, flaky: 0, failed: 0 };
      entry.seconds.push(stat.seconds);
      entry.tests += stat.tests;
      entry.retries += stat.retries;
      entry.flaky += stat.flaky;
      entry.failed += stat.failed;
      perFile.set(spec, entry);
    }
  const rows = [...perFile.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([spec, entry]) => ({
      spec,
      runs: entry.seconds.length,
      medianSeconds: round(median(entry.seconds)),
      // Retries per test run: 0.1 means one retry in ten test runs.
      retryRate: entry.tests ? Math.round((entry.retries / entry.tests) * 1000) / 1000 : 0,
      flaky: entry.flaky,
      failed: entry.failed,
    }));
  return {
    runs: runs.map((run) => ({
      id: run.id,
      full: run.full,
      shards: run.records.length,
      // What the shards' Playwright steps took, and what the spec rows add up to.
      playwrightSeconds: round(run.records.reduce((sum, record) => sum + record.seconds, 0)),
      specSeconds: round([...fileStats(run).values()].reduce((sum, stat) => sum + stat.seconds, 0)),
    })),
    ignored: all.filter((run) => !runs.includes(run)).map((run) => run.id),
    rows,
    totalSeconds: round(rows.reduce((sum, row) => sum + row.medianSeconds, 0)),
  };
}

export function formatSummary(summary) {
  const lines = ["spec\truns\tmedian_s\tretry_rate\tflaky\tfailed"];
  for (const row of summary.rows)
    lines.push([row.spec, row.runs, row.medianSeconds.toFixed(1), row.retryRate.toFixed(3), row.flaky, row.failed].join("\t"));
  lines.push(`total\t\t${summary.totalSeconds.toFixed(1)}`);
  lines.push("");
  for (const run of summary.runs)
    lines.push(`run ${run.id}: ${run.shards} shard(s), spec total ${run.specSeconds}s, Playwright ${run.playwrightSeconds}s${run.full ? " (full suite)" : ""}`);
  if (summary.ignored.length) lines.push(`ignored (not a complete full-suite run): ${summary.ignored.join(", ")}`);
  return lines.join("\n");
}

const MANIFEST_COMMENT =
  "median Playwright seconds per spec file over recent full-suite CI runs. Generated by `node scripts/e2e-timings.mjs refresh`; do not edit by hand.";

// The manifest from the complete full-suite runs in the records; null when
// there are none. Seconds are medians, keys and runs sorted, so the same runs
// always give the same file.
export function buildManifest(records) {
  const summary = summarize(records, { full: true });
  if (!summary.runs.length) return null;
  return {
    $comment: MANIFEST_COMMENT,
    runs: summary.runs.map((run) => run.id),
    seconds: Object.fromEntries(summary.rows.map((row) => [row.spec, row.medianSeconds])),
  };
}

export const manifestText = (manifest) => `${JSON.stringify(manifest, null, 2)}\n`;

// Writes the manifest; returns false when the file already holds exactly it.
export function writeManifest(manifest, root = ".") {
  const path = join(root, MANIFEST);
  const text = manifestText(manifest);
  if (existsSync(path) && readFileSync(path, "utf8") === text) return false;
  writeFileSync(path, text);
  return true;
}

export function saveManifest(records, root = ".") {
  const manifest = buildManifest(records);
  if (!manifest) {
    console.error("No complete full-suite run in the given records; the manifest is unchanged.");
    return false;
  }
  const changed = writeManifest(manifest, root);
  console.log(changed
    ? `Wrote ${MANIFEST} from ${manifest.runs.length} run(s): ${manifest.runs.join(", ")}.`
    : `${MANIFEST} is unchanged: the runs give the same timings.`);
  console.log(formatSplit(splitSpecs(listSpecs(root), 8, readManifest(root))));
  return changed;
}

// Above this slowest/fastest ratio of actual shard times, the manifest has
// drifted; run-to-run noise alone is about 10 to 15%.
export const IMBALANCE_WARNING = 1.25;
const minutes = (seconds) => (seconds == null ? "–" : (seconds / 60).toFixed(1));

// The job-summary report for one CI run's shard records.
export function shardReport(records, { specs, manifest }) {
  const [run] = groupRuns(records).slice(-1);
  const byShard = new Map((run?.records ?? []).map((record) => [record.shard, record]));
  const count = run?.shards ?? 0;
  const rows = Array.from({ length: count }, (_, i) => byShard.get(i + 1));
  const present = rows.filter(Boolean);
  const times = present.map((record) => record.seconds);
  const ratio = times.length > 1 && Math.min(...times) > 0 ? Math.max(...times) / Math.min(...times) : 1;
  // A failing shard stops early or retries, so only a passing run is judged.
  const comparable = count > 1 && present.length === count && present.every((record) => record.status === "passed");
  const untimed = weigh(specs, manifest).missing;
  const lines = [
    "### Playwright shard times",
    "",
    "| Shard | Predicted min | Actual min | Result |",
    "|---|---|---|---|",
    ...rows.map((record, i) => record
      ? `| ${i + 1} | ${minutes(record.predictedSeconds)} | ${minutes(record.seconds)} | ${record.status} |`
      : `| ${i + 1} | – | – | no timing record |`),
    "",
    `Slowest/fastest: **${ratio.toFixed(2)}** (warning above ${IMBALANCE_WARNING}).`,
  ];
  if (untimed.length)
    lines.push("", `Spec files not in \`${MANIFEST}\` (placed at the median weight until the next refresh):`, "", ...untimed.map((spec) => `- \`${spec}\``));
  return { markdown: `${lines.join("\n")}\n`, ratio, warn: comparable && ratio > IMBALANCE_WARNING, untimed };
}

export function report(paths, { root = ".", summaryFile = process.env.GITHUB_STEP_SUMMARY } = {}) {
  const result = shardReport(readRecords(paths), { specs: listSpecs(root), manifest: readManifest(root) });
  if (summaryFile) appendFileSync(summaryFile, result.markdown);
  else console.log(result.markdown);
  if (result.warn)
    console.log(`::warning title=Playwright shards out of balance::The slowest shard took ${result.ratio.toFixed(2)}x the fastest. Refresh the timing manifest: node scripts/e2e-timings.mjs refresh (docs/development.md).`);
  return result;
}

const runGh = (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

function originRepo() {
  const url = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  const match = url.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!match) throw new Error(`Cannot tell the GitHub repository from ${url}; pass --repo owner/name.`);
  return match[1];
}

// Rebuilds the manifest from the newest `runs` complete full-suite CI runs.
export function refresh({ runs = 5, repo, root = ".", gh = runGh, pages = 3 } = {}) {
  const name = repo ?? originRepo();
  const dir = mkdtempSync(join(tmpdir(), "e2e-timings-"));
  const chosen = [];
  try {
    for (let page = 1; page <= pages && chosen.length < runs; page++) {
      const list = JSON.parse(gh(["api", `repos/${name}/actions/workflows/ci.yml/runs?status=completed&per_page=100&page=${page}`]));
      for (const run of list.workflow_runs ?? []) {
        if (chosen.length >= runs) break;
        const artifacts = JSON.parse(gh(["api", `repos/${name}/actions/runs/${run.id}/artifacts?per_page=100`]));
        if (!(artifacts.artifacts ?? []).some((artifact) => artifact.name.startsWith(`e2e-timings-${run.id}-`) && !artifact.expired)) continue;
        const target = join(dir, String(run.id));
        gh(["run", "download", String(run.id), "-R", name, "-p", `e2e-timings-${run.id}-*`, "-D", target]);
        const full = groupRuns(readRecords([target])).filter((group) => group.full);
        // The latest complete attempt of the run.
        if (full.length) chosen.push(...full.at(-1).records);
        if (full.length) console.log(`Using run ${run.id} (${run.html_url ?? ""}).`);
      }
      if (!(list.workflow_runs ?? []).length) break;
    }
    const found = groupRuns(chosen).length;
    if (found < runs) console.warn(`Found ${found} complete full-suite run(s) with timings; wanted ${runs}.`);
    return saveManifest(chosen, root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const USAGE = `Usage:
  node scripts/e2e-timings.mjs summary [--full] <artifact folder>...
  node scripts/e2e-timings.mjs manifest <artifact folder>...
  node scripts/e2e-timings.mjs refresh [--runs 5] [--repo owner/name]
  node scripts/e2e-timings.mjs report <artifact folder>`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, ...rest] = process.argv.slice(2);
  const option = (name) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest.splice(i, 2)[1] : undefined;
  };
  const runs = Number(option("--runs") ?? 5);
  const repo = option("--repo");
  const flags = new Set(rest.filter((arg) => arg.startsWith("--")));
  const paths = rest.filter((arg) => !arg.startsWith("--"));
  if (command === "summary" && paths.length)
    console.log(formatSummary(summarize(readRecords(paths), { full: flags.has("--full") })));
  else if (command === "manifest" && paths.length) saveManifest(readRecords(paths));
  else if (command === "refresh") refresh({ runs, repo });
  else if (command === "report" && paths.length) report(paths);
  else {
    console.error(USAGE);
    process.exit(2);
  }
}
