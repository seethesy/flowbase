import { expect, it, vi } from "vitest";
import { backupMissed, jobsHealth, BACKUP_MISSED_MS, CRON_STALLED_MS } from "../../shared/system-health";
import { createApp } from "../../worker/app";
import { isSoftwareEngineer, roleSchema } from "../../shared/access";
const now = new Date("2026-12-08T12:00:00Z");
it("uses strict 15-minute and 36-hour boundaries, including missing reports", () => {
  expect(jobsHealth(null, now)).toBe("stalled");
  expect(jobsHealth(new Date(+now - CRON_STALLED_MS), now)).toBe("ok");
  expect(jobsHealth(new Date(+now - CRON_STALLED_MS - 1), now)).toBe("stalled");
  expect(backupMissed(null, now)).toBe(true);
  expect(backupMissed(new Date(+now - BACKUP_MISSED_MS), now)).toBe(false);
  expect(backupMissed(new Date(+now - BACKUP_MISSED_MS - 1), now)).toBe(true);
});
it.each(["ok", "stalled"] as const)("public health exposes only the jobs state (%s)", async (jobs) => {
  const app = createApp({ checkDatabase: async () => "reachable", checkJobs: async () => jobs });
  const response = await app.request("/api/health");
  expect(await response.json()).toEqual({ ok: true, version: expect.any(String), database: "reachable", jobs });
});
it.each(roleSchema.options.filter((role) => !isSoftwareEngineer(role)))("refuses system status for %s", async (role) => {
  const withDb = vi.fn();
  const app = createApp({ withDb, resolveActor: async () => ({ userId: crypto.randomUUID(), role, employmentType: "full_time" }) });
  expect((await app.request("/api/admin/system-status")).status).toBe(403);
  expect(withDb).not.toHaveBeenCalled();
});
it("a Software Engineer can see database failure without losing the status card", async () => {
  const app = createApp({ withDb: async () => { throw new Error("offline"); }, resolveActor: async () => ({ userId: crypto.randomUUID(), role: "software_engineer", employmentType: "full_time" }) });
  const response = await app.request("/api/admin/system-status", {}, { ASSETS: { fetch } });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ database: "unreachable", jobs: null, backup: null });
});
