import { Hono } from "hono";
import { approvePayrollSchema, reopenPayrollSchema, staffHoursSaveSchema } from "../../../shared/compensation";
import { approveManySchema } from "../../../shared/hours-approvals";
import { requirePermission } from "../../auth";
import { pageRequest, parseBody, recordRunner, sendPage, type AppEnv, type RunWithDb } from "../../hono";
import { getEarnings, listPaychecks } from "../../records/staff/earnings";
import { approvePayroll, getPayroll, reopenPayroll } from "../../records/staff/payroll";
import { approveStaffHours, getStaffHours, saveStaffHours } from "../../records/staff/staff-hours";
import { periodParam } from "./staff-pay";

// Compensation › Earnings, mounted at /api/earnings: the signed-in person's own.
export function earningsRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const signedIn = requirePermission("auth.read");
  routes.get("/", signedIn, async (c) => {
    const period = periodParam(c);
    return c.json(await record(c, (db, actor) => getEarnings(db, actor, period)));
  });
  routes.get("/past", signedIn, async (c) => {
    const page = pageRequest(c);
    return sendPage(c, await record(c, (db, actor) => listPaychecks(db, actor, page)));
  });
  return routes;
}

// Compensation › Staff Hours, mounted at /api/staff-hours. The Staff Pay area
// (Admin and Software Engineer by default); everyone else gets 403.
export function staffHoursRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const write = requirePermission("staff.pay.write");
  routes.get("/", requirePermission("staff.pay.read"), async (c) => {
    const period = periodParam(c);
    return c.json(await record(c, (db, actor) => getStaffHours(db, actor, period)));
  });
  routes.post("/save", write, async (c) => {
    const input = await parseBody(c, staffHoursSaveSchema);
    return c.json(await record(c, (db, actor) => saveStaffHours(db, actor, input)));
  });
  routes.post("/approve", write, async (c) => {
    const { ids } = await parseBody(c, approveManySchema);
    return c.json(await record(c, (db, actor) => approveStaffHours(db, actor, ids)));
  });
  return routes;
}

// Compensation › Payroll, mounted at /api/payroll, for the same people.
export function payrollRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const write = requirePermission("staff.pay.write");
  routes.get("/", requirePermission("staff.pay.read"), async (c) => {
    const period = periodParam(c);
    return c.json(await record(c, (db, actor) => getPayroll(db, actor, period)));
  });
  routes.post("/approve", write, async (c) => {
    const input = await parseBody(c, approvePayrollSchema);
    return c.json(await record(c, (db, actor) => approvePayroll(db, actor, input)));
  });
  routes.post("/reopen", write, async (c) => {
    const input = await parseBody(c, reopenPayrollSchema);
    return c.json(await record(c, (db, actor) => reopenPayroll(db, actor, input)));
  });
  return routes;
}
