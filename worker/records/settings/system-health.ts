import { connectionStatuses } from "../../../shared/connections";
import { readConnectionActivity } from "./connections";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db, DbLike } from "../../db/client";
import type { Bindings } from "../../bindings";
import { backupRuns, jobs, notifications, systemHealth, users } from "../../db/schema";
import { deliverNow } from "../../notifications/fanout";
import { storageBytes } from "./usage";
import { developerLink } from "../../../shared/settings-tabs";
import { senderAddress } from "../../../shared/crm-name";
import { loadCrmName } from "./crm-name";
import { CHECK_NAMES, nextRun, RUN_KINDS, RUN_NAMES, type CheckName, type RunKind, type ScheduledRun } from "../../jobs/scheduled-checks";
import { formatBusinessDateTime } from "../../../shared/time";
import { APP_VERSION } from "../../../shared/version";
import { backupMissed, jobsHealth, type SystemStatus } from "../../../shared/system-health";

// The rows of system_health about the scheduled checks: one per check that has
// failed, and one per kind of run with the time the last one finished.
const checkKey = (name: CheckName) => `check:${name}`;
const runKey = (kind: RunKind) => `run:${kind}`;
const isScheduledKey = (key: string) => key.startsWith("check:") || key.startsWith("run:");

// The run finished: the heartbeat `/api/health` reads, and when a run of each kind
// this one was finished last, all in one statement. A kind with no time yet gets
// one to start from; a kind that finished has no problem any more.
export async function recordCronCompletion(db: Db, now = new Date(), run?: Pick<ScheduledRun, "tick" | "work">) {
  // Its trigger can fire a moment before the tick.
  const at = run && run.tick > now ? run.tick : now;
  const finished = ["cron", ...(run ? RUN_KINDS.filter((kind) => run.work[kind]).map(runKey) : [])];
  await db.insert(systemHealth)
    .values([{ key: "cron", lastCompletedAt: now }, ...(run ? RUN_KINDS.map((kind) => ({ key: runKey(kind), lastCompletedAt: at })) : [])])
    .onConflictDoUpdate({
      target: systemHealth.key,
      set: { lastCompletedAt: sql`excluded.last_completed_at`, active: false },
      setWhere: inArray(systemHealth.key, finished),
    });
}

export async function readHealthFacts(db: DbLike) {
  const [heartbeat] = await db.select().from(systemHealth).where(eq(systemHealth.key, "cron"));
  const [latest] = await db.select().from(backupRuns).where(isNull(backupRuns.archivedAt))
    .orderBy(desc(backupRuns.finishedAt)).limit(1);
  const [successful] = await db.select().from(backupRuns)
    .where(and(eq(backupRuns.status, "passed"), isNull(backupRuns.archivedAt)))
    .orderBy(desc(backupRuns.finishedAt)).limit(1);
  return { heartbeat: heartbeat?.lastCompletedAt ?? null, latest: latest ?? null, successful: successful ?? null };
}

type Problems = Map<string, { title: string; body: string; daily?: boolean }>;

// Adds a problem for each check that failed on two of its runs in a row, and for
// each kind of run of which two in a row never finished. A run that is cut off
// throws nothing, so the runs after it tell by the time of the last one that finished.
async function scanScheduledChecks(tx: DbLike, now: Date, run: ScheduledRun, states: (typeof systemHealth.$inferSelect)[], problems: Problems) {
  const rows = new Map(states.map((state) => [state.key, state]));
  for (const [name, error] of run.checks) {
    const key = checkKey(name);
    const old = rows.get(key);
    if (error === null) {
      if (old?.active || old?.failingSince)
        await tx.update(systemHealth).set({ active: false, failingSince: null }).where(eq(systemHealth.key, key));
    } else if (old?.failingSince) {
      problems.set(key, {
        title: `Scheduled check failing: ${CHECK_NAMES[name]}`,
        body: `It has failed since ${formatBusinessDateTime(old.failingSince)}. ${error}`,
      });
    } else {
      await tx.insert(systemHealth).values({ key, failingSince: now })
        .onConflictDoUpdate({ target: systemHealth.key, set: { failingSince: now } });
    }
  }
  for (const kind of RUN_KINDS) {
    const last = rows.get(runKey(kind))?.lastCompletedAt;
    // This run is of that kind and has come to its end.
    if (!last || run.work[kind] || nextRun(kind, nextRun(kind, last)) >= run.tick) continue;
    problems.set(runKey(kind), {
      title: `${RUN_NAMES[kind]} checks stop before they finish`,
      body: `No ${RUN_NAMES[kind].toLowerCase()} run has finished since ${formatBusinessDateTime(last)}. A check probably uses up the time or the memory one run may use.`,
    });
  }
}

// Persist transitions and notifications together. A row lock serializes concurrent
// cron/ingest checks, including recovery followed by the same problem recurring.
// `run` is the scheduled run this scan ends; without one (after a backup report)
// what is known about the scheduled checks stays as it is.
export async function scanSystemHealth(db: Db, now = new Date(), run?: ScheduledRun) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('system-health'))`);
    const facts = await readHealthFacts(tx);
    const failed = await tx.select().from(jobs).where(and(eq(jobs.status, "failed"), isNull(jobs.archivedAt)))
      .orderBy(desc(jobs.updatedAt));
    const problems: Problems = new Map();
    if (backupMissed(facts.successful?.finishedAt ?? null, now))
      problems.set("backup", { title: "Nightly backup missed", body: "No successful backup has been reported in 36 hours." });
    if (facts.latest?.restore === "failed")
      problems.set("restore", { title: "Backup restore check failed", body: facts.latest.error || "The latest backup could not be restored." });
    for (const job of failed) if (!problems.has(`job:${job.type}`))
      problems.set(`job:${job.type}`, { title: `Background job failed: ${job.type}`, body: job.lastError || "The job failed after all retry attempts.", daily: true });
    const states = await tx.select().from(systemHealth);
    if (run) await scanScheduledChecks(tx, now, run, states, problems);
    for (const state of states) if (state.active && !problems.has(state.key) && !isScheduledKey(state.key))
      await tx.update(systemHealth).set({ active: false }).where(eq(systemHealth.id, state.id));
    const engineers = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.role, "software_engineer"), eq(users.status, "active"), eq(users.hasAccount, true), isNull(users.archivedAt)));
    for (const [key, problem] of problems) {
      const old = states.find((state) => state.key === key);
      if (old?.active) continue;
      const capped = problem.daily && old?.lastNotifiedAt?.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
      const notify = !capped && engineers.length > 0;
      await tx.insert(systemHealth).values({ key, active: true, lastNotifiedAt: notify ? now : old?.lastNotifiedAt })
        .onConflictDoUpdate({ target: systemHealth.key, set: { active: true, ...(notify ? { lastNotifiedAt: now } : {}) } });
      if (!notify) continue;
      await deliverNow(tx, "system_health", `system-health:${key}:${crypto.randomUUID()}`, engineers.map(({ id }) => ({
        userId: id, title: problem.title, body: problem.body, link: developerLink("connections"),
      })), now);
    }
  });
}

export async function readSystemStatus(db: Db, env: Bindings, now = new Date()): Promise<SystemStatus> {
  const facts = await readHealthFacts(db);
  const counts = await db.select({ status: jobs.status, count: sql<number>`count(*)::int` }).from(jobs)
    .where(isNull(jobs.archivedAt)).groupBy(jobs.status);
  const failed = await db.select().from(jobs).where(and(eq(jobs.status, "failed"), isNull(jobs.archivedAt)))
    .orderBy(desc(jobs.updatedAt));
  const [email] = await db.select({ at: sql<Date | null>`max(${notifications.emailedAt})` }).from(notifications);
  const storage = await storageBytes(db, env.STORAGE_BUCKET).catch(() => null);
  const crmName = await loadCrmName(db);
  return {
    connections: connectionStatuses(env, await readConnectionActivity(db)),
    checkedAt: now.toISOString(), appUrl: env.APP_URL ?? null, database: "reachable",
    version: env.APP_VERSION ?? APP_VERSION, deployedAt: env.CF_VERSION_METADATA?.timestamp ?? null,
    jobs: { status: jobsHealth(facts.heartbeat, now), lastCompletedAt: facts.heartbeat?.toISOString() ?? null,
      failed: counts.find((r) => r.status === "failed")?.count ?? 0,
      waiting: counts.find((r) => r.status === "pending")?.count ?? 0,
      failures: failed.map((job) => ({ id: job.id, type: job.type, attempts: job.attempts,
        at: job.updatedAt.toISOString(), error: job.lastError ?? "The job failed after all retry attempts." })) },
    storage: storage ? { provider: "Supabase Storage", bytes: storage.bytes } : null,
    backup: { missed: backupMissed(facts.successful?.finishedAt ?? null, now),
      successful: facts.successful ? { at: facts.successful.finishedAt.toISOString(), dumpBytes: facts.successful.dumpBytes, filesCopied: facts.successful.filesCopied } : null,
      restore: facts.latest ? { result: facts.latest.restore, tables: facts.latest.tables, expectedTables: facts.latest.expectedTables,
        migrations: facts.latest.migrations, expectedMigrations: facts.latest.expectedMigrations } : null },
    email: { configured: Boolean(env.EMAIL_API_KEY?.trim() && env.EMAIL_FROM?.trim()), sender: env.EMAIL_FROM ? senderAddress(env.EMAIL_FROM, crmName) : null,
      lastSentAt: email?.at ? new Date(email.at).toISOString() : null },
  };
}
