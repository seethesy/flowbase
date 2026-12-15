import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TestTiming, TimingRecord } from "../../scripts/e2e-timings.mjs";
import {
  formatSummary, groupRuns, median, readRecords, refresh, report, shardReport, summarize,
} from "../../scripts/e2e-timings.mjs";
import TimingReporter from "../e2e/timing-reporter";

// per-spec durations from synthetic shard records (invented specs and numbers).
const test = (seconds: number, outcome: TestTiming["outcome"] = "passed", retries = 0): TestTiming => ({
  title: "a test", seconds, attemptSeconds: seconds * (retries + 1), retries, outcome,
});
const record = (run: string, shard: number, files: Record<string, TestTiming[]>, extra: Partial<TimingRecord> = {}): TimingRecord => ({
  version: 1, run, attempt: 1, mode: "full", shard, shards: 2, predictedSeconds: null, status: "passed",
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
  const fakeTest = (file: string, title: string, durations: number[], outcome: string) => ({
    location: { file: join(process.cwd(), file) },
    titlePath: () => ["", "desktop", file.split("/").at(-1), title],
    results: durations.map((duration) => ({ duration })),
    outcome: () => outcome,
  });

  it("writes one entry per test with its final attempt and retries", () => {
    const outputFile = join(tempDir(), "shard.json");
    const reporter = new TimingReporter({ outputFile });
    const tests = [
      fakeTest("tests/e2e/b.spec.ts", "retried", [4000, 2500], "flaky"),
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
        { title: "retried", seconds: 2.5, attemptSeconds: 6.5, retries: 1, outcome: "flaky" },
      ] },
    ]);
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

// The CI shard report and the refresh command (synthetic data).
describe("shard report", () => {
  const shardRecord = (shard: number, secs: number, status = "passed"): TimingRecord => ({
    ...record("500", shard, { [`tests/e2e/s${shard}.spec.ts`]: [test(secs - 5)] }),
    shards: 8, predictedSeconds: 180, seconds: secs, status,
  });
  const eight = (slowest: number, status = "passed") =>
    Array.from({ length: 8 }, (_, i) => shardRecord(i + 1, i === 7 ? slowest : 200, i === 7 ? status : "passed"));
  const options = { specs: ["tests/e2e/s1.spec.ts", "tests/e2e/new.spec.ts"], manifest: { runs: [], seconds: { "tests/e2e/s1.spec.ts": 30 } } };

  it("lists all eight shards with predicted and actual minutes", () => {
    const { markdown, ratio, warn } = shardReport(eight(240), options);
    for (let shard = 1; shard <= 8; shard++) expect(markdown).toContain(`| ${shard} | 3.0 |`);
    expect(markdown).toContain("| 8 | 3.0 | 4.0 | passed |");
    expect(ratio).toBeCloseTo(1.2);
    expect(warn).toBe(false);
  });

  it("warns above 1.25 on a passing run, never on a failing one", () => {
    expect(shardReport(eight(251), options).warn).toBe(true);
    expect(shardReport(eight(251, "failed"), options).warn).toBe(false);
    expect(shardReport(eight(251).slice(1), options).markdown).toContain("| 1 | – | – | no timing record |");
  });

  it("names spec files with no manifest entry", () => {
    const { markdown, untimed } = shardReport(eight(200), options);
    expect(untimed).toEqual(["tests/e2e/new.spec.ts"]);
    expect(markdown).toContain("- `tests/e2e/new.spec.ts`");
  });

  it("writes the summary file and the warning annotation", () => {
    const dir = tempDir();
    eight(300).forEach((r) => writeFileSync(join(dir, `shard-${r.shard}.json`), JSON.stringify(r)));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const summaryFile = join(dir, "summary.md");
    report([dir], { summaryFile });
    expect(readFileSync(summaryFile, "utf8")).toContain("### Playwright shard times");
    expect(log.mock.calls.flat().join("\n")).toContain("::warning title=Playwright shards out of balance::");
    log.mockRestore();
  });
});

describe("refresh", () => {
  // A fake `gh` serving three runs: two complete full-suite runs and a selected one.
  const fakeGh = (scale: number) => (args: string[]) => {
    const [command, path] = args;
    if (command === "api" && path.includes("/workflows/ci.yml/runs"))
      return JSON.stringify({ workflow_runs: path.endsWith("page=1") ? [{ id: 3 }, { id: 2 }, { id: 1 }] : [] });
    if (command === "api") {
      const id = path.split("/runs/")[1].split("/")[0];
      return JSON.stringify({ artifacts: [{ name: `e2e-timings-${id}-1-1`, expired: false }] });
    }
    const id = args[2];
    const target = args[args.indexOf("-D") + 1];
    const records = id === "3"
      ? [record("3", 1, { "tests/e2e/a.spec.ts": [test(1)] }, { mode: "selected", shards: 1 })]
      : fullRun(id, Number(id) * scale);
    mkdirSync(target, { recursive: true });
    records.forEach((r) => writeFileSync(join(target, `shard-${r.shard}.json`), JSON.stringify(r)));
    return "";
  };
  const root = () => {
    const dir = tempDir();
    mkdirSync(join(dir, "tests/e2e"), { recursive: true });
    return dir;
  };

  it("rebuilds the manifest from the newest complete full-suite runs", () => {
    const dir = root();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(refresh({ runs: 5, repo: "owner/repo", root: dir, gh: fakeGh(1) })).toBe(true);
    const manifest = JSON.parse(readFileSync(join(dir, "tests/e2e/timings.json"), "utf8"));
    expect(manifest.runs).toEqual(["1-1", "2-1"]);
    expect(manifest.seconds["tests/e2e/c.spec.ts"]).toBe(45);
    expect(warn.mock.calls.flat().join(" ")).toContain("Found 2 complete full-suite run(s)");
    log.mockRestore();
    warn.mockRestore();
  });

  it("makes no change and says so when the runs give the same manifest", () => {
    const dir = root();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    refresh({ runs: 2, repo: "owner/repo", root: dir, gh: fakeGh(1) });
    const before = readFileSync(join(dir, "tests/e2e/timings.json"), "utf8");
    log.mockClear();
    expect(refresh({ runs: 2, repo: "owner/repo", root: dir, gh: fakeGh(1) })).toBe(false);
    expect(readFileSync(join(dir, "tests/e2e/timings.json"), "utf8")).toBe(before);
    expect(log.mock.calls.flat().join("\n")).toContain("is unchanged");
    vi.restoreAllMocks();
  });
});
