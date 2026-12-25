import { describe, expect, it } from "vitest";
import { readCandidate, recordName, takeOver } from "../../scripts/ci-takeover.mjs";

// A push to main takes over the result of a run that tested the same tree in
// full and passed.
const tree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const now = Date.parse("2026-12-24T12:00:00Z");
const repo = { full_name: "acme/app" };
const run = (over: Record<string, unknown> = {}) => ({
  id: 77, html_url: "https://github.com/acme/app/actions/runs/77", event: "pull_request", head_branch: "claude/x",
  path: ".github/workflows/ci.yml", repository: repo, head_repository: repo, ...over,
});
const job = (name: string, conclusion: string | null = "success") => ({ name, conclusion, completed_at: "2026-12-23T12:00:00Z" });
const fullJobs = [job("changes"), job("static"), job("unit"), job("db (1)"), job("db (2)"), job("e2e (1)"), job("e2e (2)"), job("ci-ok")];
const candidate = (over: { name?: string; run?: Record<string, unknown>; jobs?: ReturnType<typeof job>[] } = {}) =>
  readCandidate({ name: over.name ?? recordName(tree) }, run(over.run), over.jobs ?? fullJobs);
const decide = (...candidates: ReturnType<typeof candidate>[]) => takeOver({ tree, candidates, runId: 99, now });
const reasons = (...candidates: ReturnType<typeof candidate>[]) => decide(...candidates).refused.map((entry) => entry.reason);

describe("taking a result over", () => {
  it("takes the run that tested the same tree in full, on a branch of this repository, and passed", () => {
    const { run: taken, refused } = decide(candidate());
    expect(taken).toMatchObject({ id: 77, url: "https://github.com/acme/app/actions/runs/77", branch: "claude/x", tree });
    expect(refused).toEqual([]);
  });

  it("refuses another tree, a fork and a run of another workflow", () => {
    expect(reasons(candidate({ name: recordName("0000") }))).toEqual(["it tested another tree"]);
    expect(reasons(candidate({ run: { head_repository: { full_name: "someone/app" } } }))).toEqual(["it belongs to a fork"]);
    expect(reasons(candidate({ run: { head_repository: null } }))).toEqual(["it belongs to a fork"]);
    expect(reasons(candidate({ run: { path: ".github/workflows/release.yml" } }))).toEqual(["it is a run of another workflow"]);
  });

  it("refuses a run that left a suite out, one that took a result over itself, and a red one", () => {
    const without = (name: string) => fullJobs.filter((entry) => entry.name !== name);
    expect(reasons(candidate({ jobs: [...without("db (2)"), job("db (2)", "skipped")] }))).toEqual(["it did not run every suite itself"]);
    expect(reasons(candidate({ jobs: [job("changes"), job("static"), job("unit", "skipped"), job("ci-ok")] }))).toEqual(["it did not run every suite itself"]);
    expect(reasons(candidate({ jobs: [...without("ci-ok"), job("ci-ok", "failure")] }))).toEqual(["its ci-ok ended as failure"]);
    expect(reasons(candidate({ jobs: without("ci-ok") }))).toEqual(["its ci-ok ended as not run"]);
  });

  it("counts a failed browser group whose tests passed their second look, because ci-ok passed", () => {
    expect(decide(candidate({ jobs: [...fullJobs.filter((entry) => entry.name !== "e2e (2)"), job("e2e (2)", "failure")] })).run?.id).toBe(77);
  });

  it("refuses a run that finished more than three days ago, and this run itself", () => {
    const old = fullJobs.map((entry) => ({ ...entry, completed_at: "2026-12-21T11:59:00Z" }));
    expect(reasons(candidate({ jobs: old }))).toEqual(["it finished more than 3 days ago"]);
    expect(reasons(candidate({ run: { id: 99 } }))).toEqual(["it is this run"]);
  });

  it("takes the newest run that counts", () => {
    const newer = fullJobs.map((entry) => ({ ...entry, completed_at: "2026-12-24T09:00:00Z" }));
    const { run: taken, refused } = decide(candidate(), candidate({ run: { id: 80 }, jobs: newer }), candidate({ run: { id: 81, head_repository: null }, jobs: newer }));
    expect(taken?.id).toBe(80);
    expect(refused).toEqual([{ id: 81, reason: "it belongs to a fork" }]);
  });
});
