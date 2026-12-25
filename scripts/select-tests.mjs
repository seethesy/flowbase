// Decides how much CI a run does, for every suite.
//
// Three tiers:
// - full: a push to `main` (the PR just merged) and a manual run run every
//   suite: full Vitest, both DB shards, every Playwright shard.
// - affected: a normal PR push runs the tests that cover what the PR changes.
//   Vitest runs `vitest related` on the changed files plus the test files
//   `relatedTests` adds; Playwright runs the selection (smoke plus the
//   changed areas, scripts/select-e2e.mjs). Shared test or build config runs a
//   suite in full: when in doubt, test everything.
// - merge-sync: a push whose new commits are all merges (`main` merged into the
//   branch to resolve a conflict), on top of a head whose `ci-ok` passed, runs
//   the essentials: `static`, the smoke specs on one shard, and Vitest related
//   to the files the merge changed by hand (they differ from every parent).
//   No DB tests. Anything else falls back to the affected tier.
//
// In the affected tier the spec files the branch itself adds or changes also
// run in a job of their own, the lane: apart from the shards, which still run
// every file, and up to three times in a row (scripts/e2e-ci.mjs).
//
// CLI (CI's `changes` job): reads EVENT, BASE_SHA, HEAD_SHA, BEFORE_SHA and
// PREV_OK from the environment, prints `key=value` lines for $GITHUB_OUTPUT
// and writes what it chose, and why, to $GITHUB_STEP_SUMMARY.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { testCounts } from "./e2e-shards.mjs";
import { FULL_SHARDS, fullSuite, globToRegExp, listSpecs, readMap, selectSpecs, shardMatrix } from "./select-e2e.mjs";

export const DB_SHARDS = 2;

// The lane: up to `repeatedFiles` spec files run `passes` times, up to
// `maxFiles` once. With more files, or none, there is no lane.
export const LANE = { repeatedFiles: 10, maxFiles: 30, passes: 3 };

// Changes no test can notice.
// changelog/unreleased/ entries are read only by a Release and by
// tests/core/changelog.test.ts, which scans the folder.
export const NO_TESTS = ["**/*.md", "docs/**", ".gitattributes", ".ignore", "changelog/**"];
// Config every Vitest suite depends on: a change runs all of them in full.
export const VITEST_FULL = [
  "package.json",
  "package-lock.json",
  ".node-version",
  "vite.config.ts",
  "vitest*.ts",
  "tsconfig*.json",
  "tests/setup.ts",
  ".github/workflows/**",
  "scripts/select-tests.mjs",
];
// The schema, migrations and DB test harness: a change runs the DB suite in full.
// So does shared/: the Worker imports it nearly everywhere, so `vitest related`
// picks almost every DB file, and in one job, run twice, that passes the job's
// 10 minutes; the full mode splits them over two jobs.
export const DB_FULL = ["drizzle/**", "worker/db/**", "shared/**", "tests/db/global-setup.ts", "tests/db/test-database.ts"];
// Only these can affect a DB test; a screen-only change runs none.
export const DB_IRRELEVANT = ["src/**", "public/**", "index.html", "tests/e2e/**"];

const CODE = /\.(?:[cm]?[jt]sx?)$/;
// A test that scans folders or the git index finds its inputs at run time,
// not through imports, so `vitest related` cannot tell when it is affected.
const SCANS_TREE = /\b(?:readdirSync|globSync)\b|ls-files/;
const READS_FILES = /\b(?:readFileSync|readdirSync|globSync)\b/;

const matches = (file, globs) => globs.some((glob) => globToRegExp(glob).test(file));

// Every Vitest file (unit, Worker and DB) with its source.
export function readTests(root = ".") {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (path !== "tests/e2e") walk(path);
      } else if (/\.test\.tsx?$/.test(entry.name)) {
        const source = readFileSync(join(root, path), "utf8");
        // A test that hands the work to a build script (scripts/*.mjs) that
        // reads source files, such as the page-layout coverage, scans too.
        const scripts = [...source.matchAll(/from "(?:\.\.\/)+(scripts\/[\w.-]+\.mjs)"/g)]
          .map((match) => join(root, match[1]))
          .filter((script) => existsSync(script))
          .map((script) => readFileSync(script, "utf8"));
        out.push({ path, source, scans: SCANS_TREE.test(source) || scripts.some((script) => READS_FILES.test(script)) });
      }
    }
  };
  walk("tests");
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

// Test files `vitest related` cannot find from the changed files' imports:
// changed tests, tests that name a changed file (a fixture, JSON manifest, CSS,
// SQL migration, or a source file they read as text), and tests that scan the
// source tree. Runs only when something testable changed.
export function relatedTests(changed, tests) {
  const relevant = changed.filter((file) => !matches(file, NO_TESTS));
  if (!relevant.length) return [];
  const names = [...new Set(relevant.map((file) => basename(file)))];
  const chosen = new Set();
  for (const test of tests) {
    if (relevant.includes(test.path) || (test.scans ?? SCANS_TREE.test(test.source)) || names.some((name) => test.source.includes(name)))
      chosen.add(test.path);
  }
  return [...chosen].sort();
}

// Per suite: "full", "related" or "skip".
export function vitestPlan(changed, { db = true } = {}) {
  const relevant = changed.filter((file) => !matches(file, NO_TESTS));
  if (!relevant.length) return { unit: "skip", db: "skip" };
  const unit = relevant.some((file) => matches(file, VITEST_FULL)) ? "full" : "related";
  let dbMode = "skip";
  if (db) {
    if (unit === "full" || relevant.some((file) => matches(file, DB_FULL))) dbMode = "full";
    else if (relevant.some((file) => !matches(file, DB_IRRELEVANT))) dbMode = "related";
  }
  return { unit, db: dbMode };
}

export const dbShards = (mode) =>
  mode === "full"
    ? Array.from({ length: DB_SHARDS }, (_, i) => ({ shard: i + 1, total: DB_SHARDS }))
    : mode === "related"
      ? [{ shard: 1, total: 1 }]
      : [];

// The tier for this run. `mergeSync` is the result of mergeOnlyPush (null when
// the push does not qualify), `prevOk` whether the previous head's ci-ok passed.
export function chooseTier({ event, mergeSync, prevOk }) {
  if (event !== "pull_request") return "full";
  if (mergeSync && prevOk) return "merge-sync";
  return "affected";
}

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

// When every commit this push added to the branch (not already on the base) is
// a merge, returns the files the merges changed by hand: their combined diff,
// files that differ from every parent, which is where conflicts were resolved.
// Returns null for a force-push, a first push, or any non-merge commit.
export function mergeOnlyPush({ base, before, head, cwd = "." }) {
  if (!before || /^0+$/.test(before)) return null;
  try {
    git(["merge-base", "--is-ancestor", before, head], cwd);
  } catch {
    return null;
  }
  const added = lines(git(["rev-list", head, `^${before}`, `^${base}`], cwd));
  const merges = new Set(lines(git(["rev-list", "--merges", head, `^${before}`, `^${base}`], cwd)));
  if (!added.length || added.some((sha) => !merges.has(sha))) return null;
  const resolved = new Set();
  for (const sha of added)
    for (const file of lines(git(["diff-tree", "--cc", "--no-commit-id", "--name-only", "-r", sha], cwd))) resolved.add(file);
  return [...resolved].sort();
}

// The lane for these changed files: { specs, passes, changed }, where `changed`
// counts the changed spec files. Only files that are spec files now count: not a
// deleted one, and not a helper, however many specs import it. No lane: 0 passes.
export function lanePlan(changed, specs) {
  const own = specs.filter((spec) => changed.includes(spec));
  if (!own.length || own.length > LANE.maxFiles) return { specs: [], passes: 0, changed: own.length };
  return { specs: own, passes: own.length > LANE.repeatedFiles ? 1 : LANE.passes, changed: own.length };
}

// The whole plan: { tier, changed, e2e: Selection, lane, unit, db, dbShards, related }.
// `counts` (tests per spec file) is read from the files unless given.
export function plan({ tier, changed, map, specs, counts = testCounts(specs), tests, exists = existsSync }) {
  if (tier === "full") {
    return { tier, changed: [], e2e: fullSuite(specs, counts), lane: lanePlan([], specs), unit: "full", db: "full", dbShards: dbShards("full"), related: [] };
  }
  const suites = vitestPlan(changed, { db: tier !== "merge-sync" });
  const related = [...new Set([...changed.filter((file) => CODE.test(file) && exists(file)), ...relatedTests(changed, tests)])].sort();
  const lane = lanePlan(tier === "affected" ? changed : [], specs);
  let e2e;
  if (tier === "merge-sync") {
    const smoke = specs.filter((spec) => matches(spec, map.smoke));
    e2e = { mode: "selected", specs: smoke, shards: shardMatrix(smoke, 1, counts) };
  } else {
    e2e = selectSpecs(changed, map, { draft: true, specs, counts });
    // The lane takes a machine of its own, so the full suite leaves it one.
    if (lane.passes && e2e.mode === "full") e2e = fullSuite(specs, counts, FULL_SHARDS - 1);
  }
  return { tier, changed, e2e, lane, unit: suites.unit, db: suites.db, dbShards: dbShards(suites.db), related };
}

const WHY = {
  full: "Full suite: a push to `main` (merged PR) or a manual run.",
  affected: "Affected tests: the tests that cover this PR's changed files.",
  "merge-sync": "Merge sync: this push only merged other branches in, after a passing run. Essentials only: static checks, smoke specs, and tests related to the files changed by hand in the merge.",
};

export function summary(result) {
  const out = [`### CI scope: ${result.tier}`, "", WHY[result.tier], ""];
  if (result.tier !== "full") {
    out.push(`Changed files considered: ${result.changed.length}`, "");
  }
  out.push(`- Vitest (unit + Worker): ${result.unit}`);
  out.push(`- Vitest DB: ${result.db}${result.db === "full" ? ` on ${DB_SHARDS} shards` : ""}`);
  const e2e = result.e2e;
  out.push(`- Playwright: ${e2e.mode}${e2e.mode === "selected" ? ` (${e2e.specs.length} spec files on ${e2e.shards.length} shard${e2e.shards.length === 1 ? "" : "s"})` : e2e.mode === "full" ? ` on ${e2e.shards.length} shards` : ""}`);
  const lane = result.lane;
  if (result.tier === "affected") {
    out.push(lane.passes
      ? `- Lane (this branch's own spec files, read it first): ${lane.specs.length} spec file${lane.specs.length === 1 ? "" : "s"}, ${lane.passes === 1 ? "once" : `${lane.passes} times`}`
      : `- Lane: none, ${lane.changed ? `${lane.changed} spec files changed and it takes ${LANE.maxFiles} at most` : "no spec file changed"}`);
    out.push(...lane.specs.map((spec) => `  - \`${spec}\``));
  }
  if (result.unit === "related" || result.db === "related") {
    out.push("", "<details><summary>Files passed to <code>vitest related</code></summary>", "", ...result.related.map((file) => `- \`${file}\``), "", "</details>");
  }
  if (e2e.mode === "selected") {
    out.push("", "<details><summary>Playwright specs</summary>", "", ...e2e.specs.map((spec) => `- \`${spec}\``), "", "</details>");
  }
  out.push("", "The full suite runs on `main` after merge. To run it on this branch first: Actions → Platform quality → Run workflow.");
  return out.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { EVENT, BASE_SHA, HEAD_SHA, BEFORE_SHA, PREV_OK, GITHUB_STEP_SUMMARY } = process.env;
  const mergeSync = EVENT === "pull_request" ? mergeOnlyPush({ base: BASE_SHA, before: BEFORE_SHA, head: HEAD_SHA }) : null;
  const tier = chooseTier({ event: EVENT, mergeSync, prevOk: PREV_OK === "true" });
  const changed = tier === "merge-sync"
    ? mergeSync
    : tier === "affected"
      ? lines(git(["diff", "--name-only", `${BASE_SHA}...${HEAD_SHA}`])).map((file) => file.replace(/\\/g, "/"))
      : [];
  const result = plan({ tier, changed, map: readMap(), specs: listSpecs(), tests: readTests() });
  console.log(`tier=${result.tier}`);
  console.log(`mode=${result.e2e.mode}`);
  console.log(`specs=${result.e2e.specs.join(" ")}`);
  console.log(`shards=${JSON.stringify(result.e2e.shards)}`);
  console.log(`lane=${result.lane.specs.join(" ")}`);
  console.log(`lane_passes=${result.lane.passes}`);
  console.log(`unit=${result.unit}`);
  console.log(`db=${result.db}`);
  console.log(`db_shards=${JSON.stringify(result.dbShards)}`);
  console.log(`related=${result.related.join(" ")}`);
  const text = summary(result);
  console.error(text);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${text}\n`);
}
