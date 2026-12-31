import { Hono } from "hono";
import { localDate } from "../../../shared/schema-primitives";
import { payExceptionInputSchema, payExceptionUpdateSchema } from "../../../shared/staff-pay";
import { requirePermission } from "../../auth";
import { ApiError, idParam, parseBody, queryParam, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { archivePayException, createPayException, listPayExceptions, updatePayException } from "../../records/staff/staff-pay";

// ?period= any day of the pay period to read; none is the one today is in.
export function periodParam(c: AppContext): string | undefined {
  const value = queryParam(c, "period");
  if (value !== undefined && !localDate.safeParse(value).success) throw new ApiError(400, "INVALID_REQUEST", "Choose a pay period.");
  return value;
}

// Pay exceptions, mounted at /api/staff-pay. The Staff Pay area (Admin and
// Software Engineer by default); everyone else gets 403.
export function staffPayRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  // Those of ?period=, or all of them without one.
  routes.get("/exceptions", requirePermission("staff.pay.read"), async (c) => {
    const period = periodParam(c);
    return c.json(await record(c, (db, actor) => listPayExceptions(db, actor, period)));
  });
  routes.post("/exceptions", requirePermission("staff.pay.write"), async (c) => {
    const input = await parseBody(c, payExceptionInputSchema);
    return c.json(await record(c, (db, actor) => createPayException(db, actor, input)), 201);
  });
  routes.patch("/exceptions/:id", requirePermission("staff.pay.write"), async (c) => {
    const target = idParam(c, "Pay exception");
    const input = await parseBody(c, payExceptionUpdateSchema);
    return c.json(await record(c, (db, actor) => updatePayException(db, actor, target, input)));
  });
  routes.delete("/exceptions/:id", requirePermission("staff.pay.write"), async (c) => {
    const target = idParam(c, "Pay exception");
    return c.json(await record(c, (db, actor) => archivePayException(db, actor, target)));
  });
  return routes;
}
