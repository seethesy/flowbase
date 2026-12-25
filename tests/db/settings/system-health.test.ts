import { registerNotifications } from "../../../worker/notifications/fanout";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../../worker/db/schema";
import { readSystemStatus, recordCronCompletion, scanSystemHealth } from "../../../worker/records/settings/system-health";
import { JOB_MAX_ATTEMPTS, JobRegistry, retryFailedJob, RUN_STOPPED, runDueJobs } from "../../../worker/jobs/queue";
import { neverAnswers } from "../stopped-run";
const client = postgres(process.env.DATABASE_URL!, { max: 4 });
const db = drizzle(client, { schema });
const now = new Date("2026-12-08T12:00:00Z");
const clear = sql`truncate system_health, backup_runs, notifications, notification_preferences, jobs, users cascade`;
let engineerId: string;
beforeEach(async () => {
  await db.execute(clear);
  const [engineer] = await db.insert(schema.users).values({ email: "engineer@example.com", name: "Engineer", mobile: "2025550101", role: "software_engineer", status: "active", hasAccount: true }).returning();
  engineerId = engineer.id;
  await db.insert(schema.users).values([
    { email: "staff@example.com", name: "Staff", mobile: "2025550102", role: "staff", status: "active", hasAccount: true },
    { email: "admin@example.com", name: "Admin", mobile: "2025550104", role: "admin", status: "active", hasAccount: true },
    { email: "inactive@example.com", name: "Inactive", mobile: "2025550103", role: "software_engineer", status: "deactivated", hasAccount: true },
  ]);
  await backup(now);
});
afterAll(async () => { await db.execute(clear); await client.end(); });
async function backup(at: Date, restore: "passed" | "failed" = "passed") {
  await db.insert(schema.backupRuns).values({ runId: crypto.randomUUID(), startedAt: at, finishedAt: at,
    status: restore, restore, dumpBytes: 100, tables: 10, expectedTables: 10, migrations: 2, expectedMigrations: 2 });
}
async function failJob(type = "example.work") {
  const [job] = await db.insert(schema.jobs).values({ type, payload: {}, status: "failed", attempts: 5,
    idempotencyKey: crypto.randomUUID(), lastError: "The service could not be reached." }).returning();
  return job;
}
const notices = () => db.select().from(schema.notifications).where(eq(schema.notifications.type, "system_health"));
it("notifies active Software Engineers once, and no Admin, including concurrent scans and more failures of the same type", async () => {
  await failJob();
  await Promise.all([scanSystemHealth(db, now), scanSystemHealth(db, now)]);
  for (let i = 0; i < 3; i++) { await failJob(); await scanSystemHealth(db, now); }
  const rows = await notices();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ userId: engineerId, link: "/developer/connections", body: "The service could not be reached." });
  expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "notification.email"))).toHaveLength(1);
});
it("keeps in-app alerts when the Software Engineer's email is off", async () => {
  await db.insert(schema.notificationPreferences).values({ userId: engineerId, type: "system_health", email: false });
  await failJob(); await scanSystemHealth(db, now);
  expect(await notices()).toHaveLength(1);
  expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "notification.email"))).toHaveLength(0);
});
it("notifies once for a 37-hour gap, clears on success, and notifies on recurrence", async () => {
  const later = new Date(+now + 37 * 3_600_000);
  await scanSystemHealth(db, later); await scanSystemHealth(db, later);
  expect(await notices()).toHaveLength(1);
  expect((await notices())[0].title).toBe("Nightly backup missed");
  await backup(later); await scanSystemHealth(db, later);
  expect(await notices()).toHaveLength(1);
  await scanSystemHealth(db, new Date(+later + 37 * 3_600_000));
  expect(await notices()).toHaveLength(2);
});
it("reports restore failure, clears without another notice and alerts when it returns", async () => {
  await backup(new Date(+now + 1000), "failed"); await scanSystemHealth(db, now); await scanSystemHealth(db, now);
  expect(await notices()).toHaveLength(1);
  await backup(new Date(+now + 2000)); await scanSystemHealth(db, now);
  expect(await notices()).toHaveLength(1);
  await backup(new Date(+now + 3000), "failed"); await scanSystemHealth(db, now);
  expect(await notices()).toHaveLength(2);
});
it("caps a recurring job type at one per day and allows a later day's recurrence", async () => {
  await failJob(); await scanSystemHealth(db, now);
  const clearJobs = () => db.update(schema.jobs).set({ status: "succeeded" }).where(eq(schema.jobs.status, "failed"));
  await clearJobs(); await scanSystemHealth(db, now);
  await failJob(); await scanSystemHealth(db, now);
  expect(await notices()).toHaveLength(1);
  await clearJobs(); await scanSystemHealth(db, now);
  await failJob(); await scanSystemHealth(db, new Date(+now + 24 * 3_600_000));
  expect(await notices()).toHaveLength(2);
});
it("shows status, then requeues and completes a failed job", async () => {
  await recordCronCompletion(db, now);
  const job = await failJob();
  const env = { ASSETS: { fetch }, APP_URL: "https://app.example.com", EMAIL_API_KEY: "fake", EMAIL_FROM: "test@example.com" };
  const status = await readSystemStatus(db, env, now);
  expect(status).toMatchObject({ database: "reachable", jobs: { status: "ok", failed: 1 }, backup: { missed: false, restore: { result: "passed" } }, email: { configured: true } });
  await retryFailedJob(db, job.id);
  await runDueJobs(db, new JobRegistry().register(job.type, async () => {}), { now: () => new Date(Date.now() + 1000) });
  expect((await readSystemStatus(db, env, now)).jobs?.failures).toEqual([]);
  expect(await db.select().from(schema.jobs).where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.status, "succeeded")))).toHaveLength(1);
});
it("a fifth failed attempt raises the alert in the same cron scan", async () => {
  const [job] = await db.insert(schema.jobs).values({ type: "example.fifth", payload: {}, attempts: 4, status: "pending", idempotencyKey: crypto.randomUUID() }).returning();
  await runDueJobs(db, new JobRegistry().register(job.type, async () => { throw new Error("Service unavailable"); }), { now: () => new Date(Date.now() + 1000) });
  await scanSystemHealth(db, now);
  expect((await notices())[0]).toMatchObject({ title: "Background job failed: example.fifth", body: "Service unavailable" });
});
it("notifies once about a job that stops its run on all five tries", async () => {
  const { work, stop } = neverAnswers();
  const registry = new JobRegistry().register("example.heavy", work);
  await db.insert(schema.jobs).values({ type: "example.heavy", payload: {}, runAt: now, idempotencyKey: crypto.randomUUID() });
  let clock = now;
  for (let attempt = 1; attempt <= JOB_MAX_ATTEMPTS; attempt += 1) {
    await stop(() => runDueJobs(db, registry, { now: () => clock }));
    clock = new Date(+clock + 11 * 60_000);
    await runDueJobs(db, registry, { now: () => clock });
    await scanSystemHealth(db, clock); await scanSystemHealth(db, clock);
    expect(await notices()).toHaveLength(attempt === JOB_MAX_ATTEMPTS ? 1 : 0);
    clock = new Date(+clock + 3_600_000);
  }
  expect((await notices())[0]).toMatchObject({ title: "Background job failed: example.heavy", body: RUN_STOPPED });
});
it("the status API refreshes its timestamp and reports missing email and stale jobs", async () => {
  const { createApp } = await import("../../../worker/app");
  const app = createApp({ withDb: (_env, run) => run(db), resolveActor: async () => ({ userId: engineerId, role: "software_engineer" }) });
  const response = await app.request("/api/admin/system-status", {}, { ASSETS: { fetch } });
  expect(response.status).toBe(200);
  const status = await response.json() as { checkedAt: string; jobs: { status: string }; email: { configured: boolean } };
  expect(status.jobs.status).toBe("stalled");
  expect(status.email.configured).toBe(false);
  expect(Date.now() - Date.parse(status.checkedAt)).toBeLessThan(5000);
});

it("checks the email preference again before sending a queued alert", async () => {
  await failJob(); await scanSystemHealth(db, now);
  await db.insert(schema.notificationPreferences).values({ userId: engineerId, type: "system_health", email: false });
  const send = vi.fn(async () => {});
  await runDueJobs(db, registerNotifications(new JobRegistry(), { emailProvider: () => ({ name: "test", send }) }), { now: () => new Date(Date.now() + 1000) });
  expect(send).not.toHaveBeenCalled();
  expect(await notices()).toHaveLength(1);
});
