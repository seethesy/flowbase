// Decides a CI run: whether failed browser tests get a second look, and
// whether the run passed (`ci-ok`).
//
// A full run (`main`, a Release's own run, a run started by hand) in which one
// to three browser tests failed, and nothing else is in doubt, runs only the
// spec files with a failed test once more, on a fresh machine (the `e2e-again`
// job). The run passes when every one of those tests passes there at its first
// attempt. "Passes" means that `ci-ok` succeeds: GitHub still shows the run as
// failed, because the first shard stays failed, so nothing may read the run's
// own result instead of `ci-ok`.
//
// "Nothing else is in doubt" means: nothing but browser tests failed; every
// shard left a record that ended as passed or failed (its newest one, when
// failed jobs were run again); every failed shard names a failed test; and no
// test was cut off or left out. Otherwise the run fails at once. A run on a
// pull request gets no second look.
//
// CLI:
//   node scripts/ci-result.mjs decide <records folder>
// (the `second-look` job) prints `specs=` and `decision=` for $GITHUB_OUTPUT
// and writes the decision to the job summary. Reads EVENT, TIER, REPO, RUN_ID.
//   node scripts/ci-result.mjs verdict <records folder>
// (the `ci-ok` job) writes the result, the second look, what failed and the
// jobs near their time limit to the job summary, prints `result=` for
// $GITHUB_OUTPUT (what scripts/ci-notice.mjs reports on `main`), and exits 1
// when the run failed. Reads RESULTS (the `needs` context as JSON), REPO,
// RUN_ID, RUN_URL and SHA.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { triageJobs } from "./ci-failures.mjs";
import { redPart, slowPart, unsteadyLine } from "./ci-notice.mjs";
import { newestRecords, readRecords } from "./e2e-timings.mjs";

export const MAX_SECOND_LOOK_TESTS = 3;
// A job of a green run that used more than this share of its time limit is
// reported; the report goes when every job is under the lower share.
export const SLOW_ABOVE = 0.75;
export const SLOW_CLEAR_BELOW = 0.65;

const E2E_JOB = /^e2e \((\d+)\)$/;
// The jobs that judge or report the run; they are not part of what is judged.
const OWN_JOBS = new Set(["second-look", "e2e-again", "ci-ok", "notice"]);
const PASSED = new Set(["success", "skipped"]);
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const sameTest = (a, b) => a.spec === b.spec && a.title === b.title;

// The API's job → { name, conclusion, step, minutes }: `step` is the step
// that failed or was running when the job was stopped.
export function readJob(job) {
  const step = job.steps?.find((candidate) => candidate.conclusion === "failure")?.name
    ?? job.steps?.find((candidate) => candidate.conclusion === "cancelled")?.name;
  const minutes = job.started_at && job.completed_at ? (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 60_000 : null;
  return { id: job.id, run_id: job.run_id, name: job.name, conclusion: job.conclusion, steps: job.steps, ...(step ? { step } : {}), minutes };
}

// The shards' records → what the decision reads of each shard.
export function groupsFrom(records) {
  return newestRecords(records)
    .filter((record) => typeof record.shard === "number")
    .map((record) => {
      const tests = record.files.flatMap((file) => file.tests.map((test) => ({ spec: file.spec, ...test })));
      return {
        shard: record.shard,
        status: record.status,
        failed: tests.filter((test) => test.outcome === "failed")
          .map(({ spec, line, title, error }) => ({ spec, line: line ?? null, title, error: error ?? "" })),
        cutOff: tests.filter((test) => test.outcome === "cutoff").length,
        notRun: tests.filter((test) => test.outcome === "notrun").length,
      };
    });
}

// The second look's own record → { status, tests }, or null without one.
export function againFrom(records) {
  const record = newestRecords(records).filter((candidate) => candidate.shard === "again").sort((a, b) => b.attempt - a.attempt)[0];
  if (!record) return null;
  return { status: record.status, tests: record.files.flatMap((file) => file.tests.map((test) => ({ spec: file.spec, ...test }))) };
}

// Whether the failed browser tests get a second look, and why (not).
// `jobs` are the run's jobs (readJob), `groups` its shards (groupsFrom).
export function secondLook({ event, tier, jobs, groups }) {
  const no = (reason) => ({ again: false, reason, tests: [], specs: [] });
  if (event === "pull_request") return no("a run on a pull request gets no second look");
  if (tier !== "full") return no("only a full run gets a second look");
  const suite = jobs.filter((job) => !OWN_JOBS.has(job.name));
  const bad = suite.filter((job) => !PASSED.has(job.conclusion));
  if (!bad.length) return no("nothing failed");
  const other = bad.filter((job) => !E2E_JOB.test(job.name));
  if (other.length)
    return no(`something other than a browser test failed: ${other.map((job) => `${job.name}${job.step ? ` (${job.step})` : ""}`).join(", ")}`);
  for (const job of bad) {
    if (job.conclusion !== "failure") return no(`${job.name} ended as ${job.conclusion}`);
    if (!/^Playwright\b/.test(job.step ?? "")) return no(`${job.name} failed outside its tests (${job.step ?? "no failed step"})`);
  }
  const byShard = new Map(groups.map((group) => [group.shard, group]));
  const shards = suite.filter((job) => E2E_JOB.test(job.name));
  for (const job of shards) {
    const group = byShard.get(Number(job.name.match(E2E_JOB)[1]));
    if (!group) return no(`${job.name} left no record`);
    if (group.status === "interrupted" || group.cutOff) return no(`${job.name} was stopped before its tests ended`);
    if (!["passed", "failed"].includes(group.status)) return no(`the tests of ${job.name} ended as ${group.status}`);
    if (group.notRun) return no(`${job.name} left ${plural(group.notRun, "test")} out`);
    if (job.conclusion === "failure" && !group.failed.length) return no(`${job.name} failed without naming a failed test`);
  }
  const tests = shards.flatMap((job) => byShard.get(Number(job.name.match(E2E_JOB)[1])).failed);
  if (tests.length > MAX_SECOND_LOOK_TESTS)
    return no(`${tests.length} browser tests failed; a second look is for one to ${MAX_SECOND_LOOK_TESTS}`);
  return {
    again: true,
    reason: `${plural(tests.length, "browser test")} failed and nothing else did`,
    tests,
    specs: [...new Set(tests.map((test) => test.spec))].sort(),
  };
}

// The run's result. `needs` is the `ci-ok` job's `needs` context, `decision`
// the second look's decision (null when that job did not run) and `again` the
// second look's record (againFrom). `steadied` are the tests that failed and
// then passed in the second look, also when the run stays failed.
export function verdict({ needs, decision, again }) {
  const bad = Object.entries(needs).filter(([name, job]) => !OWN_JOBS.has(name) && !PASSED.has(job.result)).map(([name]) => name);
  if (!bad.length) return { ok: true, reason: "every job succeeded or was skipped", steadied: [], failing: [] };
  const failed = `failed or cancelled: ${bad.join(", ")}`;
  if (!decision?.again)
    return { ok: false, reason: decision ? `${failed}; no second look: ${decision.reason}` : failed, steadied: [], failing: decision?.tests ?? [] };
  const found = (test) => again?.tests.find((candidate) => sameTest(candidate, test));
  const steady = (test) => {
    const result = found(test);
    return result?.outcome === "passed" && result.retries === 0;
  };
  const steadied = decision.tests.filter(steady);
  const failing = decision.tests.filter((test) => !steady(test));
  const fail = (reason) => ({ ok: false, reason: `${failed}; ${reason}`, steadied, failing });
  if (bad.join() !== "e2e") return fail("the second look does not cover that");
  if (needs["e2e-again"]?.result !== "success") return fail(`the second look ended as ${needs["e2e-again"]?.result ?? "not run"}`);
  if (!again) return fail("the second look left no record");
  if (again.status !== "passed") return fail(`the second look's tests ended as ${again.status}`);
  const missing = failing.filter((test) => !found(test));
  if (missing.length) return fail(`the second look did not run ${plural(missing.length, "failed test")}`);
  if (failing.length) return fail(`${plural(failing.length, "test")} needed another attempt in the second look`);
  return { ok: true, reason: `${plural(steadied.length, "failed browser test")} passed the second look at the first attempt`, steadied, failing };
}

// Each job's `timeout-minutes` in the workflow, by job id.
export function jobLimits(workflow) {
  const limits = new Map();
  let job = null;
  for (const row of workflow.split("\n")) {
    const head = row.match(/^ {2}([\w-]+):\s*$/);
    if (head) job = head[1];
    const limit = row.match(/^ {4}timeout-minutes: (\d+)\s*$/);
    if (limit && job) limits.set(job, Number(limit[1]));
  }
  return limits;
}

// What a green run says about jobs near their time limit: `set` with the jobs
// above 75% of it, `remove` when every job is under 65%, else `keep`.
export function slowJobs(jobs, limits) {
  const measured = jobs
    .filter((job) => job.conclusion === "success" && job.minutes != null && !OWN_JOBS.has(job.name))
    .map((job) => ({ name: job.name, minutes: Math.round(job.minutes * 10) / 10, limit: limits.get(job.name.replace(/ \(\d+\)$/, "")) }))
    .filter((job) => job.limit);
  const over = measured.filter((job) => job.minutes / job.limit > SLOW_ABOVE);
  if (over.length) return { action: "set", jobs: over };
  return { action: measured.length && measured.every((job) => job.minutes / job.limit < SLOW_CLEAR_BELOW) ? "remove" : "keep", jobs: [] };
}

// Everything the summary and the notice say about the run.
// `jobs` are the run's jobs from the API (null when it gave no answer).
export function describeRun({ needs, decision, again, jobs, annotationsOf, limits, run }) {
  const result = verdict({ needs, decision, again });
  const read = jobs?.map(readJob) ?? null;
  const failures = result.ok
    ? []
    : read
      ? triageJobs(read.filter((job) => !["ci-ok", "notice", "second-look"].includes(job.name)), { annotationsOf })
      : Object.entries(needs).filter(([, job]) => !PASSED.has(job.result)).map(([name]) => ({ name, step: "", failures: [], log: [] }));
  // Only a green run that ran the suites itself, with an answer from the API,
  // says anything about slow jobs: one that took a result over ran none.
  const ranSuites = needs.changes?.outputs?.tier !== "taken-over";
  const slow = result.ok && read && ranSuites ? slowJobs(read, limits) : { action: "keep", jobs: [] };
  return { ...run, ok: result.ok, reason: result.reason, decision: decision ?? null, steadied: result.steadied, failing: result.failing, failures, slow };
}

export function summary(result) {
  const out = [`### Result: ${result.ok ? "passed" : "failed"}`, "", `${result.reason[0].toUpperCase()}${result.reason.slice(1)}.`, ""];
  if (result.decision) {
    out.push("#### Second look", "");
    if (!result.decision.again) out.push(`None: ${result.decision.reason}.`, "");
    else {
      out.push(`${result.decision.reason[0].toUpperCase()}${result.decision.reason.slice(1)}, so these spec files ran once more on a fresh machine: ${result.decision.specs.map((spec) => `\`${spec}\``).join(", ")}.`, "");
      for (const test of result.steadied) out.push(`- passed at the first attempt: ${unsteadyLine(test)}`);
      for (const test of result.failing) out.push(`- did not pass at the first attempt: ${unsteadyLine(test)}`);
      out.push("");
    }
  }
  if (!result.ok) out.push("#### What the notice for `main` says about this run", "", redPart(result), "");
  if (result.slow.action === "set") out.push("#### Jobs near their time limit", "", slowPart(result), "");
  return out.join("\n");
}

const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const output = (line) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  else console.log(line);
};
const say = (text) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  console.log(text);
};
const records = (folder) => (folder && existsSync(folder) ? readRecords([folder]) : []);

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, folder] = process.argv.slice(2);
  const { EVENT, TIER, REPO, RUN_ID, RUN_URL, SHA, RESULTS } = process.env;
  const listJobs = () => gh(`repos/${REPO}/actions/runs/${RUN_ID}/jobs?filter=latest&per_page=100`).jobs;
  if (command === "decide") {
    const decision = secondLook({
      event: EVENT, tier: TIER,
      jobs: listJobs().filter((job) => job.status === "completed").map(readJob),
      groups: groupsFrom(records(folder)),
    });
    output(`specs=${decision.specs.join(" ")}`);
    output(`decision=${JSON.stringify(decision)}`);
    say(decision.again
      ? `### Second look\n\n${decision.reason[0].toUpperCase()}${decision.reason.slice(1)}: ${decision.specs.map((spec) => `\`${spec}\``).join(", ")} run once more on a fresh machine.\n`
      : `### No second look\n\n${decision.reason[0].toUpperCase()}${decision.reason.slice(1)}.\n`);
  } else if (command === "verdict") {
    const needs = JSON.parse(RESULTS);
    const decided = needs["second-look"]?.outputs?.decision;
    let jobs = null;
    try {
      jobs = listJobs().filter((job) => job.status === "completed");
    } catch (error) {
      console.log(`::warning::The run's jobs could not be read (${error.message.split("\n")[0]}); the result comes from the jobs' results alone.`);
    }
    const result = describeRun({
      needs,
      decision: decided ? JSON.parse(decided) : null,
      again: againFrom(records(folder)),
      jobs,
      annotationsOf: (job) => gh(`repos/${REPO}/check-runs/${job.id}/annotations?per_page=100`),
      limits: jobLimits(readFileSync(".github/workflows/ci.yml", "utf8")),
      run: { url: RUN_URL, sha: SHA },
    });
    for (const [name, job] of Object.entries(needs)) console.log(`${name}: ${job.result}`);
    say(summary(result));
    output(`result=${JSON.stringify(result)}`);
    if (!result.ok) {
      console.log(`::error::${result.reason}`);
      process.exit(1);
    }
  } else {
    console.error("Usage: node scripts/ci-result.mjs decide|verdict <records folder>");
    process.exit(2);
  }
}
