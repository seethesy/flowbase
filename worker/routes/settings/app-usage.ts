import { Hono } from "hono";
import { usageBatchSchema, usageCollectionInputSchema } from "../../../shared/app-usage";
import { usageReportQuerySchema } from "../../../shared/app-usage-reports";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { afterResponseDb, ApiError, fail, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { forgetUsageLookups, recordUsageEvents, setUsageCollection, usageRateLimited, usageStatus, validUsageEvents } from "../../records/settings/app-usage";
import { usageReport } from "../../records/settings/app-usage-reports";
import { errorFields } from "../../errors";

// App usage analytics, mounted at /api/app-usage:
//   POST /events      any signed-in person: a batch of their own usage events
//   GET  /status      any signed-in person: whether events are collected
//   PUT  /collection  Software Engineer: turn collection on or off for the whole company
//   GET  /report      Software Engineer: the App analytics reports
// /events writes nothing anyone sees, so it sends no realtime ping (NO_PING,
// worker/realtime.ts). It answers before storing: the events are written after
// the response on a client of their own, and a failure there loses those
// events and nothing else.
export function appUsageRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor; isolateCaches?: boolean }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  // With isolate caches off every request reads the switch and jobs afresh.
  if (options.isolateCaches === false)
    routes.use("*", async (_c, next) => {
      forgetUsageLookups();
      await next();
    });

  routes.post("/events", requirePermission("auth.read"), async (c) => {
    const batch = await parseBody(c, usageBatchSchema);
    const actor = c.get("actor");
    if (usageRateLimited(actor.userId)) return fail(c, 429, "RATE_LIMITED", "Too many usage reports. Try again later.");
    const events = validUsageEvents(batch.events);
    if (events.length && options.withDb)
      await afterResponseDb(c, options.withDb, (db) => recordUsageEvents(db, actor, { session: batch.session, events }, c.env), (error) =>
        console.error(JSON.stringify({
          event: "usage_store_failed",
          requestId: c.get("requestId"),
          ...errorFields(error),
        })));
    return c.json({ accepted: events.length }, 202);
  });

  routes.get("/status", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db) => usageStatus(db, c.env))));

  routes.put("/collection", requirePermission("usage.analytics"), async (c) => {
    const { enabled } = await parseBody(c, usageCollectionInputSchema);
    return c.json(await record(c, (db, actor) => setUsageCollection(db, actor, enabled, c.env)));
  });

  routes.get("/report", requirePermission("usage.analytics"), async (c) => {
    const parsed = usageReportQuerySchema.safeParse({
      from: c.req.query("from") || undefined,
      to: c.req.query("to") || undefined,
      role: c.req.query("role") || undefined,
    });
    if (!parsed.success) throw new ApiError(400, "INVALID_REQUEST", parsed.error.issues[0]?.message ?? "Check the range.");
    return c.json(await record(c, (db) => usageReport(db, c.env, parsed.data)));
  });
  return routes;
}
