import { Hono } from "hono";
import { eventHoursInputSchema } from "../../../shared/event-hours";
import { submitHoursSchema } from "../../../shared/compensation";
import { approveManySchema, lineEditSchema } from "../../../shared/hours-approvals";
import { hoursInputSchema, sendBackSchema } from "../../../shared/work-hours";
import { requirePermission } from "../../auth";
import { idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { confirmCard, saveCardLines, skipCard } from "../../records/staff/event-hours";
import { addHours, deleteHours, getMyHours, submitHours, updateHours } from "../../records/staff/hours";
import { approveRows, editRow, enterHours, enterNotWorked, getApprovals, sendRowBack } from "../../records/staff/hours-approvals";
import { periodParam } from "./staff-pay";

// Compensation › Hours, mounted at /api/hours. Everyone who signs in has their own
// hours here. Whose hours someone can approve is decided line by line, so those
// routes ask for a sign-in only and the record refuses the rest.
export function hoursRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const signedIn = requirePermission("auth.read");

  routes.get("/", signedIn, async (c) => {
    const period = periodParam(c);
    return c.json(await record(c, (db, actor) => getMyHours(db, actor, period)));
  });
  routes.post("/", signedIn, async (c) => {
    const input = await parseBody(c, hoursInputSchema);
    return c.json(await record(c, (db, actor) => addHours(db, actor, input)), 201);
  });
  routes.post("/submit", signedIn, async (c) => {
    const input = await parseBody(c, submitHoursSchema);
    return c.json(await record(c, (db, actor) => submitHours(db, actor, input)));
  });

  // Confirm Your Event Hours.
  routes.put("/cards/:id", signedIn, async (c) => {
    const id = idParam(c, "Event hours");
    const { lines } = await parseBody(c, eventHoursInputSchema);
    return c.json(await record(c, (db, actor) => saveCardLines(db, actor, id, lines)));
  });
  routes.post("/cards/:id/confirm", signedIn, async (c) => {
    const id = idParam(c, "Event hours");
    const { lines } = await parseBody(c, eventHoursInputSchema);
    return c.json(await record(c, (db, actor) => confirmCard(db, actor, id, lines)));
  });
  routes.post("/cards/:id/not-worked", signedIn, async (c) => {
    const id = idParam(c, "Event hours");
    return c.json(await record(c, (db, actor) => skipCard(db, actor, id)));
  });

  // Approve Your Team's Hours, and Approve Hours.
  routes.get("/approvals", signedIn, async (c) => c.json(await record(c, (db, actor) => getApprovals(db, actor))));
  routes.post("/approvals/approve", signedIn, async (c) => {
    const { ids } = await parseBody(c, approveManySchema);
    return c.json(await record(c, (db, actor) => approveRows(db, actor, ids)));
  });
  routes.post("/approvals/cards/:id/confirm", signedIn, async (c) => {
    const id = idParam(c, "Event hours");
    const { lines } = await parseBody(c, eventHoursInputSchema);
    return c.json(await record(c, (db, actor) => enterHours(db, actor, id, lines)));
  });
  routes.post("/approvals/cards/:id/not-worked", signedIn, async (c) => {
    const id = idParam(c, "Event hours");
    return c.json(await record(c, (db, actor) => enterNotWorked(db, actor, id)));
  });
  routes.patch("/approvals/:id", signedIn, async (c) => {
    const id = idParam(c, "Hours");
    const input = await parseBody(c, lineEditSchema);
    return c.json(await record(c, (db, actor) => editRow(db, actor, id, input)));
  });
  routes.post("/approvals/:id/send-back", signedIn, async (c) => {
    const id = idParam(c, "Hours");
    const { note } = await parseBody(c, sendBackSchema);
    return c.json(await record(c, (db, actor) => sendRowBack(db, actor, id, note)));
  });

  routes.patch("/:id", signedIn, async (c) => {
    const id = idParam(c, "Hours");
    const input = await parseBody(c, hoursInputSchema);
    return c.json(await record(c, (db, actor) => updateHours(db, actor, id, input)));
  });
  routes.delete("/:id", signedIn, async (c) => {
    const id = idParam(c, "Hours");
    return c.json(await record(c, (db, actor) => deleteHours(db, actor, id)));
  });
  return routes;
}
