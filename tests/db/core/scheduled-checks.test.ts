import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import type { Db } from "../../../worker/db/client";
import { checkJobs } from "../../../worker/health";
import type { RunWithDb } from "../../../worker/hono";
import { runScheduledJobs } from "../../../worker/jobs/cron";
import { enqueueJob, JobRegistry } from "../../../worker/jobs/queue";
import { scanSystemHealth } from "../../../worker/records/settings/system-health";
import { countingDb } from "../counting-db";
import { whileRefusing } from "../refused-write";
import { neverAnswers } from "../stopped-run";

// The System health notices about the scheduled checks: one that keeps failing,
// and a kind of run that keeps ending before its checks are done.

// What stands in for an hourly check, and for the health scan, while a test sets it.
const broken = vi.hoisted((): { payments?: () => Promise<never>; scan?: () => Promise<never> } => ({}));
vi.mock("../../../worker/records/sales/payments", async (original) => {
  const real = await original<typeof import("../../../worker/records/sales/payments")>();
  return { ...real, emitPaymentReminders: (...args: Parameters<typeof real.emitPaymentReminders>) => broken.payments?.() ?? real.emitPaymentReminders(...args) };
});
vi.mock("../../../worker/records/settings/system-health", async (original) => {
  const real = await original<typeof import("../../../worker/records/settings/system-health")>();
  return { ...real, scanSystemHealth: (...args: Parameters<typeof real.scanSystemHealth>) => broken.scan?.() ?? real.scanSystemHealth(...args) };
});

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 2 });
const db = drizzle(client, { schema });
const env = { ASSETS: { fetch }, HYPERDRIVE: { connectionString: url } } as unknown as Bindings;
const clear = sql`truncate system_health, backup_runs, notifications, notification_preferences, tasks, events, leads, clients, jobs, audit_log, users cascade`;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  broken.payments = undefined;
  broken.scan = undefined;
  await db.execute(clear);
  const [engineer] = await db.insert(schema.users).values({
    email: "engineer@checks.example", name: "Engineer", mobile: "", role: "software_engineer", status: "active", hasAccount: true,
  }).returning();
  // No emails, so only the checks themselves queue anything.
  await db.insert(schema.notificationPreferences).values({ userId: engineer.id, type: "system_health", email: false });
  await backup(utc("08T14:00"));
});
afterAll(async () => {
  await db.execute(clear);
  await client.end();
});

// A time in December 2026, when New York is five hours behind.
const utc = (time: string) => new Date(`2026-12-${time}:00.000Z`);
const backup = (at: Date) => db.insert(schema.backupRuns).values({
  runId: crypto.randomUUID(), startedAt: at, finishedAt: at, status: "passed", restore: "passed",
  dumpBytes: 100, tables: 10, expectedTables: 10, migrations: 2, expectedMigrations: 2,
});
const runAt = (at: Date, { registry = new JobRegistry(), on = db as Db } = {}) => {
  const withDb: RunWithDb = (_env, run) => run(on);
  return runScheduledJobs(env, registry, { withDb, maxAttempts: 1, scheduledTime: at.getTime(), now: () => at });
};
// The runs of each of these times, one after the other.
const runs = async (...times: string[]) => {
  for (const time of times) await runAt(utc(time));
};
const notices = async () =>
  (await db.select().from(schema.notifications).where(eq(schema.notifications.type, "system_health")).orderBy(schema.notifications.createdAt))
    .map(({ title, body }) => ({ title, body }));
const fails = async () => {
  throw new Error("The reminders could not be read.");
};
const paymentNotice = (since: string) => ({
  title: "Scheduled check failing: Payment reminders",
  body: `It has failed since ${since}. The reminders could not be read.`,
});

it("notifies once when an hourly check fails twice in a row, whatever runs in between, and again after it recovered", async () => {
  await runs("08T15:00");
  broken.payments = fails;
  await runs("08T16:00", "08T16:05", "08T16:15", "08T16:20");
  expect(await notices()).toEqual([]);
  const first = paymentNotice("Dec 8, 2026, 11:00 AM");
  await runs("08T17:00");
  expect(await notices()).toEqual([first]);
  // A backup report scans the same problems between two of the check's runs.
  await runs("08T17:05", "08T18:00");
  await backup(utc("08T18:30"));
  await scanSystemHealth(db, utc("08T18:30"));
  await runs("08T19:00");
  expect(await notices()).toEqual([first]);

  broken.payments = undefined;
  await runs("08T20:00");
  const [row] = await db.select().from(schema.systemHealth).where(eq(schema.systemHealth.key, "check:payment_reminders"));
  expect(row).toMatchObject({ active: false, failingSince: null });
  broken.payments = fails;
  await runs("08T21:00");
  expect(await notices()).toHaveLength(1);
  await scanSystemHealth(db, utc("08T21:30"));
  await runs("08T22:00");
  expect(await notices()).toEqual([first, paymentNotice("Dec 8, 2026, 4:00 PM")]);
});

it("says nothing about a check that fails once and then succeeds", async () => {
  for (const [failing, working] of [["08T16:00", "08T17:00"], ["08T18:00", "08T19:00"]]) {
    broken.payments = fails;
    await runs(failing);
    broken.payments = undefined;
    await runs(working);
  }
  expect(await notices()).toEqual([]);
});

it("notifies once about the check that finishes past events when one can't be finished, and finishes the others", async () => {
  const event = async (title: string) => (await db.insert(schema.events)
    .values({ title, startsAt: utc("08T23:00"), status: "preparation", internal: true, eventType: "Internal" }).returning())[0].id;
  const stuck = await event("Stuck");
  const other = await event("Training");
  const statusOf = async (id: string) => (await db.select().from(schema.events).where(eq(schema.events.id, id)))[0].status;
  // Midnight in New York and the runs after it.
  await whileRefusing(db, "events", "fixture_stuck_event", "status <> 'finished' or title <> 'Stuck'", async () => {
    await runs("09T05:00");
    expect(await statusOf(other)).toBe("finished");
    expect(await notices()).toEqual([]);
    await runs("09T05:05", "09T05:10");
  });
  expect(await statusOf(stuck)).toBe("preparation");
  expect(await notices()).toEqual([{
    title: "Scheduled check failing: Finishing past events",
    body: "It has failed since Dec 9, 2026, 12:00 AM. Database error 23514 (table events, constraint fixture_stuck_event)",
  }]);
});

it("notifies once when two hourly runs in a row end before they finish, until one does", async () => {
  const { work, stop } = neverAnswers();
  const cutOff = async (time: string) => {
    broken.payments = work;
    await stop(() => runAt(utc(time)));
    broken.payments = undefined;
  };
  await runs("08T15:00", "08T15:45");
  await cutOff("08T16:00");
  await runs("08T16:05", "08T16:15", "08T16:30", "08T16:45", "08T16:55");
  await cutOff("08T17:00");
  expect(await notices()).toEqual([]);
  await runs("08T17:05");
  const [notice, ...others] = await notices();
  expect(others).toEqual([]);
  expect(notice).toMatchObject({
    title: "Hourly checks stop before they finish",
    body: expect.stringContaining("No hourly run has finished since Dec 8, 2026, 10:00 AM."),
  });
  await runs("08T17:10", "08T17:15", "08T17:30", "08T17:45");
  await scanSystemHealth(db, utc("08T17:50"));
  expect(await notices()).toHaveLength(1);

  await runs("08T18:00");
  const [row] = await db.select().from(schema.systemHealth).where(eq(schema.systemHealth.key, "run:hourly"));
  expect(row).toMatchObject({ active: false, lastCompletedAt: utc("08T18:00") });
  await runs("08T18:05", "08T18:15");
  expect(await notices()).toHaveLength(1);
});

it("says nothing about a check when jobs fail", async () => {
  const registry = new JobRegistry().register("fixture.fails", fails);
  for (const time of ["08T15:05", "08T15:10", "08T15:15"]) {
    await enqueueJob(db, { type: "fixture.fails", payload: {}, idempotencyKey: time, runAt: utc(time) });
    expect(await runAt(utc(time), { registry })).toMatchObject({ failed: 1 });
  }
  expect(await notices()).toEqual([{ title: "Background job failed: fixture.fails", body: "The reminders could not be read." }]);
});

it("keeps the time of the last good run when the health scan fails, so the jobs read as stalled", async () => {
  const app = createApp({ checkJobs });
  // Each address has its own cached answer.
  const jobsAt = async (name: string) => {
    const connectionString = `${url}${url.includes("?") ? "&" : "?"}application_name=${name}`;
    const response = await app.request("/api/health", {}, { ASSETS: { fetch }, HYPERDRIVE: { connectionString } });
    return ((await response.json()) as { jobs: string }).jobs;
  };
  const now = new Date();
  await backup(now);
  const good = new Date(now.getTime() - 20 * 60_000);
  await runAt(good);
  broken.scan = async () => {
    throw new Error("The scan could not run.");
  };
  expect(await runAt(now)).toMatchObject({ failedSweeps: ["system_health"] });
  const heartbeat = () => db.select().from(schema.systemHealth).where(eq(schema.systemHealth.key, "cron"));
  expect((await heartbeat())[0].lastCompletedAt).toEqual(good);
  expect(await jobsAt("scan_failed")).toBe("stalled");
  broken.scan = undefined;
  await runAt(now);
  expect((await heartbeat())[0].lastCompletedAt).toEqual(now);
  expect(await jobsAt("scan_ran")).toBe("ok");
});

it("needs no statement for the checks while everything works", async () => {
  await runs("08T15:00");
  const { db: counted, during } = countingDb(client);
  for (const time of ["08T15:05", "08T16:00"]) {
    let summary: unknown;
    const queries = await during(async () => {
      summary = await runAt(utc(time), { on: counted });
    });
    expect(summary).not.toHaveProperty("failedSweeps");
    // The heartbeat and the problems are read, and the finished run is stored.
    const health = queries.filter((query) => query.includes('"system_health"'));
    expect(health.map((query) => query.slice(0, 6))).toEqual(["select", "select", "insert"]);
  }
  expect(await notices()).toEqual([]);
});
