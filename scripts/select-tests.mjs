// Decides how much CI a run does, for every suite.
//
// A suite (frontend and Worker Vitest, the DB tests, the browser tests) runs
// whole or not at all: no run picks a part of one by the files that changed.
// Four tiers:
// - full: a manual run, and a push to `main` (the PR just merged) whose files
//   no earlier run has passed: every suite.
// - taken-over: a push to `main` whose files already passed every suite in an
//   earlier run (scripts/ci-takeover.mjs): no suite runs again, and the
//   summary links the run whose result it takes over. `static` still runs.
// - affected: a normal PR push runs every suite its changed files can affect.
//   That is all of them, unless every changed file is on a list of files that
//   cannot affect a suite: NO_TESTS for every suite, DB_IRRELEVANT for the DB
//   tests (screens and browser tests), BROWSER_IRRELEVANT
//   (scripts/select-e2e.mjs) for the browser tests. A run that leaves a suite
//   out is not taken over on `main`, which then runs every suite.
// - merge-sync: a push whose new commits are all merges (`main` merged into the
//   branch to resolve a conflict), on top of a head whose `ci-ok` passed, runs
//   the essentials: `static`, the smoke specs on one shard, and both Vitest
//   suites when the merge changed a file by hand (it differs from every
//   parent). No DB tests. Anything else falls back to the affected tier.
//
// In the affected tier the spec files the branch itself adds or changes also
// run in a job of their own, the lane: apart from the shards, which still run
// every file, and up to three times in a row (scripts/e2e-ci.mjs).
//
// CLI (CI's `changes` job): reads EVENT, BASE_SHA, HEAD_SHA, BEFORE_SHA,
// PREV_OK and TAKEN_OVER from the environment, prints `key=value` lines for
// $GITHUB_OUTPUT and writes what it chose, and why, to $GITHUB_STEP_SUMMARY.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { testCounts } from "./e2e-shards.mjs";
import { FULL_SHARDS, NO_SUITE, affectsBrowser, fullSuite, globToRegExp, listSpecs, smokeSuite } from "./select-e2e.mjs";

export const DB_SHARDS = 2;

// The lane: up to `repeatedFiles` spec files run `passes` times, up to
// `maxFiles` once. With more files, or none, there is no lane.
export const LANE = { repeatedFiles: 10, maxFiles: 30, passes: 3 };

// Changes no test can notice.
// changelog/unreleased/ entries are read only by a Release and by
// tests/core/changelog.test.ts, which scans the folder.
export const NO_TESTS = ["**/*.md", "docs/**", ".gitattributes", ".ignore", "changelog/**"];

// Changes the DB tests cannot notice: they import no screen and no browser test.
export const DB_IRRELEVANT = ["src/**", "public/**", "index.html", "tests/e2e/**"];

const matches = (file, globs) => globs.some((glob) => globToRegExp(glob).test(file));

// Per suite, for these changed files: "full" or "skip".
export function suitePlan(changed) {
  const relevant = changed.filter((file) => !matches(file, NO_TESTS));
  return {
    unit: relevant.length ? "full" : "skip",
    db: relevant.some((file) => !matches(file, DB_IRRELEVANT)) ? "full" : "skip",
    e2e: affectsBrowser(relevant) ? "full" : "skip",
  };
}

// The whole DB suite runs in two jobs.
export const dbShards = (mode) =>
  mode === "full" ? Array.from({ length: DB_SHARDS }, (_, i) => ({ shard: i + 1, total: DB_SHARDS })) : [];

// The tier for this run. `mergeSync` is the result of mergeOnlyPush (null when
// the push does not qualify), `prevOk` whether the previous head's ci-ok
// passed, and `takenOver` whether an earlier run passed these files
// (scripts/ci-takeover.mjs). Only a push to `main` takes a result over: a
// manual run always tests, and so does the run a Release starts for its own
// commit.
export function chooseTier({ event, mergeSync, prevOk, takenOver = false }) {
  if (event === "push" && takenOver) return "taken-over";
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

// The whole plan: { tier, changed, e2e: Selection, lane, unit, db, dbShards,
// whole, takenOver }. `whole` says that this run tests every suite in full
// itself, so a later run on the same files may take its result over;
// `takenOver` is the earlier run a taken-over run answers with.
// `counts` (tests per spec file) is read from the files unless given.
export function plan({ tier, changed, specs, counts = testCounts(specs), takenOver = null }) {
  const noLane = lanePlan([], specs);
  if (tier === "full")
    return { tier, changed: [], e2e: fullSuite(specs, counts), lane: noLane, unit: "full", db: "full", dbShards: dbShards("full"), whole: true, takenOver: null };
  if (tier === "taken-over")
    return { tier, changed: [], e2e: NO_SUITE, lane: noLane, unit: "skip", db: "skip", dbShards: [], whole: false, takenOver };
  const suites = suitePlan(changed);
  if (tier === "merge-sync")
    return { tier, changed, e2e: smokeSuite(specs, counts), lane: noLane, unit: suites.unit, db: "skip", dbShards: [], whole: false, takenOver: null };
  const lane = lanePlan(changed, specs);
  // The lane takes a machine of its own, so the whole suite leaves it one.
  const e2e = suites.e2e === "full" ? fullSuite(specs, counts, lane.passes ? FULL_SHARDS - 1 : FULL_SHARDS) : NO_SUITE;
  const whole = suites.unit === "full" && suites.db === "full" && suites.e2e === "full";
  return { tier, changed, e2e, lane, unit: suites.unit, db: suites.db, dbShards: dbShards(suites.db), whole, takenOver: null };
}

const WHY = {
  full: "Full suite: a manual run, or a push to `main` (merged PR) whose files no earlier run has passed.",
  "taken-over": "Taken over: an earlier run tested these same files in full and passed, so no suite runs again.",
  affected: "Affected suites: each suite this PR's changed files can affect runs whole; a suite none of them can affect is left out.",
  "merge-sync": "Merge sync: this push only merged other branches in, after a passing run. Essentials only: static checks, the smoke specs, and both Vitest suites when the merge changed a file by hand.",
};

export function summary(result) {
  const out = [`### CI scope: ${result.tier}`, "", WHY[result.tier], ""];
  if (result.tier === "taken-over") {
    const run = result.takenOver;
    out.push(
      `The result comes from [run ${run.id}](${run.url}) (${run.event === "pull_request" ? "pull request" : run.event} on \`${run.branch}\`, finished ${run.finishedAt}): it checked out the same tree \`${run.tree}\`, ran every suite whole, and its \`ci-ok\` passed.`,
      "",
      "`static` runs on every commit of `main`. To test this commit again: Actions → Platform quality → Run workflow.",
    );
    return out.join("\n");
  }
  if (result.tier !== "full") {
    out.push(`Changed files considered: ${result.changed.length}`, "");
  }
  out.push(`- Vitest (unit + Worker): ${result.unit}`);
  out.push(`- Vitest DB: ${result.db}${result.db === "full" ? ` on ${DB_SHARDS} shards` : ""}`);
  const e2e = result.e2e;
  out.push(`- Playwright: ${e2e.mode}${e2e.mode === "smoke" ? ` (${e2e.specs.length} spec files on 1 shard)` : e2e.mode === "full" ? ` on ${e2e.shards.length} shards` : ""}`);
  const lane = result.lane;
  if (result.tier === "affected") {
    out.push(lane.passes
      ? `- Lane (this branch's own spec files, read it first): ${lane.specs.length} spec file${lane.specs.length === 1 ? "" : "s"}, ${lane.passes === 1 ? "once" : `${lane.passes} times`}`
      : `- Lane: none, ${lane.changed ? `${lane.changed} spec files changed and it takes ${LANE.maxFiles} at most` : "no spec file changed"}`);
    out.push(...lane.specs.map((spec) => `  - \`${spec}\``));
  }
  if (e2e.mode === "smoke") {
    out.push("", "<details><summary>Playwright specs</summary>", "", ...e2e.specs.map((spec) => `- \`${spec}\``), "", "</details>");
  }
  out.push("", result.whole
    ? "This run tests every suite in full. When it passes, a push to `main` with the same files takes its result over instead of testing them again."
    : "A push to `main` runs every suite, unless a run that tested the same files in full has passed. To run every suite on this branch first: Actions → Platform quality → Run workflow.");
  return out.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { EVENT, BASE_SHA, HEAD_SHA, BEFORE_SHA, PREV_OK, TAKEN_OVER, GITHUB_STEP_SUMMARY } = process.env;
  const mergeSync = EVENT === "pull_request" ? mergeOnlyPush({ base: BASE_SHA, before: BEFORE_SHA, head: HEAD_SHA }) : null;
  const takenOver = TAKEN_OVER ? JSON.parse(TAKEN_OVER) : null;
  const tier = chooseTier({ event: EVENT, mergeSync, prevOk: PREV_OK === "true", takenOver: Boolean(takenOver) });
  const changed = tier === "merge-sync"
    ? mergeSync
    : tier === "affected"
      ? lines(git(["diff", "--name-only", `${BASE_SHA}...${HEAD_SHA}`])).map((file) => file.replace(/\\/g, "/"))
      : [];
  const result = plan({ tier, changed, specs: listSpecs(), takenOver });
  console.log(`tier=${result.tier}`);
  console.log(`mode=${result.e2e.mode}`);
  console.log(`shards=${JSON.stringify(result.e2e.shards)}`);
  console.log(`lane=${result.lane.specs.join(" ")}`);
  console.log(`lane_passes=${result.lane.passes}`);
  console.log(`unit=${result.unit}`);
  console.log(`db=${result.db}`);
  console.log(`db_shards=${JSON.stringify(result.dbShards)}`);
  console.log(`whole=${result.whole}`);
  const text = summary(result);
  console.error(text);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${text}\n`);
}
