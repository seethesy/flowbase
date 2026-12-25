// Runs one CI shard's Playwright tests and stops them before the job's own
// time limit, so that a shard that runs too long still leaves its results.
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
// CLI (CI's `e2e` jobs, as `npm run test:e2e:ci`):
//   node scripts/e2e-ci.mjs [playwright test arguments...]
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_LIMIT_MINUTES = 15;
// How long Playwright gets to end the running test after the interrupt.
const GRACE_MS = 90_000;

export const limitMinutes = (value) => (Number(value) > 0 ? Number(value) : DEFAULT_LIMIT_MINUTES);

// What a shard's record says besides pass and fail: the tests that were cut
// off, how many never started, and whether any trace is worth keeping.
export function readOutcome(record) {
  const tests = (record?.files ?? []).flatMap((file) => file.tests.map((test) => ({ spec: file.spec, ...test })));
  const cutOff = tests.filter((test) => test.outcome === "cutoff");
  return {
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

function readRecord(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const minutes = limitMinutes(process.env.E2E_LIMIT_MINUTES);
  const recordFile = `e2e-timings/shard-${process.env.E2E_SHARD ?? "local"}.json`;
  const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...process.argv.slice(2)], { stdio: "inherit" });
  let stopped = false;
  let kill;
  const limit = setTimeout(() => {
    stopped = true;
    console.log(`\nThe browser tests reached their ${minutes} minute limit: stopping them.`);
    child.kill("SIGINT");
    kill = setTimeout(() => child.kill("SIGKILL"), GRACE_MS);
  }, minutes * 60_000);
  child.on("exit", (code) => {
    clearTimeout(limit);
    clearTimeout(kill);
    const record = existsSync(recordFile) ? readRecord(recordFile) : null;
    const outcome = readOutcome(record);
    if (stopped) console.log(limitAnnotation({ minutes, ...outcome }));
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `keep=${outcome.keep || stopped}\n`);
    process.exit(stopped ? 1 : (code ?? 1));
  });
}
