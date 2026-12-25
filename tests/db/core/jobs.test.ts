import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { jobs } from "../../../worker/db/schema";
import {
  JOB_MAX_ATTEMPTS,
  JobRegistry,
  RUN_STOPPED,
  backoffMs,
  emitDomainEvent,
  enqueueJob,
  retryFailedJob,
  runDueJobs,
  type JobHandler,
  type RunSummary,
} from "../../../worker/jobs/queue";
import { countingDb } from "../counting-db";
import { neverAnswers } from "../stopped-run";

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table ingest_receipts, jobs`);
});
afterAll(async () => {
  await client.end();
});
const onlyJob = async () => (await db.select().from(jobs))[0];

it("never runs a domain event emitted inside a rolled-back transaction", async () => {
  const handler = vi.fn<JobHandler>(async () => {});
  const registry = new JobRegistry().register("event:client.created", handler);
  await expect(
    db.transaction(async (tx) => {
      await emitDomainEvent(tx, { name: "client.created", entityId: "c-1" });
      throw new Error("rollback fixture");
    }),
  ).rejects.toThrow("rollback fixture");
  expect(await db.select().from(jobs)).toEqual([]);
  expect((await runDueJobs(db, registry)).claimed).toBe(0);
  expect(handler).not.toHaveBeenCalled();
});

it("runs a committed domain event once with its payload", async () => {
  const handler = vi.fn<JobHandler>(async () => {});
  const registry = new JobRegistry().register("event:client.created", handler);
  await db.transaction(async (tx) => {
    await emitDomainEvent(tx, {
      name: "client.created",
      entityId: "c-1",
      data: { by: "test" },
    });
  });
  expect(await runDueJobs(db, registry)).toMatchObject({
    claimed: 1,
    succeeded: 1,
  });
  expect(handler).toHaveBeenCalledTimes(1);
  expect(handler.mock.calls[0][0].payload).toEqual({
    entityId: "c-1",
    by: "test",
  });
  const [row] = await db.select().from(jobs);
  expect(row.status).toBe("succeeded");
  expect((await runDueJobs(db, registry)).claimed).toBe(0);
});

it("gives a throwing handler five tries with growing waits, then marks it failed", async () => {
  let clock = new Date("2026-10-22T08:00:00.000Z");
  const handler = vi.fn<JobHandler>(async () => {
    throw new Error("vendor API down");
  });
  const registry = new JobRegistry().register("flaky", handler);
  const options = { now: () => clock };
  await enqueueJob(db, {
    type: "flaky",
    payload: {},
    idempotencyKey: "flaky-1",
    runAt: clock,
  });

  const waits: number[] = [];
  for (let attempt = 1; attempt < JOB_MAX_ATTEMPTS; attempt += 1) {
    expect(await runDueJobs(db, registry, options)).toMatchObject({ retried: 1 });
    const row = await onlyJob();
    expect(row).toMatchObject({
      status: "pending",
      attempts: attempt,
      lastError: "vendor API down",
      lockedAt: null,
      startedAt: null,
    });
    waits.push(row.runAt.getTime() - clock.getTime());
    // Not due again until the backoff has passed.
    expect((await runDueJobs(db, registry, options)).claimed).toBe(0);
    clock = row.runAt;
  }
  expect(waits).toEqual([30_000, 60_000, 120_000, 240_000]);
  expect(await runDueJobs(db, registry, options)).toMatchObject({ failed: 1 });
  const failed = await onlyJob();
  expect(failed).toMatchObject({ status: "failed", attempts: 5, lastError: "vendor API down" });
  expect(handler).toHaveBeenCalledTimes(5);

  clock = new Date(clock.getTime() + 24 * 60 * 60_000);
  expect((await runDueJobs(db, registry, options)).claimed).toBe(0);
});

it("counts a run that stopped at work as a failed try, and Retry gives five new tries", async () => {
  let clock = new Date("2026-10-22T08:00:00.000Z");
  const options = { now: () => clock };
  const { work, stop } = neverAnswers();
  const stopping = new JobRegistry().register("heavy", work);
  await enqueueJob(db, { type: "heavy", payload: {}, idempotencyKey: "heavy-1", runAt: clock });

  for (let attempt = 1; attempt <= JOB_MAX_ATTEMPTS; attempt += 1) {
    await stop(() => runDueJobs(db, stopping, options));
    // Its lock keeps it for ten minutes.
    clock = new Date(clock.getTime() + 9 * 60_000);
    expect((await runDueJobs(db, stopping, options)).claimed).toBe(0);
    clock = new Date(clock.getTime() + 2 * 60_000);
    const last = attempt === JOB_MAX_ATTEMPTS;
    // The run that notices starts no new try.
    expect(await runDueJobs(db, stopping, options)).toMatchObject(last ? { failed: 1 } : { retried: 1 });
    expect(work).toHaveBeenCalledTimes(attempt);
    const row = await onlyJob();
    expect(row).toMatchObject({ status: last ? "failed" : "pending", attempts: attempt, lastError: RUN_STOPPED, lockedAt: null, startedAt: null });
    if (last) break;
    expect(row.runAt.getTime()).toBe(clock.getTime() + backoffMs(attempt));
    clock = row.runAt;
  }

  const { id } = await onlyJob();
  expect(await retryFailedJob(db, id, clock)).toMatchObject({ status: "pending", attempts: 0, lastError: null });
  expect(await retryFailedJob(db, id, clock)).toBeUndefined();
  const throwing = vi.fn<JobHandler>(async () => {
    throw new Error("still broken");
  });
  const registry = new JobRegistry().register("heavy", throwing);
  for (let attempt = 1; attempt <= JOB_MAX_ATTEMPTS; attempt += 1) {
    clock = (await onlyJob()).runAt;
    await runDueJobs(db, registry, options);
  }
  expect(throwing).toHaveBeenCalledTimes(5);
  expect(await onlyJob()).toMatchObject({ status: "failed", attempts: 5 });
});

it("runs the jobs claimed beside a job that stops the run before that job's next try, at no cost to their tries", async () => {
  let clock = new Date("2026-10-22T08:00:00.000Z");
  const options = { now: () => clock };
  const { work, stop } = neverAnswers();
  const neighbour = vi.fn<JobHandler>(async () => {});
  const registry = new JobRegistry().register("heavy", work).register("light", neighbour);
  await enqueueJob(db, { type: "heavy", payload: {}, idempotencyKey: "heavy-1", runAt: new Date(clock.getTime() - 60_000) });
  for (let index = 0; index < 9; index += 1)
    await enqueueJob(db, { type: "light", payload: {}, idempotencyKey: `light-${index}`, runAt: clock });

  await stop(() => runDueJobs(db, registry, options));
  const waiting = await db.select().from(jobs).where(eq(jobs.type, "light"));
  expect(waiting.map((row) => [row.status, row.attempts])).toEqual(Array(9).fill(["running", 0]));

  clock = new Date(clock.getTime() + 11 * 60_000);
  expect(await runDueJobs(db, registry, options)).toMatchObject({ claimed: 10, succeeded: 9, retried: 1 });
  expect(neighbour).toHaveBeenCalledTimes(9);
  expect(work).toHaveBeenCalledTimes(1);
  const done = await db.select().from(jobs).where(eq(jobs.type, "light"));
  expect(done.map((row) => [row.status, row.attempts])).toEqual(Array(9).fill(["succeeded", 1]));
  const [heavy] = await db.select().from(jobs).where(eq(jobs.type, "heavy"));
  expect(heavy).toMatchObject({ status: "pending", attempts: 1 });
});

it("lets only the run that holds a job start it and save its result", async () => {
  let clock = new Date("2026-10-22T08:00:00.000Z");
  const options = { now: () => clock };
  // Each try of the slow job is at work until the test ends it.
  const tries: (() => void)[] = [];
  let reached = () => {};
  const slow = () => new Promise<void>((done) => {
    tries.push(done);
    reached();
  });
  const atWork = (run: () => Promise<RunSummary>) => {
    const started = new Promise<void>((resolve) => (reached = resolve));
    const summary = run();
    return started.then(() => ({ summary }));
  };
  const next = vi.fn<JobHandler>(async () => {});
  const registry = new JobRegistry().register("slow", slow).register("next", next);
  await enqueueJob(db, { type: "slow", payload: {}, idempotencyKey: "slow-1", runAt: new Date(clock.getTime() - 60_000) });
  await enqueueJob(db, { type: "next", payload: {}, idempotencyKey: "next-1", runAt: clock });
  const row = async (type: string) => (await db.select().from(jobs).where(eq(jobs.type, type)))[0];

  const first = await atWork(() => runDueJobs(db, registry, options));
  clock = new Date(clock.getTime() + 11 * 60_000);
  expect(await runDueJobs(db, registry, options)).toMatchObject({ succeeded: 1, retried: 1 });
  expect(next).toHaveBeenCalledTimes(1);
  clock = (await row("slow")).runAt;
  const third = await atWork(() => runDueJobs(db, registry, options));

  // The first run answers at last: it saves nothing and starts nothing.
  tries[0]();
  expect(await first.summary).toMatchObject({ claimed: 2, succeeded: 0, retried: 0, failed: 0 });
  expect(next).toHaveBeenCalledTimes(1);
  expect(await row("slow")).toMatchObject({ status: "running", attempts: 2 });
  tries[1]();
  expect(await third.summary).toMatchObject({ succeeded: 1 });
  expect(await row("slow")).toMatchObject({ status: "succeeded", attempts: 2 });
  expect(await row("next")).toMatchObject({ status: "succeeded", attempts: 1 });
});

it("takes two statements when nothing is due", async () => {
  const { db: counted, during } = countingDb(client);
  await enqueueJob(db, { type: "later", payload: {}, idempotencyKey: "later-1", runAt: new Date(Date.now() + 60_000) });
  const registry = new JobRegistry().register("later", async () => {});
  expect(await during(() => runDueJobs(counted, registry))).toHaveLength(2);
});

it("fails a job type that has no handler", async () => {
  await enqueueJob(db, { type: "unknown", payload: {}, idempotencyKey: "u-1" });
  await runDueJobs(db, new JobRegistry(), { maxAttempts: 1 });
  const [row] = await db.select().from(jobs);
  expect(row).toMatchObject({ status: "failed" });
  expect(row.lastError).toContain("No handler");
});

it("claims a job enqueued without runAt in the same instant", async () => {
  // Regression: run_at came from Postgres now() while claiming used the app
  // clock, so a job enqueued and claimed in the same moment could stay pending.
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    const handler = vi.fn<JobHandler>(async () => {});
    const registry = new JobRegistry().register("now", handler);
    await enqueueJob(db, { type: "now", payload: {}, idempotencyKey: "now-1" });
    expect(await runDueJobs(db, registry)).toMatchObject({
      claimed: 1,
      succeeded: 1,
    });
    expect(handler).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("runs two jobs with the same idempotency key once", async () => {
  const handler = vi.fn<JobHandler>(async () => {});
  const registry = new JobRegistry().register("send", handler);
  const first = await enqueueJob(db, {
    type: "send",
    payload: { n: 1 },
    idempotencyKey: "send-1",
  });
  const second = await enqueueJob(db, {
    type: "send",
    payload: { n: 2 },
    idempotencyKey: "send-1",
  });
  expect(first?.id).toBeDefined();
  expect(second).toBeUndefined();
  await runDueJobs(db, registry);
  await runDueJobs(db, registry);
  expect(handler).toHaveBeenCalledTimes(1);
  expect(await db.select().from(jobs)).toHaveLength(1);
});

it("processes at most the batch size per run", async () => {
  const handler = vi.fn<JobHandler>(async () => {});
  const registry = new JobRegistry().register("noop", handler);
  for (let index = 0; index < 15; index += 1)
    await enqueueJob(db, {
      type: "noop",
      payload: {},
      idempotencyKey: `noop-${index}`,
    });
  expect(await runDueJobs(db, registry, { batchSize: 10 })).toMatchObject({
    claimed: 10,
    succeeded: 10,
  });
  expect(handler).toHaveBeenCalledTimes(10);
  expect(await runDueJobs(db, registry, { batchSize: 10 })).toMatchObject({
    claimed: 5,
  });
});

it("reclaims a job whose run died while it was locked", async () => {
  const handler = vi.fn<JobHandler>(async () => {});
  const registry = new JobRegistry().register("noop", handler);
  const job = await enqueueJob(db, {
    type: "noop",
    payload: {},
    idempotencyKey: "stuck-1",
  });
  const lockedAt = new Date(Date.now() - 11 * 60_000);
  await db.execute(
    sql`update jobs set status = 'running', locked_at = ${lockedAt.toISOString()}::timestamptz where id = ${job?.id}`,
  );
  expect((await runDueJobs(db, registry)).succeeded).toBe(1);
});
