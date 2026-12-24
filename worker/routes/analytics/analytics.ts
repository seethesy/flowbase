import { Hono } from "hono";
import { figuresQuerySchema } from "../../../shared/analytics";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, queryParam, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { figuresReport } from "../../records/analytics/figures";
import { pricingSimulatorRoutes } from "./pricing-simulator";
import { vendorPriceRoutes } from "./vendor-prices";

// The business figures, mounted at /api/analytics. Reports ask for the figures
// they show; the record layer refuses the ones the person may not read.
export function analyticsRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  // ?from=&to=&figure=&figure=&type=&type=&by=
  routes.get("/figures", requirePermission("analytics.read"), async (c) => {
    const query = figuresQuerySchema.safeParse({
      from: c.req.query("from"), to: c.req.query("to"),
      figures: c.req.queries("figure"), types: c.req.queries("type"), by: queryParam(c, "by"),
    });
    if (!query.success) throw new ApiError(400, "INVALID_REQUEST", query.error.issues[0]?.message ?? "Invalid request.");
    return c.json(await record(c, (db, actor) => figuresReport(db, actor, query.data)));
  });
  routes.route("/vendor-prices", vendorPriceRoutes(record));
  routes.route("/pricing-simulator", pricingSimulatorRoutes(record));
  return routes;
}
