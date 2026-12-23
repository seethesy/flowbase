import { Hono } from "hono";
import { costLineInputSchema, costsCompleteInputSchema, eventRevenueInputSchema, newCostLineInputSchema } from "../../../shared/event-financials";
import { requirePermission } from "../../auth";
import { idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { touches } from "../../realtime";
import {
  addCostLine,
  archiveCostLine,
  getEventFinancials,
  saveCostsComplete,
  saveEventRevenue,
  updateCostLine,
} from "../../records/sales/event-financials";

// A Finished event's revenue and cost lines, mounted at /api/events. Every call
// answers with the whole card. The record layer answers 403 unless the user may
// see the event's payments.
export function eventFinancialsRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);

  routes.get("/:id/financials", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getEventFinancials(db, actor, id)));
  });
  routes.put("/:id/financials", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, eventRevenueInputSchema);
    return c.json(await record(c, (db, actor) => saveEventRevenue(db, actor, id, input)));
  });
  routes.put("/:id/financials/costs-complete", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, costsCompleteInputSchema);
    return c.json(await record(c, (db, actor) => saveCostsComplete(db, actor, id, input)));
  });
  routes.post("/:id/financials/costs", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, newCostLineInputSchema);
    if (input.newCategory) touches(c, "settings");
    return c.json(await record(c, (db, actor) => addCostLine(db, actor, id, input)), 201);
  });
  routes.put("/:id/financials/costs/:lineId", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Cost", "lineId");
    const input = await parseBody(c, costLineInputSchema);
    if (input.newCategory) touches(c, "settings");
    return c.json(await record(c, (db, actor) => updateCostLine(db, actor, id, lineId, input)));
  });
  routes.post("/:id/financials/costs/:lineId/archive", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Cost", "lineId");
    return c.json(await record(c, (db, actor) => archiveCostLine(db, actor, id, lineId)));
  });
  return routes;
}
