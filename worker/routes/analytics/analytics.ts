import { Hono } from "hono";
import type { Context } from "hono";
import type { z } from "zod";
import { figuresQuerySchema, reportQuerySchema } from "../../../shared/analytics";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, queryParam, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { clientsReport } from "../../records/analytics/clients";
import { figuresReport } from "../../records/analytics/figures";
import { partnersReport } from "../../records/analytics/partners";
import { pricingSimulatorRoutes } from "./pricing-simulator";
import { vendorPriceRoutes } from "./vendor-prices";

// The page's Period and Event Type, as every report is asked: ?from=&to=&type=&type=
function reportQuery<S extends z.ZodType>(c: Context<AppEnv>, schema: S, more: Record<string, unknown> = {}): z.output<S> {
  const query = schema.safeParse({ from: c.req.query("from"), to: c.req.query("to"), types: c.req.queries("type"), ...more });
  if (!query.success) throw new ApiError(400, "INVALID_REQUEST", query.error.issues[0]?.message ?? "Invalid request.");
  return query.data;
}

// The business figures, mounted at /api/analytics. Reports ask for the figures
// they show; the record layer refuses the ones the person may not read.
export function analyticsRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  // And &figure=&figure=&by=
  routes.get("/figures", requirePermission("analytics.read"), async (c) => {
    const query = reportQuery(c, figuresQuerySchema, { figures: c.req.queries("figure"), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => figuresReport(db, actor, query)));
  });
  routes.get("/clients", requirePermission("analytics.read"), async (c) => {
    const query = reportQuery(c, reportQuerySchema);
    return c.json(await record(c, (db, actor) => clientsReport(db, actor, query)));
  });
  routes.get("/partners", requirePermission("analytics.read"), async (c) => {
    const query = reportQuery(c, reportQuerySchema);
    return c.json(await record(c, (db, actor) => partnersReport(db, actor, query)));
  });
  routes.route("/vendor-prices", vendorPriceRoutes(record));
  routes.route("/pricing-simulator", pricingSimulatorRoutes(record));
  return routes;
}
