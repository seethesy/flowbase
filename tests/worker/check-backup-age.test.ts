import { describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { ageText, checkBackupAge, judgeBackup, RUNS_URL } from "../../scripts/check-backup-age.mjs";

// The Release refuses unless the newest successful database backup is at most a
// day old and its age can be read.
const now = Date.parse("2026-12-24T12:00:00Z");
const HOUR = 3_600_000;
const run = (hoursAgo: number, conclusion = "success") => ({
  conclusion,
  run_started_at: new Date(now - hoursAgo * HOUR).toISOString(),
});
const answer = (body: unknown, status = 200) =>
  vi.fn(async (url: string, init?: RequestInit) => {
    void url;
    void init;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  });

describe("the backup's age", () => {
  it("passes at 2 hours and at exactly 24 hours", () => {
    expect(judgeBackup([run(2)], now)).toEqual({ ok: true, message: "The newest database backup is 2 hours old." });
    expect(judgeBackup([run(24)], now).ok).toBe(true);
  });

  it("refuses at 25 hours, naming the age and how to get a newer backup", () => {
    const verdict = judgeBackup([run(25)], now);
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain("The newest database backup is 25 hours old");
    expect(verdict.message).toContain("https://github.com/seethesy/flowbase-ops/actions/workflows/backup.yml");
    expect(verdict.message).toContain("Nothing was released.");
  });

  it("refuses just past 24 hours without calling it 24 hours", () => {
    expect(judgeBackup([run(24 + 1 / 60)], now)).toMatchObject({
      ok: false,
      message: expect.stringContaining("24 hours 1 minute old"),
    });
  });

  it("counts the newest run in any order, and only successful ones", () => {
    expect(judgeBackup([run(30), run(3), run(50)], now)).toMatchObject({ ok: true });
    expect(judgeBackup([run(1, "failure"), run(26)], now)).toMatchObject({
      ok: false,
      message: expect.stringContaining("26 hours"),
    });
  });

  it.each([
    ["no runs", []],
    ["only failed runs", [run(1, "failure")]],
    ["a run without a start time", [{ conclusion: "success" }]],
    ["something that is not a list", undefined],
  ])("refuses when it can't be read: %s", (_label, runs) => {
    const verdict = judgeBackup(runs, now);
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain("Can't tell how old the newest database backup is");
  });

  it("writes ages in hours and minutes", () => {
    expect([0, 60_000, HOUR, HOUR * 2 + 300_000].map(ageText)).toEqual([
      "0 minutes",
      "1 minute",
      "1 hour",
      "2 hours 5 minutes",
    ]);
  });
});

describe("reading the backup runs", () => {
  it("asks GitHub for the ops repo's successful backups with the token", async () => {
    const fetchImpl = answer({ workflow_runs: [run(2)] });
    expect(await checkBackupAge({ token: "read-token", now, fetchImpl })).toMatchObject({ ok: true });
    expect(fetchImpl.mock.calls[0][0]).toBe(RUNS_URL);
    expect(new Headers(fetchImpl.mock.calls[0][1]?.headers).get("authorization")).toBe("Bearer read-token");
  });

  it("refuses without a token, and asks nothing", async () => {
    const fetchImpl = answer({ workflow_runs: [run(2)] });
    for (const token of [undefined, ""])
      expect(await checkBackupAge({ token, now, fetchImpl })).toMatchObject({
        ok: false,
        message: expect.stringContaining("OPS_ACTIONS_READ_TOKEN is not set"),
      });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses when GitHub refuses, answers nonsense or can't be reached", async () => {
    for (const status of [401, 403, 404, 500])
      expect(await checkBackupAge({ token: "t", now, fetchImpl: answer({}, status) })).toMatchObject({
        ok: false,
        message: expect.stringContaining(`GitHub answered ${status}`),
      });
    expect(await checkBackupAge({ token: "t", now, fetchImpl: answer("<html>") })).toMatchObject({ ok: false });
    const offline = vi.fn().mockRejectedValue(new Error("network down"));
    expect(await checkBackupAge({ token: "t", now, fetchImpl: offline })).toMatchObject({
      ok: false,
      message: expect.stringContaining("network down"),
    });
  });

  it("fails the workflow step with an error line", () => {
    const result = spawnSync(process.execPath, ["scripts/check-backup-age.mjs"], {
      cwd: new URL("../../", import.meta.url),
      env: { PATH: process.env.PATH ?? "" },
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/^::error::Can't tell how old/);
  });
});
