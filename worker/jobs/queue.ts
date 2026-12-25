import { and, asc, desc, eq, inArray, isNull, like, lt, lte, notInArray, or, sql } from "drizzle-orm";
import type { Job } from "../../shared/api";
import type { Bindings } from "../bindings";
import type { Db, DbLike } from "../db/client";
import { jobs, type jobStatuses } from "../db/schema";
import { withPolicyScope } from "../policy-scope";
import { describeError, errorFields } from "../errors";

// Jobs, cron and domain events (ADR-09, ADR-10). Every cron run claims a
// small batch so it stays inside the Workers Free 10 ms CPU budget; handlers spend
// their time waiting on I/O, which does not count towards it.
export type JobRow = typeof jobs.$inferSelect;
export type JobStatus = (typeof jobStatuses)[number];

export const JOB_BATCH_SIZE = 10;
export const JOB_MAX_ATTEMPTS = 5;
// A job left "running" this long (its run ended early) can be claimed again.
const STALE_LOCK_MS = 10 * 60_000;
// The error of a job that was at work when its run ended: it used up the time or
// the memory a run may use, and nothing was thrown.
export const RUN_STOPPED =
  "The run stopped while this job was working, so there is no error message. The job probably used up the time or the memory one run may use.";

// Retry delay after the given number of attempts: 30 s, 1 min, 2 min, … capped at 1 h.
export function backoffMs(attempts: number) {
  return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), 60 * 60_000);
}

export type EnqueueInput = {
  type: string;
  payload: unknown;
  idempotencyKey: string;
  runAt?: Date;
};

// Writes the job with the caller's db or transaction, so it commits or rolls back
// with the change it belongs to (outbox). A duplicate idempotency key is ignored and
// returns undefined.
export async function enqueueJob(
  db: DbLike,
  input: EnqueueInput,
): Promise<JobRow | undefined> {
  const [row] = await db
    .insert(jobs)
    .values({
      type: input.type,
      payload: input.payload ?? {},
      idempotencyKey: input.idempotencyKey,
      // Stamp with the app clock, not Postgres now(): claimDueJobs compares
      // against a JS Date (millisecond precision), and a microsecond-precision
      // database timestamp from the same millisecond would not be due yet.
      runAt: input.runAt ?? new Date(),
    })
    .onConflictDoNothing({ target: jobs.idempotencyKey })
    .returning();
  return row;
}

export type DomainEvent = {
  // "<entity>.<past-tense verb>", e.g. "client.created".
  name: string;
  entityId: string;
  data?: Record<string, unknown>;
  // Defaults to a fresh key: each emitted event runs once.
  idempotencyKey?: string;
};

// Domain events are jobs of type "event:<name>". Call this inside the transaction
// that makes the change; an event from a rolled-back transaction never exists.
export function emitDomainEvent(db: DbLike, event: DomainEvent) {
  return enqueueJob(db, {
    type: `event:${event.name}`,
    payload: { entityId: event.entityId, ...event.data },
    idempotencyKey:
      event.idempotencyKey ?? `event:${event.name}:${crypto.randomUUID()}`,
  });
}

// env is the Worker's bindings when the cron runs the job (handlers that call
// outside services read their configuration from it).
export type JobContext = { db: Db; env?: Bindings };
export type JobHandler = (job: JobRow, context: JobContext) => Promise<void>;
// For a job that keeps a state of its own: puts it right after a try that ended
// with its run, which the handler never got to do. `reason` is RUN_STOPPED.
export type JobStopped = (job: JobRow, reason: string, context: JobContext) => Promise<void>;

// Handlers register by job type. Events without a subscriber succeed as no-ops
// (completeUnsubscribedEvents does that before each batch is claimed); any other
// job type without a handler fails, so it shows up for an admin.
export class JobRegistry {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly stops = new Map<string, JobStopped>();
  register(type: string, handler: JobHandler, stopped?: JobStopped) {
    if (this.handlers.has(type))
      throw new Error(`A handler for ${type} is already registered.`);
    this.handlers.set(type, handler);
    if (stopped) this.stops.set(type, stopped);
    return this;
  }
  stopped(type: string) {
    return this.stops.get(type);
  }
  get(type: string) {
    return this.handlers.get(type);
  }
  // Every registered job type, e.g. to tell which domain events have a subscriber.
  types() {
    return [...this.handlers.keys()];
  }
}

// Domain events nobody subscribes to would only take batch slots: a 300-line stock
// count queues 300 of them ahead of real work. Each cron run completes the due ones
// in a single statement before claiming its batch. Events that have a
// handler (for example the notification subscribers) are left for the batch.
export async function completeUnsubscribedEvents(
  db: DbLike,
  registry: JobRegistry,
  now = new Date(),
): Promise<number> {
  const subscribed = registry.types().filter((type) => type.startsWith("event:"));
  const completed = await db
    .update(jobs)
    .set({ status: "succeeded", lockedAt: null, lastError: null, completedAt: now })
    .where(
      and(
        isNull(jobs.archivedAt),
        eq(jobs.status, "pending"),
        lte(jobs.runAt, now),
        like(jobs.type, "event:%"),
        subscribed.length ? notInArray(jobs.type, subscribed) : undefined,
      ),
    )
    .returning({ id: jobs.id });
  return completed.length;
}

// Takes up to batchSize due jobs for this run and returns them, the longest due
// first. SKIP LOCKED keeps overlapping cron runs from claiming the same job.
// Claiming costs a job no try: runDueJobs counts one when it starts the job. A
// job returned with startedAt set was at work when an earlier run ended.
export async function claimDueJobs(
  db: DbLike,
  batchSize: number,
  now = new Date(),
): Promise<JobRow[]> {
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);
  const due = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        isNull(jobs.archivedAt),
        or(
          and(eq(jobs.status, "pending"), lte(jobs.runAt, now)),
          and(eq(jobs.status, "running"), lt(jobs.lockedAt, staleBefore)),
        ),
      ),
    )
    .orderBy(asc(jobs.runAt))
    .limit(batchSize)
    .for("update", { skipLocked: true });
  const claimed = await db
    .update(jobs)
    .set({ status: "running", lockedAt: now })
    .where(inArray(jobs.id, due))
    .returning();
  return claimed.sort((a, b) => a.runAt.getTime() - b.runAt.getTime());
}

// The job as long as this run holds it. The lock's time names the holder: a job
// is only taken from a run whose lock is stale, so no two runs share one.
const held = (job: JobRow) =>
  and(eq(jobs.id, job.id), eq(jobs.status, "running"), job.lockedAt ? eq(jobs.lockedAt, job.lockedAt) : sql`false`);

// Counts a try and renews the lock, so a job is only taken for cut off ten
// minutes after its own start. Undefined when another run has taken the job.
async function startJob(db: Db, job: JobRow, now: Date): Promise<JobRow | undefined> {
  const [started] = await db
    .update(jobs)
    .set({ attempts: sql`${jobs.attempts} + 1`, lockedAt: now, startedAt: now })
    .where(held(job))
    .returning();
  return started;
}

export type RunOptions = {
  batchSize?: number;
  maxAttempts?: number;
  now?: () => Date;
  env?: Bindings;
};
export type RunSummary = {
  // Subscriber-less domain events completed without taking a batch slot.
  skipped: number;
  claimed: number;
  succeeded: number;
  retried: number;
  failed: number;
};

export async function runDueJobs(
  db: Db,
  registry: JobRegistry,
  options: RunOptions = {},
): Promise<RunSummary> {
  const now = options.now ?? (() => new Date());
  const maxAttempts = options.maxAttempts ?? JOB_MAX_ATTEMPTS;
  const skipped = await completeUnsubscribedEvents(db, registry, now());
  const claimed = await claimDueJobs(
    db,
    options.batchSize ?? JOB_BATCH_SIZE,
    now(),
  );
  const summary = {
    skipped,
    claimed: claimed.length,
    succeeded: 0,
    retried: 0,
    failed: 0,
  };
  // A try that failed: the job waits for its next one, or is Failed after the last.
  const failTry = async (job: JobRow, lastError: string) => {
    const last = job.attempts >= maxAttempts;
    const [saved] = await db
      .update(jobs)
      .set({
        status: last ? "failed" : "pending",
        lockedAt: null,
        startedAt: null,
        lastError,
        ...(last ? {} : { runAt: new Date(now().getTime() + backoffMs(job.attempts)) }),
      })
      .where(held(job))
      .returning({ id: jobs.id });
    if (saved) summary[last ? "failed" : "retried"] += 1;
  };
  // Jobs that were at work when an earlier run ended come first and start no
  // work here, so the jobs claimed beside them run in this run.
  for (const job of claimed.filter((row) => row.startedAt)) {
    try {
      await registry.stopped(job.type)?.(job, RUN_STOPPED, { db, env: options.env });
    } catch (error) {
      console.error(JSON.stringify({ event: "job_stop_failed", jobId: job.id, type: job.type, ...errorFields(error) }));
    }
    await failTry(job, RUN_STOPPED);
  }
  for (const waiting of claimed.filter((row) => !row.startedAt)) {
    const job = await startJob(db, waiting, now());
    if (!job) continue;
    try {
      const handler = registry.get(job.type);
      // Each job binds its own permissions matrix and roles.
      if (handler) await withPolicyScope(() => handler(job, { db, env: options.env }));
      else if (!job.type.startsWith("event:"))
        throw new Error(`No handler is registered for job type ${job.type}.`);
      const [saved] = await db
        .update(jobs)
        .set({
          status: "succeeded",
          lockedAt: null,
          startedAt: null,
          lastError: null,
          completedAt: now(),
        })
        .where(held(job))
        .returning({ id: jobs.id });
      if (saved) summary.succeeded += 1;
    } catch (error) {
      console.error(JSON.stringify({ event: "job_failed", jobId: job.id, type: job.type, attempt: job.attempts, ...errorFields(error) }));
      await failTry(job, describeError(error));
    }
  }
  return summary;
}

export const toJob = (row: JobRow): Job => ({
  id: row.id,
  type: row.type,
  status: row.status,
  attempts: row.attempts,
  runAt: row.runAt.toISOString(),
  lastError: row.lastError,
  createdAt: row.createdAt.toISOString(),
});

export async function listJobs(
  db: Db,
  status: JobStatus,
  limit = 50,
): Promise<Job[]> {
  const rows = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, status), isNull(jobs.archivedAt)))
    .orderBy(desc(jobs.updatedAt))
    .limit(limit);
  return rows.map(toJob);
}

// Puts a failed job back in the queue with a fresh set of attempts. Returns
// undefined when the job doesn't exist or isn't failed.
export async function retryFailedJob(
  db: Db,
  id: string,
  now = new Date(),
): Promise<Job | undefined> {
  const [row] = await db
    .update(jobs)
    .set({
      status: "pending",
      attempts: 0,
      runAt: now,
      lockedAt: null,
      startedAt: null,
      lastError: null,
    })
    .where(and(eq(jobs.id, id), eq(jobs.status, "failed")))
    .returning();
  return row && toJob(row);
}
