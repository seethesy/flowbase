import { Hono } from "hono";
import type { z } from "zod";
import { figuresQuerySchema } from "../../../shared/analytics";
import { journeyQuerySchema, leadTimesQuerySchema, lostQuerySchema, replyTimesQuerySchema } from "../../../shared/sales-reports";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, queryParam, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { figuresReport } from "../../records/analytics/figures";
import { journeyReport, leadTimesReport, lostReport, replyTimesReport } from "../../records/analytics/sales-reports";

// What a report was asked for; a query it can't answer is refused.
function asked<S extends z.ZodType>(schema: S, query: Record<keyof z.input<S>, unknown>): z.output<S> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) throw new ApiError(400, "INVALID_REQUEST", parsed.error.issues[0]?.message ?? "Invalid request.");
  return parsed.data;
}
// ?from=&to=&type=&type=, which every report takes.
const reportQuery = (c: AppContext) => ({ from: c.req.query("from"), to: c.req.query("to"), types: c.req.queries("type") });

// The business reports, mounted at /api/analytics: the shared figures, and the
// Sales tab's own reports. The record layer refuses what the person may not read.
export function analyticsRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  // &figure=&figure=&by=
  routes.get("/figures", requirePermission("analytics.read"), async (c) => {
    const query = asked(figuresQuerySchema, { ...reportQuery(c), figures: c.req.queries("figure"), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => figuresReport(db, actor, query)));
  });
  // &source=&source=&salesperson=<user id>
  routes.get("/journey", requirePermission("analytics.read"), async (c) => {
    const query = asked(journeyQuerySchema, { ...reportQuery(c), sources: c.req.queries("source"), salespeople: c.req.queries("salesperson") });
    return c.json(await record(c, (db, actor) => journeyReport(db, actor, query)));
  });
  // &source=&source=
  routes.get("/reply-times", requirePermission("analytics.read"), async (c) => {
    const query = asked(replyTimesQuerySchema, { ...reportQuery(c), sources: c.req.queries("source") });
    return c.json(await record(c, (db, actor) => replyTimesReport(db, actor, query)));
  });
  // &by=
  routes.get("/lost", requirePermission("analytics.read"), async (c) => {
    const query = asked(lostQuerySchema, { ...reportQuery(c), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => lostReport(db, actor, query)));
  });
  // &by=
  routes.get("/lead-times", requirePermission("analytics.read"), async (c) => {
    const query = asked(leadTimesQuerySchema, { ...reportQuery(c), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => leadTimesReport(db, actor, query)));
  });
  return routes;
}
