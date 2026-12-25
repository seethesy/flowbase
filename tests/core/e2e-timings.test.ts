import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { limitAnnotation, limitMinutes, readOutcome } from "../../scripts/e2e-ci.mjs";
import type { TestTiming, TimingRecord } from "../../scripts/e2e-timings.mjs";
import {
  formatSummary, groupRuns, median, newestRecords, readRecords, report, shardReport, summarize,
} from "../../scripts/e2e-timings.mjs";
import TimingReporter from "../e2e/timing-reporter";

// The shards' records, synthetic (invented specs and numbers).
const test = (seconds: number, outcome: TestTiming["outcome"] = "passed", retries = 0): TestTiming => ({
  title: "a test", seconds, attemptSeconds: seconds * (retries + 1), retries, outcome,
});
const record = (run: string, shard: number, files: Record<string, TestTiming[]>, extra: Partial<TimingRecord> = {}): TimingRecord => ({
  version: 1, run, attempt: 1, mode: "full", shard, shards: 2, status: "passed",
  seconds: Object.values(files).flat().reduce((sum, t) => sum + t.attemptSeconds, 0) + 4,
  files: Object.entries(files).map(([spec, tests]) => ({ spec, tests })),
  ...extra,
});
const fullRun = (run: string, scale: number) => [
  record(run, 1, { "tests/e2e/a.spec.ts": [test(10 * scale), test(5 * scale)], "tests/e2e/b.spec.ts": [test(20 * scale)] }),
  record(run, 2, { "tests/e2e/c.spec.ts": [test(30 * scale)] }),
];

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-timings-"));
  dirs.push(dir);
  return dir;
};

describe("summary", () => {
  it("gives one row per spec with the median across runs", () => {
    const summary = summarize([...fullRun("100", 1), ...fullRun("101", 2), ...fullRun("102", 3)]);
    expect(summary.rows.map((row) => [row.spec, row.runs, row.medianSeconds])).toEqual([
      ["tests/e2e/a.spec.ts", 3, 30],
      ["tests/e2e/b.spec.ts", 3, 40],
      ["tests/e2e/c.spec.ts", 3, 60],
    ]);
    expect(summary.totalSeconds).toBe(130);
  });

  it("keeps the spec total within 5% of the shards' Playwright time", () => {
    const [run] = summarize(fullRun("100", 10)).runs;
    expect(Math.abs(run.specSeconds - run.playwrightSeconds) / run.playwrightSeconds).toBeLessThan(0.05);
  });

  it("counts a retried test once, flagged as flaky, with its passing attempt", () => {
    const records = [
      record("100", 1, { "tests/e2e/a.spec.ts": [test(10, "flaky", 1), test(10)] }),
      record("100", 2, { "tests/e2e/c.spec.ts": [test(10)] }),
    ];
    const [a] = summarize(records).rows;
    expect(a).toMatchObject({ spec: "tests/e2e/a.spec.ts", medianSeconds: 20, flaky: 1, retryRate: 0.5 });
  });

  it("ignores selected and incomplete runs when asked for a full-suite summary", () => {
    const records = [
      ...fullRun("100", 1),
      record("101", 1, { "tests/e2e/a.spec.ts": [test(99)] }, { mode: "selected", shards: 1 }),
      fullRun("102", 1)[0], // shard 2 missing
      ...fullRun("103", 1).map((r, i) => (i ? { ...r, files: [{ spec: "tests/e2e/c.spec.ts", tests: [test(0, "notrun")] }] } : r)),
    ];
    expect(groupRuns(records).map((run) => [run.id, run.full])).toEqual([
      ["100-1", true], ["101-1", false], ["102-1", false], ["103-1", false],
    ]);
    const full = summarize(records, { full: true });
    expect(full.runs.map((run) => run.id)).toEqual(["100-1"]);
    expect(full.ignored).toEqual(["101-1", "102-1", "103-1"]);
    expect(full.rows.find((row) => row.spec === "tests/e2e/a.spec.ts")?.medianSeconds).toBe(15);
    expect(summarize(records).runs).toHaveLength(4);
  });

  it("counts a shard downloaded twice once", () => {
    expect(groupRuns([...fullRun("100", 1), fullRun("100", 1)[0]])[0].records).toHaveLength(2);
  });

  it("does not count a run with a shard that was cut off as complete, or another run of the job as a shard", () => {
    const [one, two] = fullRun("100", 1);
    const stopped = { ...two, status: "interrupted", files: [{ spec: "tests/e2e/c.spec.ts", tests: [test(9, "cutoff")] }] };
    expect(groupRuns([one, stopped])[0].full).toBe(false);
    const again = record("100", 1, { "tests/e2e/a.spec.ts": [test(10)] }, { shard: "again", shards: 1 });
    expect(groupRuns([one, two, again]).map((run) => [run.records.length, run.full])).toEqual([[2, true]]);
  });

  it("reads records from nested artifact folders and skips other JSON", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "e2e-timings-100-1-1"));
    writeFileSync(join(dir, "e2e-timings-100-1-1", "shard-1.json"), JSON.stringify(fullRun("100", 1)[0]));
    writeFileSync(join(dir, "other.json"), JSON.stringify({ hello: 1 }));
    expect(readRecords([dir])).toHaveLength(1);
    expect(formatSummary(summarize(readRecords([dir])))).toContain("tests/e2e/a.spec.ts\t1\t15.0\t0.000");
  });

  it("takes the middle of an even list", () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe("timing reporter", () => {
  const fakeTest = (file: string, title: string, durations: number[], outcome: string, last: { status?: string; message?: string } = {}) => ({
    location: { file: join(process.cwd(), file), line: 12 },
    titlePath: () => ["", "desktop", file.split("/").at(-1), title],
    results: durations.map((duration, i) => ({
      duration,
      ...(i === durations.length - 1 && last.status ? { status: last.status } : {}),
      errors: i === 0 && last.message ? [{ message: last.message }] : [],
    })),
    outcome: () => outcome,
  });

  it("writes one entry per test with its final attempt and retries", () => {
    const outputFile = join(tempDir(), "shard.json");
    const reporter = new TimingReporter({ outputFile });
    const tests = [
      fakeTest("tests/e2e/b.spec.ts", "retried", [4000, 2500], "flaky", {
        message: "\u001b[31mError: expect(locator).toBeVisible() failed\u001b[39m\n\nLocator: getByRole('button', { name: 'Save' })\n\n  10 | const a = 1;\n    at file.ts:1",
      }),
      fakeTest("tests/e2e/a.spec.ts", "plain", [1234], "expected"),
      fakeTest("tests/e2e/a.spec.ts", "never ran", [], "skipped"),
    ];
    reporter.onBegin({}, { allTests: () => tests } as never);
    reporter.onEnd({ status: "passed", startTime: new Date(), duration: 9000 });
    const written = JSON.parse(readFileSync(outputFile, "utf8"));
    expect(written.seconds).toBe(9);
    expect(written.files).toEqual([
      { spec: "tests/e2e/a.spec.ts", tests: [
        { title: "plain", seconds: 1.234, attemptSeconds: 1.234, retries: 0, outcome: "passed" },
        { title: "never ran", seconds: 0, attemptSeconds: 0, retries: 0, outcome: "notrun" },
      ] },
      { spec: "tests/e2e/b.spec.ts", tests: [
        {
          title: "retried", seconds: 2.5, attemptSeconds: 6.5, retries: 1, outcome: "flaky", line: 12,
          error: "Error: expect(locator).toBeVisible() failed — Locator: getByRole('button', { name: 'Save' })",
        },
      ] },
    ]);
  });

  // A run stopped at its time limit: Playwright calls the running test skipped.
  it("marks the test a stopped run cut off, and says so in the record and the summary", () => {
    const dir = tempDir();
    const outputFile = join(dir, "shard.json");
    const summaryFile = join(dir, "summary.md");
    const reporter = new TimingReporter({ outputFile, summaryFile });
    reporter.onBegin({}, { allTests: () => [
      fakeTest("tests/e2e/a.spec.ts", "done", [1000], "expected"),
      fakeTest("tests/e2e/a.spec.ts", "running", [42000], "skipped", { status: "interrupted" }),
      fakeTest("tests/e2e/a.spec.ts", "waiting", [], "skipped"),
    ] } as never);
    reporter.onEnd({ status: "interrupted", startTime: new Date(), duration: 60000 });
    const written = JSON.parse(readFileSync(outputFile, "utf8"));
    expect(written.status).toBe("interrupted");
    expect(written.files[0].tests.map((entry: TestTiming) => entry.outcome)).toEqual(["passed", "cutoff", "notrun"]);
    expect(readFileSync(summaryFile, "utf8")).toContain("- `tests/e2e/a.spec.ts:12` › running");
    const outcome = readOutcome(written);
    expect(outcome).toMatchObject({ notRun: 1, keep: true });
    expect(limitAnnotation({ minutes: 15, ...outcome })).toBe(
      "::error title=Browser tests stopped at their 15 minute limit::Cut off: tests/e2e/a.spec.ts:12 › running. 1 test never started.",
    );
  });

  it("stops a shard after 15 minutes unless told another limit, and keeps traces only when a test did not simply pass", () => {
    expect([undefined, "", "1", "abc"].map(limitMinutes)).toEqual([15, 15, 1, 15]);
    expect(readOutcome(fullRun("100", 1)[0]).keep).toBe(false);
    expect(readOutcome(record("100", 1, { "tests/e2e/a.spec.ts": [test(10, "flaky", 1)] })).keep).toBe(true);
    expect(readOutcome(null)).toEqual({ failed: [], cutOff: [], notRun: 0, keep: false });
  });

  // A test that passed only on retry shows in the job summary.
  it("lists tests that passed only on retry in the summary file, and nothing when none did", () => {
    const dir = tempDir();
    const summaryFile = join(dir, "summary.md");
    const reporter = new TimingReporter({ outputFile: join(dir, "shard.json"), summaryFile });
    reporter.onBegin({}, { allTests: () => [
      fakeTest("tests/e2e/b.spec.ts", "retried", [4000, 2500], "flaky"),
      fakeTest("tests/e2e/a.spec.ts", "plain", [1234], "expected"),
      fakeTest("tests/e2e/c.spec.ts", "broken", [1000, 1000], "unexpected"),
    ] } as never);
    reporter.onEnd({ status: "failed", startTime: new Date(), duration: 9000 });
    const summary = readFileSync(summaryFile, "utf8");
    expect(summary).toContain("1 flaky test");
    expect(summary).toContain("- `tests/e2e/b.spec.ts` › retried (1 retry)");
    expect(summary).not.toContain("plain");
    expect(summary).not.toContain("broken");

    const quiet = join(dir, "quiet.md");
    const passing = new TimingReporter({ outputFile: join(dir, "quiet.json"), summaryFile: quiet });
    passing.onBegin({}, { allTests: () => [fakeTest("tests/e2e/a.spec.ts", "plain", [1234], "expected")] } as never);
    passing.onEnd({ status: "passed", startTime: new Date(), duration: 1000 });
    expect(() => readFileSync(quiet, "utf8")).toThrow();
  });
});

// The CI shard report (synthetic data).
describe("shard report", () => {
  const shardRecord = (shard: number, secs: number, status = "passed", attempt = 1): TimingRecord => ({
    ...record("500", shard, { [`tests/e2e/s${shard}.spec.ts`]: [test(secs - 5), test(1)] }),
    shards: 15, seconds: secs, status, attempt,
  });
  const fifteen = (last: number, status = "passed") =>
    Array.from({ length: 15 }, (_, i) => shardRecord(i + 1, i === 14 ? last : 180, i === 14 ? status : "passed"));

  it("lists all 15 shards with their tests, minutes and result", () => {
    const { markdown, slowestSeconds, playwrightSeconds, secondAttempts } = shardReport(fifteen(240, "interrupted"));
    expect(markdown).toContain("| Shard | Tests | Minutes | Result |");
    for (let shard = 1; shard <= 14; shard++) expect(markdown).toContain(`| ${shard} | 2 | 3.0 | passed |`);
    expect(markdown).toContain("| 15 | 2 | 4.0 | stopped before it ended |");
    expect(markdown).not.toMatch(/predicted/i);
    expect(slowestSeconds).toBe(240);
    // The shards' Playwright time added up, and the tests that needed a second attempt.
    expect(playwrightSeconds).toBe(14 * 180 + 240);
    expect(markdown).toContain(`Playwright time added up: 46.0 minutes (2760 s). Slowest shard: 4.0 minutes. Tests that needed a second attempt: ${secondAttempts.length}`);
    expect(shardReport(fifteen(240).slice(1)).markdown).toContain("| 1 | – | – | no record |");
  });

  it("takes a shard's newest record when failed jobs were run again", () => {
    const records = [...fifteen(240, "failed"), shardRecord(15, 200, "passed", 2)];
    expect(newestRecords(records)).toHaveLength(15);
    expect(shardReport(records).markdown).toContain("| 15 | 2 | 3.3 | passed |");
  });

  it("writes the summary file", () => {
    const dir = tempDir();
    fifteen(300).forEach((r) => writeFileSync(join(dir, `shard-${r.shard}.json`), JSON.stringify(r)));
    const summaryFile = join(dir, "summary.md");
    report([dir], { summaryFile });
    expect(readFileSync(summaryFile, "utf8")).toContain("### Playwright shards");
  });
});
