import { Hono } from "hono";
import { id } from "../../../shared/schema-primitives";
import { requirePermission } from "../../auth";
import { ApiError, type AppEnv, type recordRunner } from "../../hono";
import { vendorPriceItems, vendorPrices } from "../../records/analytics/vendor-prices";

// Vendor Price History, mounted at /api/analytics/vendor-prices. The record
// layer refuses someone who doesn't read all of Analytics or can't see costs.
export function vendorPriceRoutes(record: ReturnType<typeof recordRunner>) {
  const routes = new Hono<AppEnv>();
  // The items with a price, for the report's picker.
  routes.get("/items", requirePermission("analytics.read"), async (c) => c.json(await record(c, vendorPriceItems)));
  // ?item=
  routes.get("/", requirePermission("analytics.read"), async (c) => {
    const item = id.safeParse(c.req.query("item"));
    if (!item.success) throw new ApiError(400, "INVALID_REQUEST", "Pick an item.");
    return c.json(await record(c, (db, actor) => vendorPrices(db, actor, item.data)));
  });
  return routes;
}
