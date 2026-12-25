// Runs the Playwright tests of one CI browser job (a shard, the lane, the
// second look) and stops them before the job's own time limit, so that a job
// that runs too long still leaves its results.
//
// After E2E_LIMIT_MINUTES (15 unless set; the job is stopped at 18) it sends
// Playwright an interrupt. Playwright then ends the running test, keeps its
// trace, and tells the reporters, so the shard's record
// (tests/e2e/timing-reporter.ts) names the test that was cut off and the tests
// that never started. A hard stop at the job's limit would leave none of this.
// The shard fails either way.
//
// It also tells the job whether there is anything to keep: `keep=true` in
// $GITHUB_OUTPUT when a test failed, was cut off, or passed only on its second
// attempt, so that the traces of all three are uploaded.
//
// The lane (CI's `lane` job: the spec files a pull request itself adds or
// changes, scripts/select-tests.mjs) sets E2E_LANE_PASSES, how many times its
// files run. They run once; when every test passed, the other passes follow.
// Nothing is retried there: a test that fails in any pass fails the lane.
//
// CLI (CI's browser jobs, as `npm run test:e2e:ci`):
//   node scripts/e2e-ci.mjs [playwright test arguments...]
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_LIMIT_MINUTES = 15;
// How long Playwright gets to end the running test after the interrupt.
const GRACE_MS = 90_000;

export const limitMinutes = (value) => (Number(value) > 0 ? Number(value) : DEFAULT_LIMIT_MINUTES);

// The Playwright runs of a job, in order; one starts only when the one before
// it passed. A shard has one. The lane runs its files once, then the repeats
// together. No number of failures ends a pass of the lane early, so it names
// every test that fails in that pass.
export function playwrightRuns(args, { shard, lanePasses = 0 } = {}) {
  if (!lanePasses) return [{ shard, args }];
  const strict = [...args, "--retries=0", "--max-failures=0"];
  const runs = [{ shard, args: strict }];
  if (lanePasses > 1) runs.push({ shard: `${shard}-repeats`, args: [...strict, `--repeat-each=${lanePasses - 1}`], repeat: true });
  return runs;
}

// What a record says besides pass and fail: the tests that failed, the tests
// that were cut off, how many never started, and whether any trace is worth
// keeping.
export function readOutcome(record) {
  const tests = (record?.files ?? []).flatMap((file) => file.tests.map((test) => ({ spec: file.spec, ...test })));
  const cutOff = tests.filter((test) => test.outcome === "cutoff");
  return {
    failed: tests.filter((test) => test.outcome === "failed"),
    cutOff,
    notRun: tests.filter((test) => test.outcome === "notrun").length,
    keep: cutOff.length > 0 || tests.some((test) => test.outcome === "failed" || test.outcome === "flaky"),
  };
}

// The error annotation for a shard stopped at its limit.
export function limitAnnotation({ minutes, cutOff, notRun }) {
  const names = cutOff.map((test) => `${test.spec}:${test.line} › ${test.title}`);
  const what = names.length ? `Cut off: ${names.join("; ")}.` : "No test was running.";
  return `::error title=Browser tests stopped at their ${minutes} minute limit::${what} ${notRun} test${notRun === 1 ? "" : "s"} never started.`;
}

// What a failed lane says: every test that failed in the pass, once, and
// whether it had passed before, which makes it unsteady and not simply broken.
export function laneFailure({ failed, repeat = false }) {
  const tests = [...new Map(failed.map((test) => [`${test.spec}:${test.line} › ${test.title}`, test.error ?? ""]))];
  const title = repeat ? "The lane failed in a repeat (these tests are unsteady)" : "The lane failed in its first pass";
  const before = repeat ? "Passed in the first pass and failed when run again" : "Failed";
  return {
    annotation: `::error title=${title}::${before}: ${tests.map(([name]) => name).join("; ")}.`,
    summary: [`### ${title}`, "", `${before}:`, "", ...tests.map(([name, error]) => `- ${name}${error ? ` — ${error}` : ""}`), ""].join("\n"),
  };
}

function readRecord(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { E2E_LIMIT_MINUTES, E2E_LANE_PASSES, E2E_SHARD, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const minutes = limitMinutes(E2E_LIMIT_MINUTES);
  let child;
  let stopped = false;
  let kill;
  // One limit for all runs of the job.
  const limit = setTimeout(() => {
    stopped = true;
    console.log(`\nThe browser tests reached their ${minutes} minute limit: stopping them.`);
    child.kill("SIGINT");
    kill = setTimeout(() => child.kill("SIGKILL"), GRACE_MS);
  }, minutes * 60_000);
  let code = 0;
  let keep = false;
  for (const run of playwrightRuns(process.argv.slice(2), { shard: E2E_SHARD, lanePasses: Number(E2E_LANE_PASSES) || 0 })) {
    child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...run.args], {
      stdio: "inherit",
      env: run.shard ? { ...process.env, E2E_SHARD: run.shard } : process.env,
    });
    code = await new Promise((done) => child.on("exit", (status) => done(status ?? 1)));
    const outcome = readOutcome(readRecord(`e2e-timings/shard-${run.shard ?? "local"}.json`));
    keep ||= outcome.keep;
    if (stopped) console.log(limitAnnotation({ minutes, ...outcome }));
    if (E2E_LANE_PASSES && outcome.failed.length) {
      const { annotation, summary } = laneFailure({ ...outcome, repeat: run.repeat });
      console.log(annotation);
      if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${summary}\n`);
    }
    if (stopped || code !== 0) break;
  }
  clearTimeout(limit);
  clearTimeout(kill);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `keep=${keep || stopped}\n`);
  process.exit(stopped ? 1 : code);
}
