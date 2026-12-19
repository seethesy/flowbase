import { Hono } from "hono";
import { z } from "zod";
import { roleSchema } from "../../../shared/access";
import { calendarFilterSchema, calendarRangeSchema } from "../../../shared/calendar";
import { requirePermission } from "../../auth";
import { ApiError, idParam, notFound, parseBody, recordRunner, runDb, type AppEnv, type RunWithDb } from "../../hono";
import { getCalendar, getCalendarEvent } from "../../records/events/calendar";
import { calendarFeedFor, createCalendarFeed, feedTokenOf, getCalendarFeed, revokeCalendarFeed } from "../../records/events/calendar-feed";
import { getCalendarViews, saveRoleCalendarView } from "../../records/events/calendar-views";

// Basic calendar, mounted at /api/calendar. Default views
// under /views; one event for the side panel under /events/:id; the
// signed-in person's private feed address under /feed, and the feed itself
// at /feed/<token>.ics.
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
  // The person's own feed address: read, make a new one (the old one stops
  // working), turn it off.
  routes.get("/feed", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => getCalendarFeed(db, actor))),
  );
  routes.post("/feed", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => createCalendarFeed(db, actor)), 201),
  );
  routes.delete("/feed", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => revokeCalendarFeed(db, actor))),
  );
  // The feed: calendar apps fetch it without signing in, so it skips the
  // bearer check (app.ts) and trusts only the secret token in its address.
  // An unknown, replaced or turned-off token is 404.
  routes.get("/feed/:file", async (c) => {
    const token = feedTokenOf(c.req.param("file"));
    const appUrl = c.env?.APP_URL || new URL(c.req.url).origin;
    const ics = token ? await runDb(options.withDb, c, (db) => calendarFeedFor(db, token, appUrl)) : null;
    if (ics === null) throw notFound("Calendar feed");
    return c.body(ics, 200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="flowbase.ics"',
    });
  });
  return routes;
}
