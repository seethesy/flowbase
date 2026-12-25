import { readSystemStatus } from "../../records/settings/system-health";
import { APP_VERSION } from "../../../shared/version";
import { senderAddress } from "../../../shared/crm-name";
import { Hono } from "hono";
import { desc } from "drizzle-orm";
import { z } from "zod";
import { jobStatusSchema } from "../../../shared/api";
import { id as idSchema } from "../../../shared/schema-primitives";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { fail, runDb, type AppEnv, type RunWithDb } from "../../hono";
import { listReceipts, replayReceipt } from "../../ingest/receipts";
import { listJobs, retryFailedJob } from "../../jobs/queue";
import { backupRuns, collectorSites, smsOutbox } from "../../db/schema";
import { collectorSiteNames, listCollectorHealth } from "../../records/home/collector-health";
import { flushUsage, providerMetricsConfigured, refreshUsage } from "../../records/settings/usage";
import { readConnectionActivity } from "../../records/settings/connections";
import { connectionStatuses } from "../../../shared/connections";
import { errorFields } from "../../errors";

// What Developer › Connections reads and runs: background work, ingestion,
// outside services, usage and the SMS outbox. Software Engineers only.
export function adminRoutes(options: {
  withDb?: RunWithDb;
  resolveActor?: ResolveActor;
}) {
  const admin = new Hono<AppEnv>();
  admin.use("*", requireActor(options.resolveActor));

  // Requests and queries come from Cloudflare when its token is set; otherwise
  // this isolate's pending estimate is written first.
  admin.get("/usage", requirePermission("developer.read"), async (c) => {
    const provider = providerMetricsConfigured(c.env);
    return c.json(await runDb(options.withDb, c, async (db) => {
      if (!provider) await flushUsage(db).catch((error: unknown) => console.error(JSON.stringify({ event: "usage_flush_failed", ...errorFields(error) })));
      return refreshUsage(db, new Date(), { provider, storageBucket: c.env?.STORAGE_BUCKET });
    }));
  });

  admin.get("/sms-outbox", requirePermission("developer.read"), async (c) =>
    c.json(await runDb(options.withDb, c, (db) => db.select().from(smsOutbox)
      .orderBy(desc(smsOutbox.createdAt)).limit(100))),
  );
  // Each service's status from which of its Worker secrets exist. Only the
  // missing secrets' names are sent, never a value.
  admin.get("/connections", requirePermission("developer.read"), async (c) => {
    const activity = await runDb(options.withDb, c, readConnectionActivity);
    return c.json(connectionStatuses(c.env ?? {}, activity));
  });
  admin.get("/system-status", requirePermission("developer.read"), async (c) => {
    try {
      return c.json(await runDb(options.withDb, c, (db) => readSystemStatus(db, c.env)));
    } catch (error) {
      console.error(JSON.stringify({ event: "system_status_unavailable", requestId: c.get("requestId"), ...errorFields(error) }));
      return c.json({ connections: connectionStatuses(c.env, { webhooks: {}, mailbox: null }), checkedAt: new Date().toISOString(), appUrl: c.env.APP_URL ?? null,
        database: "unreachable", version: c.env.APP_VERSION ?? APP_VERSION,
        deployedAt: c.env.CF_VERSION_METADATA?.timestamp ?? null, jobs: null, storage: null, backup: null,
        email: { configured: Boolean(c.env.EMAIL_API_KEY?.trim() && c.env.EMAIL_FROM?.trim()),
          // The name comes from the database: only the address is known without it.
          sender: c.env.EMAIL_FROM ? senderAddress(c.env.EMAIL_FROM, "") : null, lastSentAt: null } });
    }
  });
  // Nightly backup results, newest first, for the backup alerts and the System
  // status card.
  admin.get("/backup-runs", requirePermission("developer.read"), async (c) =>
    c.json(await runDb(options.withDb, c, (db) => db.select().from(backupRuns)
      .orderBy(desc(backupRuns.finishedAt)).limit(100))),
  );
  admin.get("/collector-health", requirePermission("developer.read"), async (c) =>
    c.json(await runDb(options.withDb, c, listCollectorHealth)),
  );
  admin.put("/collector-health/:site", requirePermission("developer.read"), async (c) => {
    const site = c.req.param("site");
    if (!collectorSiteNames.includes(site as typeof collectorSiteNames[number]))
      return fail(c, 400, "INVALID_REQUEST", "Unknown collector site.");
    const parsed = z.object({ noLeadsGapHours: z.number().int().min(1).max(720),
      failureThreshold: z.number().int().min(1).max(20) }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "INVALID_REQUEST", "Invalid collector limits.");
    await runDb(options.withDb, c, (db) => db.insert(collectorSites)
      .values({ site, ...parsed.data })
      .onConflictDoUpdate({ target: collectorSites.site, set: parsed.data }));
    return c.json({ saved: true });
  });

  admin.get("/jobs", requirePermission("developer.read"), async (c) => {
    const status = jobStatusSchema.safeParse(c.req.query("status") ?? "failed");
    if (!status.success)
      return fail(c, 400, "INVALID_REQUEST", "Invalid request.");
    return c.json(
      await runDb(options.withDb, c, (db) => listJobs(db, status.data)),
    );
  });
  admin.post("/jobs/:id/retry", requirePermission("developer.read"), async (c) => {
    const id = idSchema.safeParse(c.req.param("id"));
    const job =
      id.success &&
      (await runDb(options.withDb, c, (db) => retryFailedJob(db, id.data)));
    if (!job) return fail(c, 404, "NOT_FOUND", "No failed job has that id.");
    return c.json(job);
  });

  admin.get(
    "/ingest-receipts",
    requirePermission("developer.read"),
    async (c) => {
      const status = c.req.query("status") ?? "all";
      if (status !== "all" && status !== "failed" && status !== "unprocessed")
        return fail(c, 400, "INVALID_REQUEST", "Invalid request.");
      return c.json(
        await runDb(options.withDb, c, (db) =>
          listReceipts(db, {
            source: c.req.query("source"),
            status,
          }),
        ),
      );
    },
  );
  admin.post(
    "/ingest-receipts/:id/replay",
    requirePermission("developer.read"),
    async (c) => {
      const id = idSchema.safeParse(c.req.param("id"));
      const receipt =
        id.success &&
        (await runDb(options.withDb, c, (db) => replayReceipt(db, id.data)));
      if (!receipt)
        return fail(
          c,
          404,
          "NOT_FOUND",
          "No replayable receipt has that id.",
        );
      return c.json(receipt);
    },
  );
  return admin;
}
