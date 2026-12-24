import { Hono, type Context } from "hono";
import type { z } from "zod";
import { figuresQuerySchema, periodQuerySchema } from "../../../shared/analytics";
import { targetsInputSchema, targetYearSchema } from "../../../shared/analytics-targets";
import { forecastQuerySchema } from "../../../shared/revenue-forecast";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, parseBody, queryParam, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { cashFlowReport } from "../../records/analytics/cash-flow";
import { figuresReport } from "../../records/analytics/figures";
import { revenueForecast } from "../../records/analytics/revenue-forecast";
import { scorecard } from "../../records/analytics/scorecard";
import { readTargets, saveTargets } from "../../records/analytics/targets";

// A report's query, or a 400 that says what is wrong with it.
function readQuery<S extends z.ZodType>(schema: S, query: unknown): z.output<S> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) throw new ApiError(400, "INVALID_REQUEST", parsed.error.issues[0]?.message ?? "Invalid request.");
  return parsed.data;
}
const period = (c: Context<AppEnv>) => ({ from: c.req.query("from"), to: c.req.query("to"), types: c.req.queries("type") });

// The business figures, mounted at /api/analytics. Reports ask for the figures
// they show; the record layer refuses the ones the person may not read.
export function analyticsRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  // ?from=&to=&figure=&figure=&type=&type=&by=
  routes.get("/figures", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(figuresQuerySchema, { ...period(c), figures: c.req.queries("figure"), by: queryParam(c, "by") });
    return c.json(await record(c, (db, actor) => figuresReport(db, actor, query)));
  });
  // Overview's scorecard: ?from=&to=&type=&type=
  routes.get("/scorecard", requirePermission("analytics.read"), async (c) => {
    const query = readQuery(periodQuerySchema, period(c));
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
  return routes;
}
