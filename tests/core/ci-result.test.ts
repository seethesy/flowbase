import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { describeJob, format, triageJobs } from "../../scripts/ci-failures.mjs";
import type { GitHubIssues, Issue } from "../../scripts/ci-notice.mjs";
import { applyNotice, MARKER, noticeUpdates, readParts, reportUnsteady, TITLE, unsteadyTitle } from "../../scripts/ci-notice.mjs";
import type { Again, Decision, Group, Job, Needs, RunResult } from "../../scripts/ci-result.mjs";
import { againFrom, describeRun, groupsFrom, jobLimits, secondLook, slowJobs, summary, verdict } from "../../scripts/ci-result.mjs";
import type { TimingRecord } from "../../scripts/e2e-timings.mjs";

// The run's result: the second look at failed browser tests, `ci-ok`, and the
// notice for `main`, with a stand-in for GitHub's issues. Synthetic runs,
// except the ten red runs on `main` in tests/fixtures/ci-runs.json.
const playwright = (shard: number) => `Playwright desktop and webkit-offline, shard ${shard}/15`;
const failedTest = (name: string, line = 20) => ({ spec: `tests/e2e/core/${name}.spec.ts`, line, title: `${name} works`, error: "Error: expect(locator).toBeVisible() failed" });
// A full run of 15 shards in which the given shards failed with the given tests.
function run(failed: Record<number, ReturnType<typeof failedTest>[]> = {}, change: { jobs?: (jobs: Job[]) => Job[]; groups?: (groups: Group[]) => Group[] } = {}) {
  const shards = Array.from({ length: 15 }, (_, i) => i + 1);
  const jobs: Job[] = [
    ...["changes", "static", "unit", "db (1)", "db (2)", "spa"].map((name) => ({ name, conclusion: "success" })),
    ...shards.map((shard) => (failed[shard] ? { name: `e2e (${shard})`, conclusion: "failure", step: playwright(shard) } : { name: `e2e (${shard})`, conclusion: "success" })),
  ];
  const groups: Group[] = shards.map((shard) => ({ shard, status: failed[shard] ? "failed" : "passed", failed: failed[shard] ?? [], cutOff: 0, notRun: 0 }));
  return { event: "push", tier: "full", jobs: change.jobs?.(jobs) ?? jobs, groups: change.groups?.(groups) ?? groups };
}
const a = failedTest("alpha");
const b = failedTest("beta");

describe("second look", () => {
  it("looks again at one to three failed browser tests, at their spec files only", () => {
    expect(secondLook(run({ 3: [a] }))).toEqual({ again: true, reason: "1 browser test failed and nothing else did", tests: [a], specs: [a.spec] });
    const three = secondLook(run({ 3: [a, b], 9: [failedTest("gamma")] }));
    expect(three.again).toBe(true);
    expect(three.specs).toEqual(["tests/e2e/core/alpha.spec.ts", "tests/e2e/core/beta.spec.ts", "tests/e2e/core/gamma.spec.ts"]);
  });

  it("gives none with four failed tests, a failed type check, a shard out of time, a shard whose server did not start, and on a pull request", () => {
    const reason = (input: ReturnType<typeof run>) => {
      const decision = secondLook(input);
      expect(decision).toMatchObject({ again: false, tests: [], specs: [] });
      return decision.reason;
    };
    expect(reason(run({ 3: [a, b], 9: [failedTest("gamma"), failedTest("delta")] }))).toBe("4 browser tests failed; a second look is for one to 3");
    expect(reason(run({ 3: [a] }, { jobs: (jobs) => jobs.map((job) => (job.name === "static" ? { ...job, conclusion: "failure", step: "Run npm run build" } : job)) })))
      .toBe("something other than a browser test failed: static (Run npm run build)");
    // The shard's own limit: its tests were interrupted, and one was cut off.
    expect(reason(run({ 3: [a] }, { groups: (groups) => groups.map((group) => (group.shard === 3 ? { ...group, status: "interrupted", failed: [], cutOff: 1, notRun: 40 } : group)) })))
      .toBe("e2e (3) was stopped before its tests ended");
    // The job's limit: GitHub cancels it, and it uploads nothing.
    expect(reason(run({ 3: [a] }, { jobs: (jobs) => jobs.map((job) => (job.name === "e2e (3)" ? { ...job, conclusion: "cancelled" } : job)) })))
      .toBe("e2e (3) ended as cancelled");
    // No server: Playwright fails without running a test.
    expect(reason(run({ 3: [a] }, { groups: (groups) => groups.map((group) => (group.shard === 3 ? { ...group, failed: [], notRun: 120 } : group)) })))
      .toBe("e2e (3) left 120 tests out");
    expect(reason(run({ 3: [a] }, { groups: (groups) => groups.filter((group) => group.shard !== 3) }))).toBe("e2e (3) left no record");
    expect(reason(run({ 3: [] }))).toBe("e2e (3) failed without naming a failed test");
    expect(reason(run({ 3: [a] }, { jobs: (jobs) => jobs.map((job) => (job.name === "e2e (3)" ? { ...job, step: "Initialize containers" } : job)) })))
      .toBe("e2e (3) failed outside its tests (Initialize containers)");
    expect(reason({ ...run({ 3: [a] }), event: "pull_request" })).toBe("a run on a pull request gets no second look");
    expect(reason({ ...run({ 3: [a] }), event: "pull_request", tier: "affected" })).toBe("a run on a pull request gets no second look");
    expect(reason(run())).toBe("nothing failed");
  });

  it("decides the ten red runs on main as it should have", () => {
    type Saved = { run: string; event: string; jobs: Job[]; groups: Group[] };
    const runs = JSON.parse(readFileSync("tests/fixtures/ci-runs.json", "utf8")) as Saved[];
    const decided = Object.fromEntries(runs.map((saved) => {
      const decision = secondLook({ event: saved.event, tier: "full", jobs: saved.jobs, groups: saved.groups });
      return [saved.run, decision.again ? decision.tests.map((test) => `${test.spec.replace("tests/e2e/", "")}:${test.line}`).join() : decision.reason];
    }));
    expect(decided).toEqual({
      48902954457: "core/table-refresh.spec.ts:82",
      49740638544: "core/table-refresh.spec.ts:82",
      50291174411: "core/table-refresh.spec.ts:82",
      49604150972: "beo/structured-beo.spec.ts:607",
      49789686663: "events/calendar-phone.spec.ts:251",
      50459481042: "core/page-chrome.spec.ts:65",
      50687869772: "core/action-bar.spec.ts:173",
      51288279694: "sales/proposal-kept.spec.ts:98",
      49897133066: "something other than a browser test failed: db (1) (Initialize containers), db (2) (Initialize containers), static (Audit production dependencies)",
      50903065834: "something other than a browser test failed: static (Audit production dependencies)",
    });
    // Every test that gets a second look carries what the notice needs.
    for (const saved of runs)
      for (const test of saved.groups.flatMap((group) => group.failed)) expect(test.error).toMatch(/^Error: /);
  });

  it("reads the shards' newest records, and the second look's own", () => {
    const record = (shard: number | string, attempt: number, outcome: string, status: string): TimingRecord => ({
      version: 1, run: "7", attempt, mode: "full", shard, shards: 2, status, seconds: 60,
      files: [{ spec: a.spec, tests: [{ title: a.title, seconds: 1, attemptSeconds: 1, retries: 0, outcome: outcome as "passed", line: a.line, error: a.error }] }],
    });
    const records = [record(1, 1, "failed", "failed"), record(1, 2, "passed", "passed"), record(2, 1, "cutoff", "interrupted"), record("again", 2, "passed", "passed")];
    expect(groupsFrom(records)).toEqual([
      { shard: 1, status: "passed", failed: [], cutOff: 0, notRun: 0 },
      { shard: 2, status: "interrupted", failed: [], cutOff: 1, notRun: 0 },
    ]);
    expect(groupsFrom([record(1, 1, "failed", "failed")])[0].failed).toEqual([a]);
    expect(againFrom(records)).toMatchObject({ status: "passed", tests: [{ spec: a.spec, title: a.title, outcome: "passed", retries: 0 }] });
    expect(againFrom(records.slice(0, 3))).toBeNull();
  });
});

const needs = (results: Record<string, string> = {}): Needs => Object.fromEntries(
  ["changes", "static", "unit", "db", "spa", "e2e", "second-look", "e2e-again"].map((name) => [name, { result: results[name] ?? (name === "second-look" || name === "e2e-again" ? "skipped" : "success") }]),
);
const decision: Decision = { again: true, reason: "2 browser tests failed and nothing else did", tests: [a, b], specs: [a.spec, b.spec] };
const again = (outcomes: Record<string, [string, number]>, status = "passed"): Again => ({
  status, tests: Object.entries(outcomes).map(([name, [outcome, retries]]) => ({ ...failedTest(name), outcome, retries })),
});
const looked = { e2e: "failure", "second-look": "success", "e2e-again": "success" };

describe("ci-ok", () => {
  it("passes when every job succeeded or was skipped", () => {
    expect(verdict({ needs: needs({ db: "skipped" }), decision: null, again: null })).toEqual({ ok: true, reason: "every job succeeded or was skipped", steadied: [], failing: [] });
  });

  it("passes when every failed test passed its second look at the first attempt", () => {
    expect(verdict({ needs: needs(looked), decision, again: again({ alpha: ["passed", 0], beta: ["passed", 0], other: ["flaky", 1] }) })).toEqual({
      ok: true, reason: "2 failed browser tests passed the second look at the first attempt", steadied: [a, b], failing: [],
    });
  });

  it("fails when the second look ran nothing, when a test needed another attempt in it, or when it failed", () => {
    const failed = (input: Parameters<typeof verdict>[0]) => {
      const result = verdict(input);
      expect(result.ok).toBe(false);
      return result;
    };
    expect(failed({ needs: needs(looked), decision, again: null }).reason).toContain("the second look left no record");
    expect(failed({ needs: needs(looked), decision, again: again({}) }).reason).toContain("the second look did not run 2 failed tests");
    expect(failed({ needs: needs(looked), decision, again: again({ alpha: ["passed", 0], beta: ["flaky", 1] }) })).toMatchObject({
      reason: "failed or cancelled: e2e; 1 test needed another attempt in the second look", steadied: [a], failing: [b],
    });
    // A test that failed again: the run stays red, and the other one is still known as unsteady.
    expect(failed({ needs: needs({ ...looked, "e2e-again": "failure" }), decision, again: again({ alpha: ["passed", 0], beta: ["failed", 1] }, "failed") })).toMatchObject({
      reason: "failed or cancelled: e2e; the second look ended as failure", steadied: [a], failing: [b],
    });
    expect(failed({ needs: needs({ ...looked, "e2e-again": "skipped" }), decision, again: null }).reason).toContain("the second look ended as skipped");
    expect(failed({ needs: needs({ e2e: "failure", "second-look": "success" }), decision: secondLook(run({ 3: [a, b], 9: [failedTest("c"), failedTest("d")] })), again: null }).reason)
      .toBe("failed or cancelled: e2e; no second look: 4 browser tests failed; a second look is for one to 3");
    expect(failed({ needs: needs({ static: "failure" }), decision: null, again: null }).reason).toBe("failed or cancelled: static");
    expect(failed({ needs: needs({ e2e: "cancelled" }), decision: null, again: null }).reason).toBe("failed or cancelled: e2e");
  });
});

// A stand-in for the repository's issues.
function fakeGitHub(issues: (Issue & { state?: string; comments?: string[] })[] = []) {
  let next = 500;
  const github: GitHubIssues = {
    openIssues: () => issues.filter((issue) => issue.state !== "closed"),
    create: ({ title, body }) => issues.push({ number: next++, title, body, comments: [] }),
    update: (number, fields) => Object.assign(issues.find((issue) => issue.number === number)!, fields),
    comment: (number, body) => issues.find((issue) => issue.number === number)!.comments!.push(body),
  };
  return { github, issues };
}
const apiJob = (name: string, minutes: number, conclusion = "success", steps: { name: string; conclusion: string }[] = []) => ({
  id: name.length, name, conclusion, status: "completed", steps,
  started_at: "2026-01-01T00:00:00Z", completed_at: new Date(Date.parse("2026-01-01T00:00:00Z") + minutes * 60_000).toISOString(),
});
const limits = jobLimits(readFileSync(".github/workflows/ci.yml", "utf8"));
const url = "https://github.com/owner/repo/actions/runs/1";
const result = (input: { needs?: Needs; jobs?: ReturnType<typeof apiJob>[] | null; annotations?: Record<string, { path: string; start_line: number; annotation_level: string; title?: string; message?: string }[]>; decision?: Decision | null; again?: Again | null }): RunResult =>
  describeRun({
    needs: input.needs ?? needs(), decision: input.decision ?? null, again: input.again ?? null,
    jobs: input.jobs === undefined ? [apiJob("static", 2), apiJob("e2e (3)", 9)] : input.jobs,
    annotationsOf: (job) => input.annotations?.[job.name] ?? [], limits, run: { url, sha: "0123456789abcdef" },
  });
const brokenRun = () => result({
  needs: needs({ e2e: "failure", "second-look": "success" }),
  decision: secondLook(run({ 3: [a, b], 9: [failedTest("c"), failedTest("d")] })),
  jobs: [apiJob("static", 2), apiJob("e2e (3)", 9, "failure", [{ name: playwright(3), conclusion: "failure" }])],
  annotations: { "e2e (3)": [{
    path: a.spec, start_line: 31, annotation_level: "failure", title: `[desktop] › ${a.spec}:20:1 › alpha works`,
    message: `  1) [desktop] › ${a.spec}:20:1 › alpha works\n\n    Error: expect(locator).toBeVisible() failed\n\n    Locator: getByRole('button', { name: 'Save' })\n`,
  }] },
});

describe("the notice for main", () => {
  it("reads the time limits from the workflow", () => {
    expect(Object.fromEntries(limits)).toMatchObject({ static: 8, unit: 15, db: 15, e2e: 18, "ci-ok": 4 });
  });

  it("opens when main is red, naming the test with file, line and error, is updated, and closes when the next run is green", () => {
    const { github, issues } = fakeGitHub([{ number: 7, title: "Another issue", body: "text" }]);
    const red = brokenRun();
    expect(red.ok).toBe(false);
    expect(applyNotice(github, noticeUpdates(red), red)).toBe("create");
    const [, notice] = issues;
    expect(notice.title).toBe(TITLE.red);
    expect(notice.body).toContain(MARKER);
    expect(notice.body).toContain("`e2e (3)` (Playwright desktop and webkit-offline, shard 3/15)");
    expect(notice.body).toContain("`tests/e2e/core/alpha.spec.ts:31` [desktop] › tests/e2e/core/alpha.spec.ts:20:1 › alpha works — Error: expect(locator).toBeVisible() failed — Locator: getByRole('button', { name: 'Save' })");
    expect(summary(red)).toContain("tests/e2e/core/alpha.spec.ts:31");
    // The same run again changes nothing; another red run rewrites the part.
    expect(applyNotice(github, noticeUpdates(red), red)).toBe("none");
    const other = { ...red, reason: "failed or cancelled: static", failures: [{ name: "static", step: "Run npm run lint", failures: [], log: [] }] };
    expect(applyNotice(github, noticeUpdates(other), other)).toBe("update");
    expect(issues).toHaveLength(2);
    expect(notice.body).toContain("`static` (Run npm run lint)");
    expect(notice.body).not.toContain("alpha");
    const green = result({});
    expect(applyNotice(github, noticeUpdates(green), green)).toBe("close");
    expect(notice.state).toBe("closed");
    expect(applyNotice(github, noticeUpdates(green), green)).toBe("none");
    expect(issues).toHaveLength(2);
  });

  it("never closes or changes on a missing answer", () => {
    const { github, issues } = fakeGitHub();
    const red = brokenRun();
    applyNotice(github, noticeUpdates(red), red);
    const before = issues[0].body;
    // GitHub gives no list of issues.
    const silent: GitHubIssues = { ...github, openIssues: () => { throw new Error("HTTP 502"); } };
    expect(() => applyNotice(silent, noticeUpdates(result({})), { url })).toThrow("HTTP 502");
    // The run's jobs could not be read: the part about slow jobs stays as it is.
    const slow = result({ jobs: [apiJob("e2e (3)", 14)] });
    applyNotice(github, noticeUpdates(slow), slow);
    const blind = result({ jobs: null });
    expect(noticeUpdates(blind).slow).toBeUndefined();
    expect(applyNotice(github, noticeUpdates(blind), blind)).toBe("none");
    expect(issues[0]).toMatchObject({ title: TITLE.green });
    expect(issues[0].state).toBeUndefined();
    expect(issues[0].body).not.toBe(before);
    // A red run that could not read its jobs still says which jobs failed.
    const redBlind = result({ needs: needs({ unit: "failure" }), jobs: null });
    expect(noticeUpdates(redBlind).red).toContain("- `unit`");
  });

  it("adds a job at 76% of its limit, keeps it at 70% and removes it at 64%", () => {
    const at = (share: number) => slowJobs([{ name: "static", conclusion: "success", minutes: 2 }, { name: "e2e (3)", conclusion: "success", minutes: 18 * share }], limits);
    expect(at(0.76)).toEqual({ action: "set", jobs: [{ name: "e2e (3)", minutes: 13.7, limit: 18 }] });
    expect(at(0.7)).toEqual({ action: "keep", jobs: [] });
    expect(at(0.64)).toEqual({ action: "remove", jobs: [] });

    const { github, issues } = fakeGitHub();
    const run76 = result({ jobs: [apiJob("static", 2), apiJob("e2e (3)", 18 * 0.76)] });
    expect(applyNotice(github, noticeUpdates(run76), run76)).toBe("create");
    expect(issues[0].title).toBe(TITLE.green);
    expect(readParts(issues[0].body!).get("slow")).toContain("- `e2e (3)`: 13.7 of 18 minutes (76%)");
    const run70 = result({ jobs: [apiJob("static", 2), apiJob("e2e (3)", 18 * 0.7)] });
    expect(applyNotice(github, noticeUpdates(run70), run70)).toBe("none");
    // A run that took another run's result over ran no suite, so it leaves the part alone.
    const takenOver = result({ needs: { ...needs(), changes: { result: "success", outputs: { tier: "taken-over" } } }, jobs: [apiJob("static", 2)] });
    expect(takenOver.slow).toEqual({ action: "keep", jobs: [] });
    expect(applyNotice(github, noticeUpdates(takenOver), takenOver)).toBe("none");
    // A red run says nothing about slow jobs, and keeps the part beside its own.
    const red = brokenRun();
    expect(applyNotice(github, noticeUpdates(red), red)).toBe("update");
    expect(issues[0].title).toBe(TITLE.red);
    expect([...readParts(issues[0].body!).keys()]).toEqual(["red", "slow"]);
    const run64 = result({ jobs: [apiJob("static", 2), apiJob("e2e (3)", 18 * 0.64)] });
    expect(applyNotice(github, noticeUpdates(run64), run64)).toBe("close");
  });

  it("opens one issue for a test that passed its second look, and comments the second time", () => {
    const { github, issues } = fakeGitHub();
    const steadied = result({ needs: needs(looked), decision, again: again({ alpha: ["passed", 0], beta: ["failed", 1] }, "failed") });
    expect(steadied).toMatchObject({ ok: false, steadied: [a], failing: [b] });
    expect(reportUnsteady(github, steadied.steadied, steadied)).toEqual([{ title: unsteadyTitle(a), action: "create" }]);
    expect(issues[0].title).toBe("Unsteady browser test: core/alpha.spec.ts › alpha works");
    for (const part of ["alpha works", "`tests/e2e/core/alpha.spec.ts:20`", "Error: expect(locator).toBeVisible() failed", url])
      expect(issues[0].body).toContain(part);
    expect(reportUnsteady(github, [a], { url: `${url}2`, sha: "abc" })).toEqual([{ title: unsteadyTitle(a), action: "comment" }]);
    expect(issues).toHaveLength(1);
    expect(issues[0].comments).toEqual([expect.stringContaining(`${url}2`)]);
    expect(reportUnsteady(github, [], steadied)).toEqual([]);
  });
});

describe("a job stopped at its time limit", () => {
  const stopped = { id: 1, run_id: 9, name: "e2e (3)", conclusion: "cancelled", steps: [{ name: playwright(3), conclusion: "cancelled" }] };
  const annotations = [
    { path: ".github", start_line: 1, annotation_level: "failure", title: "", message: "The job has exceeded the maximum execution time of 18m0s" },
    { path: ".github", start_line: 25, annotation_level: "failure", title: "", message: "The operation was canceled." },
  ];

  it("is named as a failure with that reason, and a job cancelled by hand is not", () => {
    const jobs = [stopped, { ...stopped, id: 2, name: "e2e (4)" }, { id: 3, run_id: 9, name: "ci-ok", conclusion: "failure" }];
    const failed = triageJobs(jobs, { annotationsOf: (job) => (job.id === 1 ? annotations : [annotations[1]]) });
    expect(format(failed)).toBe("e2e (3) (step: stopped at its time limit of 18m0s, in: Playwright desktop and webkit-offline, shard 3/15)");
    expect(describeJob({ ...stopped, id: 2 }, [annotations[1]])).toBeNull();
    // It is a failure in the notice too.
    const red = result({ needs: needs({ e2e: "cancelled" }), jobs: [{ ...apiJob("e2e (3)", 18, "cancelled", stopped.steps) }], annotations: { "e2e (3)": annotations } });
    expect(noticeUpdates(red).red).toContain("- `e2e (3)` (stopped at its time limit of 18m0s");
  });

  it("says when ci-ok passed although a shard failed", () => {
    const jobs = [
      { id: 1, run_id: 9, name: "e2e (3)", conclusion: "failure", steps: [{ name: playwright(3), conclusion: "failure" }] },
      { id: 2, run_id: 9, name: "ci-ok", conclusion: "success" },
    ];
    expect(format(triageJobs(jobs, { annotationsOf: () => [] }))).toContain("[ci-ok passed: the failed tests passed their second look]");
  });
});
