import { Hono } from "hono";
import { id, localDate } from "../../../shared/schema-primitives";
import {
  sheetBookingsInputSchema,
  sheetEventCreateSchema,
  sheetEventUpdateSchema,
  sheetRoleCreateSchema,
  sheetRoleUpdateSchema,
} from "../../../shared/schedule";
import { unavailableInputSchema, unavailableUpdateSchema, usualWeekInputSchema } from "../../../shared/availability";
import { requirePermission } from "../../auth";
import { ApiError, idParam, notFound, parseBody, queryParam, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import {
  addSheetEvent,
  addSheetRole,
  draftBookings,
  listMyShifts,
  removeRole,
  scheduleWeek,
  staffingSheet,
  updateRole,
  updateSheetEvent,
} from "../../records/staff/schedule";
import { addUnavailable, getAvailability, removeUnavailable, setUsualWeek, updateUnavailable } from "../../records/staff/availability";

// Staffing › Schedule, mounted at /api/schedule. My shifts and one's own
// availability for everyone who can see the directory; the sheet, the Grid and
// anyone's availability for Admin and Sales Manager (the record functions
// refuse everyone else).
export function scheduleRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  // My shifts. ?past=1 for past shifts.
  routes.get("/my-shifts", requirePermission("staff.read"), async (c) =>
    c.json(await record(c, (db, actor) => listMyShifts(db, actor, { past: c.req.query("past") === "1" }))));

  // The staffing sheet. ?past=1 adds the last 90 days.
  routes.get("/sheet", requirePermission("staff.read"), async (c) =>
    c.json(await record(c, (db, actor) => staffingSheet(db, actor, { past: c.req.query("past") === "1" }))));
  routes.post("/sheet/events", requirePermission("events.write"), async (c) => {
    const input = await parseBody(c, sheetEventCreateSchema);
    return c.json(await record(c, (db, actor) => addSheetEvent(db, actor, input)), 201);
  });
  routes.patch("/sheet/events/:id", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, sheetEventUpdateSchema);
    return c.json(await record(c, (db, actor) => updateSheetEvent(db, actor, id, input)));
  });
  // Who on the rows being edited is already booked at that time; saves nothing.
  routes.post("/sheet/bookings", requirePermission("staff.read"), async (c) => {
    const input = await parseBody(c, sheetBookingsInputSchema);
    return c.json(await record(c, (db, actor) => draftBookings(db, actor, input)));
  });
  routes.post("/sheet/events/:id/roles", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, sheetRoleCreateSchema);
    return c.json(await record(c, (db, actor) => addSheetRole(db, actor, id, input.position)), 201);
  });
  routes.patch("/sheet/roles/:id", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Role");
    const input = await parseBody(c, sheetRoleUpdateSchema);
    return c.json(await record(c, (db, actor) => updateRole(db, actor, id, input)));
  });
  routes.post("/sheet/roles/:id/archive", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Role");
    return c.json(await record(c, (db, actor) => removeRole(db, actor, id)));
  });

  // The week Grid. ?from=<any day of the week>.
  routes.get("/week", requirePermission("staff.read"), async (c) => {
    const from = queryParam(c, "from");
    if (from !== undefined && !localDate.safeParse(from).success) throw new ApiError(400, "INVALID_REQUEST", "Choose a valid week.");
    return c.json(await record(c, (db, actor) => scheduleWeek(db, actor, from)));
  });

  // Availability: ?user=<id> for someone else's (Admin, Sales Manager).
  routes.get("/availability", requirePermission("staff.read"), async (c) => {
    const user = queryParam(c, "user");
    if (user !== undefined && !id.safeParse(user).success) throw notFound("Staff member");
    return c.json(await record(c, (db, actor) => getAvailability(db, actor, user)));
  });
  routes.put("/availability/:id/week", requirePermission("staff.read"), async (c) => {
    const userId = idParam(c, "Staff member");
    const input = await parseBody(c, usualWeekInputSchema);
    return c.json(await record(c, (db, actor) => setUsualWeek(db, actor, userId, input.days)));
  });
  routes.post("/unavailable", requirePermission("staff.read"), async (c) => {
    const input = await parseBody(c, unavailableInputSchema);
    return c.json(await record(c, (db, actor) => addUnavailable(db, actor, input)), 201);
  });
  routes.patch("/unavailable/:id", requirePermission("staff.read"), async (c) => {
    const entryId = idParam(c, "Unavailable entry");
    const input = await parseBody(c, unavailableUpdateSchema);
    return c.json(await record(c, (db, actor) => updateUnavailable(db, actor, entryId, input)));
  });
  routes.post("/unavailable/:id/archive", requirePermission("staff.read"), async (c) => {
    const entryId = idParam(c, "Unavailable entry");
    await record(c, (db, actor) => removeUnavailable(db, actor, entryId));
    return c.body(null, 204);
  });
  return routes;
}
