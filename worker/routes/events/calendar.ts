import { Hono } from "hono";
import { z } from "zod";
import { roleSchema } from "../../../shared/access";
import { calendarFilterSchema, calendarRangeSchema } from "../../../shared/calendar";
import { requirePermission } from "../../auth";
import { ApiError, idParam, notFound, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { getCalendar, getCalendarEvent } from "../../records/events/calendar";
import { getCalendarViews, saveRoleCalendarView } from "../../records/events/calendar-views";

// Basic calendar, mounted at /api/calendar. Default views
// under /views; one event for the side panel under /events/:id.
const viewBody = z.object({ filter: calendarFilterSchema.nullable() });

export function calendarRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/", requirePermission("events.read"), async (c) => {
    const range = calendarRangeSchema.safeParse(c.req.query());
    if (!range.success)
      throw new ApiError(
        400,
        "INVALID_REQUEST",
        range.error.issues[0]?.message ?? "Invalid calendar range.",
      );
    return c.json(
      await record(c, (db, actor) => getCalendar(db, actor, range.data)),
    );
  });
  routes.get("/events/:id", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    const event = await record(c, (db, actor) => getCalendarEvent(db, actor, id));
    if (!event) throw notFound("Event");
    return c.json(event);
  });
  routes.get("/views", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => getCalendarViews(db, actor))),
  );
  // A role's default, set by the Admin; a null filter clears it.
  routes.put("/views/roles/:role", requirePermission("settings.manage"), async (c) => {
    const role = roleSchema.safeParse(c.req.param("role"));
    if (!role.success) throw notFound("Role");
    const { filter } = await parseBody(c, viewBody);
    return c.json(await record(c, (db, actor) => saveRoleCalendarView(db, actor, role.data, filter)));
  });
  // Calendar apps still ask for the addresses Flowbase once gave out
  // (/feed/<token>.ics). They are gone, whatever the token: no sign-in, no
  // look-up.
  routes.get("/feed/*", (c) => c.text("This calendar address is gone. Connect Google Calendar in Flowbase's Settings instead.", 410));
  return routes;
}
