import { connectionStatuses } from "../../../shared/connections";
import { readConnectionActivity } from "./connections";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { adminRoles } from "../../../shared/access";
import type { Db, DbLike } from "../../db/client";
import type { Bindings } from "../../bindings";
import { backupRuns, jobs, notifications, systemHealth, users } from "../../db/schema";
import { enqueueJob } from "../../jobs/queue";
import { deliver } from "../../notifications/fanout";
import { storageBytes } from "./usage";
import { developerLink } from "../../../shared/settings-tabs";
import { senderAddress } from "../../../shared/crm-name";
import { loadCrmName } from "./crm-name";
import { APP_VERSION } from "../../../shared/version";
import { backupMissed, jobsHealth, type SystemStatus } from "../../../shared/system-health";

export async function recordCronCompletion(db: Db, now = new Date()) {
  await db.insert(systemHealth).values({ key: "cron", lastCompletedAt: now })
    .onConflictDoUpdate({ target: systemHealth.key, set: { lastCompletedAt: now } });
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

// Persist transitions and notifications together. A row lock serializes concurrent
// cron/ingest checks, including recovery followed by the same problem recurring.
export async function scanSystemHealth(db: Db, now = new Date()) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('system-health'))`);
    const facts = await readHealthFacts(tx);
    const failed = await tx.select().from(jobs).where(and(eq(jobs.status, "failed"), isNull(jobs.archivedAt)))
      .orderBy(desc(jobs.updatedAt));
    const problems = new Map<string, { title: string; body: string; daily?: boolean }>();
    if (backupMissed(facts.successful?.finishedAt ?? null, now))
      problems.set("backup", { title: "Nightly backup missed", body: "No successful backup has been reported in 36 hours." });
    if (facts.latest?.restore === "failed")
      problems.set("restore", { title: "Backup restore check failed", body: facts.latest.error || "The latest backup could not be restored." });
    for (const job of failed) if (!problems.has(`job:${job.type}`))
      problems.set(`job:${job.type}`, { title: `Background job failed: ${job.type}`, body: job.lastError || "The job failed after all retry attempts.", daily: true });
    const states = await tx.select().from(systemHealth);
    for (const state of states) if (state.active && !problems.has(state.key))
      await tx.update(systemHealth).set({ active: false }).where(eq(systemHealth.id, state.id));
    const admins = await tx.select({ id: users.id }).from(users)
      .where(and(inArray(users.role, adminRoles), eq(users.status, "active"), eq(users.hasAccount, true), isNull(users.archivedAt)));
    for (const [key, problem] of problems) {
      const old = states.find((state) => state.key === key);
      if (old?.active) continue;
      const capped = problem.daily && old?.lastNotifiedAt?.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
      const notify = !capped && admins.length > 0;
      await tx.insert(systemHealth).values({ key, active: true, lastNotifiedAt: notify ? now : old?.lastNotifiedAt })
        .onConflictDoUpdate({ target: systemHealth.key, set: { active: true, ...(notify ? { lastNotifiedAt: now } : {}) } });
      if (!notify) continue;
      // Deliver in the same transaction, so a terminal job/backup error appears
      // immediately; its email still goes through the existing durable queue.
      const event = await enqueueJob(tx, { type: "event:system.health_alert", payload: {},
        idempotencyKey: `system-health:${key}:${crypto.randomUUID()}` });
      if (event) {
        await deliver(tx, event, "system_health", admins.map(({ id }) => ({
          userId: id, title: problem.title, body: problem.body, link: developerLink("connections"),
        })));
        await tx.update(jobs).set({ status: "succeeded", completedAt: now }).where(eq(jobs.id, event.id));
      }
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
