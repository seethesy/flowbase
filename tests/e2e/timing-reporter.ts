// Writes one machine-readable record per Playwright run: how the run ended
// and, per test, how long it took and how it ended (scripts/e2e-timings.mjs
// aggregates the records; scripts/ci-result.mjs decides a full run from them).
// It runs next to the `github` reporter in CI and changes nothing it prints.
// The record holds spec paths, test titles, numbers and, for a test that did
// not simply pass, its line and the first lines of its error. Given a summary
// file (the job summary in CI), it also lists the tests that failed first and
// passed only on retry, so flaky tests are visible on a green run, and the
// tests a stopped run cut off.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import type { FullResult, Reporter, Suite, TestCase } from "@playwright/test/reporter";

type Options = { outputFile?: string; summaryFile?: string };
// `cutoff`: the run was stopped (an interrupt, as at a shard's time limit)
// while the test ran. Playwright itself calls such a test skipped.
type Outcome = "passed" | "flaky" | "failed" | "skipped" | "notrun" | "cutoff";

const seconds = (ms: number) => Math.round(ms) / 1000;
const number = (value: string | undefined) => (value && Number.isFinite(Number(value)) ? Number(value) : null);

function outcome(test: TestCase): Outcome {
  if (!test.results.length) return "notrun";
  if (test.results.at(-1)?.status === "interrupted") return "cutoff";
  const result = test.outcome();
  if (result === "expected") return "passed";
  if (result === "unexpected") return "failed";
  return result;
}

type TestRecord = {
  title: string; seconds: number; attemptSeconds: number; retries: number; outcome: Outcome; line?: number; error?: string;
};
type ShardRecord = {
  shard: number | string;
  shards: number;
  files: { spec: string; tests: TestRecord[] }[];
};

// eslint-disable-next-line no-control-regex -- terminal colors start with the escape character
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

// The first lines of a test's first error, before its code frame and stack.
export function errorText(test: TestCase): string | undefined {
  const message = test.results.flatMap((result) => result.errors ?? []).find((error) => error.message)?.message;
  if (!message) return undefined;
  const rows = plain(message).split("\n").map((row) => row.trim()).filter(Boolean);
  const end = rows.findIndex((row) => /^(?:>?\s*\d+ \||at )/.test(row));
  const text = rows.slice(0, end < 0 ? 4 : Math.min(end, 4)).join(" — ");
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

const named = (record: ShardRecord, outcome: Outcome) =>
  record.files.flatMap((file) => file.tests.filter((test) => test.outcome === outcome).map((test) => ({ spec: file.spec, ...test })));

// The job-summary section listing the shard's flaky tests (failed,
// then passed on a retry). Empty when there are none.
export function flakySummary(record: ShardRecord): string {
  const flaky = named(record, "flaky");
  if (!flaky.length) return "";
  const lines = [
    `### Playwright shard ${record.shard}/${record.shards}: ${flaky.length} flaky ${flaky.length === 1 ? "test" : "tests"}`,
    "",
    "Failed first and passed only on retry. The run still passes; fix or report them.",
    "",
    ...flaky.map((test) => `- \`${test.spec}\` › ${test.title} (${test.retries} ${test.retries === 1 ? "retry" : "retries"})`),
    "",
  ];
  return `${lines.join("\n")}\n`;
}

// The job-summary section naming the tests a stopped run cut off. Empty when
// the run ended by itself.
export function cutOffSummary(record: ShardRecord): string {
  const cut = named(record, "cutoff");
  if (!cut.length) return "";
  const lines = [
    `### Playwright shard ${record.shard}/${record.shards}: stopped before it ended`,
    "",
    "The run was stopped while these tests ran; the tests after them never started.",
    "",
    ...cut.map((test) => `- \`${test.spec}:${test.line}\` › ${test.title}`),
    "",
  ];
  return `${lines.join("\n")}\n`;
}

export default class TimingReporter implements Reporter {
  private suite: Suite | undefined;
  private readonly outputFile: string;
  private readonly summaryFile: string | undefined;

  constructor(options: Options = {}) {
    const shard = process.env.E2E_SHARD ?? "local";
    this.outputFile = options.outputFile ?? `e2e-timings/shard-${shard}.json`;
    this.summaryFile = options.summaryFile || undefined;
  }

  onBegin(_config: unknown, suite: Suite) {
    this.suite = suite;
  }

  onEnd(result: FullResult) {
    const files = new Map<string, { spec: string; tests: TestRecord[] }>();
    for (const test of this.suite?.allTests() ?? []) {
      const spec = relative(process.cwd(), test.location.file).replace(/\\/g, "/");
      const file = files.get(spec) ?? { spec, tests: [] };
      const last = test.results.at(-1);
      const ended = outcome(test);
      const error = ["failed", "flaky", "cutoff"].includes(ended) ? errorText(test) : undefined;
      file.tests.push({
        title: test.titlePath().slice(3).join(" › "),
        // The final attempt: the passing one for a passed or flaky test.
        seconds: seconds(last?.duration ?? 0),
        attemptSeconds: seconds(test.results.reduce((sum, attempt) => sum + attempt.duration, 0)),
        retries: Math.max(0, test.results.length - 1),
        outcome: ended,
        ...(["failed", "flaky", "cutoff"].includes(ended) ? { line: test.location.line } : {}),
        ...(error ? { error } : {}),
      });
      files.set(spec, file);
    }
    const record = {
      version: 1,
      run: process.env.GITHUB_RUN_ID ?? null,
      attempt: number(process.env.GITHUB_RUN_ATTEMPT) ?? 1,
      mode: process.env.E2E_MODE ?? "local",
      // A number for a shard of the suite; a name for another run of the job,
      // such as the second look at a failed test.
      shard: number(process.env.E2E_SHARD) ?? process.env.E2E_SHARD ?? 1,
      shards: number(process.env.E2E_SHARD_TOTAL) ?? 1,
      // `interrupted` when the run was stopped, as at a shard's time limit.
      status: result.status,
      seconds: seconds(result.duration),
      files: [...files.values()].sort((a, b) => (a.spec < b.spec ? -1 : 1)),
    };
    mkdirSync(dirname(this.outputFile), { recursive: true });
    writeFileSync(this.outputFile, `${JSON.stringify(record, null, 1)}\n`);
    const notes = flakySummary(record) + cutOffSummary(record);
    if (this.summaryFile && notes) appendFileSync(this.summaryFile, notes);
  }

  printsToStdio() {
    return false;
  }
}
