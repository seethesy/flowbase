import { Hono } from "hono";
import type { z } from "zod";
import { figuresQuerySchema, reportQuerySchema } from "../../../shared/analytics";
import { targetsInputSchema, targetYearSchema } from "../../../shared/analytics-targets";
import { forecastQuerySchema } from "../../../shared/revenue-forecast";
import { journeyQuerySchema, leadTimesQuerySchema, lostQuerySchema, replyTimesQuerySchema } from "../../../shared/sales-reports";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, parseBody, queryParam, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { cashFlowReport } from "../../records/analytics/cash-flow";
import { clientsReport } from "../../records/analytics/clients";
import { figuresReport } from "../../records/analytics/figures";
import { partnersReport } from "../../records/analytics/partners";
import { revenueForecast } from "../../records/analytics/revenue-forecast";
import { journeyReport, leadTimesReport, lostReport, replyTimesReport } from "../../records/analytics/sales-reports";
import { scorecard } from "../../records/analytics/scorecard";
import { readTargets, saveTargets } from "../../records/analytics/targets";
import { pricingSimulatorRoutes } from "./pricing-simulator";
import { vendorPriceRoutes } from "./vendor-prices";

// A report's query, or a 400 that says what is wrong with it.
function readQuery<S extends z.ZodType>(schema: S, query: unknown): z.output<S> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) throw new ApiError(400, "INVALID_REQUEST", parsed.error.issues[0]?.message ?? "Invalid request.");
  return parsed.data;
}
// ?from=&to=&type=&type=: the page's Period and Event Type.
const period = (c: AppContext) => ({ from: c.req.query("from"), to: c.req.query("to"), types: c.req.queries("type") });

// The business reports, mounted at /api/analytics: the shared figures, and the
// reports of a tab's own. The record layer refuses what the person may not read.
export function analyticsRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  // The period, and &figure=&figure=&by=
  routes.get("/figures", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(figuresQuerySchema, { ...period(c), figures: c.req.queries("figure"), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => figuresReport(db, actor, query)));
  });
  // Overview's scorecard: ?from=&to=&type=&type=
  routes.get("/scorecard", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(reportQuerySchema, period(c));
    return c.json(await record(c, (db, actor) => scorecard(db, actor, query)));
  });
  // The yearly targets behind it, for the Admin who sets them.
  routes.get("/targets", requirePermission("analytics.targets"), async (c) => c.json(await record(c, readTargets)));
  routes.put("/targets/:year", requirePermission("analytics.targets"), async (c) => {
    const year = readQuery(targetYearSchema, c.req.param("year"));
    const input = await parseBody(c, targetsInputSchema);
    return c.json(await record(c, (db, actor) => saveTargets(db, actor, year, input)));
  });
  // Overview's Revenue Forecast: ?type=&type=. The next twelve months, whatever
  // the page's Period.
  routes.get("/forecast", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(forecastQuerySchema, { types: c.req.queries("type") });
    return c.json(await record(c, (db, actor) => revenueForecast(db, actor, query)));
  });
  // Overview's Cash Flow: scheduled payments due in, by week and by month.
  routes.get("/cash-flow", requirePermission("analytics.read"), async (c) =>
    c.json(await record(c, (db, actor) => cashFlowReport(db, actor))));
  // Sales. The period, and &source=&source=&salesperson=<user id>
  routes.get("/journey", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(journeyQuerySchema, { ...period(c), sources: c.req.queries("source"), salespeople: c.req.queries("salesperson") });
    return c.json(await record(c, (db, actor) => journeyReport(db, actor, query)));
  });
  // The period, and &source=&source=
  routes.get("/reply-times", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(replyTimesQuerySchema, { ...period(c), sources: c.req.queries("source") });
    return c.json(await record(c, (db, actor) => replyTimesReport(db, actor, query)));
  });
  // The period, and &by=
  routes.get("/lost", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(lostQuerySchema, { ...period(c), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => lostReport(db, actor, query)));
  });
  // The period, and &by=
  routes.get("/lead-times", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(leadTimesQuerySchema, { ...period(c), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => leadTimesReport(db, actor, query)));
  });
  // Clients & Venues.
  routes.get("/clients", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(reportQuerySchema, period(c));
    return c.json(await record(c, (db, actor) => clientsReport(db, actor, query)));
  });
  routes.get("/partners", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(reportQuerySchema, period(c));
    return c.json(await record(c, (db, actor) => partnersReport(db, actor, query)));
  });
  // Operations.
  routes.route("/vendor-prices", vendorPriceRoutes(record));
  routes.route("/pricing-simulator", pricingSimulatorRoutes(record));
  return routes;
}
