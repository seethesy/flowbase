import { Hono } from "hono";
import { baselineQuerySchema } from "../../../shared/pricing-simulator";
import { requirePermission } from "../../auth";
import { ApiError, type AppEnv, type recordRunner } from "../../hono";
import { pricingBaseline, simulatorProposals } from "../../records/analytics/pricing-baseline";

// What the Pricing Simulator starts from, mounted at
// /api/analytics/pricing-simulator. It has no route that writes; the record
// layer refuses whoever may not see costs and payments.
export function pricingSimulatorRoutes(record: ReturnType<typeof recordRunner>) {
  const routes = new Hono<AppEnv>();
  routes.get("/proposals", requirePermission("analytics.read"), async (c) => {
    const search = (c.req.query("search") ?? "").trim().slice(0, 200);
    return c.json(await record(c, (db, actor) => simulatorProposals(db, actor, search)));
  });
  // ?event=<id> or ?proposal=<id>
  routes.get("/baseline", requirePermission("analytics.read"), async (c) => {
    const query = baselineQuerySchema.safeParse(c.req.query());
    if (!query.success) throw new ApiError(400, "INVALID_REQUEST", "Choose one event or one proposal.");
    return c.json(await record(c, (db, actor) => pricingBaseline(db, actor, query.data)));
  });
  return routes;
}
