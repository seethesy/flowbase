import { Hono } from "hono";
import { payScheduleInputSchema } from "../../../shared/pay-periods";
import { positionPayUpdateSchema, staffRateInputSchema, staffRateUpdateSchema } from "../../../shared/pay-rates";
import { requirePermission } from "../../auth";
import { idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { addStaffRate, getPayRates, removeStaffRate, savePositionPay, updateStaffRate } from "../../records/staff/pay-rates";
import { getPaySchedule, savePaySchedule } from "../../records/staff/pay-schedule";

// Company Settings › Setup › Compensation, mounted at /api/pay-settings: the pay
// schedule, each position's rate and people's own rates. The Staff Pay area
// (Admin by default); everyone else gets 403.
export function paySettingsRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const read = requirePermission("staff.pay.read");
  const write = requirePermission("staff.pay.write");

  routes.get("/rates", read, async (c) => c.json(await record(c, (db, actor) => getPayRates(db, actor))));
  routes.patch("/positions/:id", write, async (c) => {
    const id = idParam(c, "Position");
    const input = await parseBody(c, positionPayUpdateSchema);
    return c.json(await record(c, (db, actor) => savePositionPay(db, actor, id, input)));
  });
  routes.post("/staff-rates", write, async (c) => {
    const input = await parseBody(c, staffRateInputSchema);
    return c.json(await record(c, (db, actor) => addStaffRate(db, actor, input)), 201);
  });
  routes.patch("/staff-rates/:id", write, async (c) => {
    const id = idParam(c, "Pay rate");
    const input = await parseBody(c, staffRateUpdateSchema);
    return c.json(await record(c, (db, actor) => updateStaffRate(db, actor, id, input)));
  });
  routes.delete("/staff-rates/:id", write, async (c) => {
    const id = idParam(c, "Pay rate");
    return c.json(await record(c, (db, actor) => removeStaffRate(db, actor, id)));
  });

  routes.get("/schedule", read, async (c) => c.json(await record(c, (db, actor) => getPaySchedule(db, actor))));
  routes.put("/schedule", write, async (c) => {
    const input = await parseBody(c, payScheduleInputSchema);
    return c.json(await record(c, (db, actor) => savePaySchedule(db, actor, input)));
  });
  return routes;
}
