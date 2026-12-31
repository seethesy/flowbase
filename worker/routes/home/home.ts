import { Hono } from "hono";
import { and, desc, eq, gte, isNull, ne, sql } from "drizzle-orm";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { notFound, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { eventShifts, eventStaffSlots, events, orderLists, kitchenMenus } from "../../db/schema";
import { visibleEvents } from "../../records/events/events";
import { dashboardPartLoaders, dashboardStaff, homeDashboard } from "../../records/home/home-dashboard";
import { isDashboardPart } from "../../../shared/home-dashboard";
import { getDashboardLayout, listDashboardCards, resetDashboardLayout, saveDashboardLayout } from "../../records/home/dashboard-layout";
import { dashboardLayoutSchema } from "../../../shared/dashboard-layout";
import { getPin, removePin, savePin } from "../../records/home/action-bar-pin";
import { pinTargetSchema } from "../../../shared/action-bar-pin";
import { unchanged } from "../../realtime";
import { tabKept } from "../../records/events/event-tabs";

export function homeRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  routes.get("/dashboard", requirePermission("tasks.read"), async (c) =>
    c.json(await record(c, (db, actor) => homeDashboard(db, actor))));
  // One built-in card's part (leads, tasks, events, staff, approvals), so each
  // card fills as soon as its own data is in.
  routes.get("/dashboard/:part", requirePermission("tasks.read"), async (c) => {
    const part = c.req.param("part");
    if (!isDashboardPart(part)) throw notFound("Dashboard part");
    const load: (db: Parameters<typeof homeDashboard>[0], actor: Parameters<typeof homeDashboard>[1]) => Promise<object> = dashboardPartLoaders[part];
    return c.json(await record(c, (db, actor) => load(db, actor)));
  });
  // The signed-in person's own Dashboard arrangement. Everyone signed in
  // has one; nobody reads or changes anyone else's.
  routes.get("/dashboard-layout", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => getDashboardLayout(db, actor))));
  routes.put("/dashboard-layout", requirePermission("auth.read"), async (c) => {
    const layout = await parseBody(c, dashboardLayoutSchema);
    return c.json(await record(c, (db, actor) => saveDashboardLayout(db, actor, layout)));
  });
  routes.delete("/dashboard-layout", requirePermission("auth.read"), async (c) => {
    if (!(await record(c, (db, actor) => resetDashboardLayout(db, actor)))) unchanged(c);
    return c.body(null, 204);
  });
  // Every card this person can put on their Dashboard, from the pages they may open.
  routes.get("/dashboard-cards", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => listDashboardCards(db, actor))));
  // The lead or event the signed-in person pinned to the action bar.
  // Everyone signed in has one; nobody reads or changes anyone else's.
  routes.get("/action-bar-pin", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => getPin(db, actor))));
  routes.put("/action-bar-pin", requirePermission("auth.read"), async (c) => {
    const target = await parseBody(c, pinTargetSchema);
    return c.json(await record(c, (db, actor) => savePin(db, actor, target)));
  });
  routes.delete("/action-bar-pin", requirePermission("auth.read"), async (c) => {
    if (!(await record(c, (db, actor) => removePin(db, actor)))) unchanged(c);
    return c.body(null, 204);
  });
  routes.get("/working-staff", requirePermission("tasks.read"), async (c) =>
    c.json((await record(c, (db, actor) => dashboardStaff(db, actor))).workingStaff));
  routes.get("/my-shifts", requirePermission("events.read"), async (c) => c.json(await record(c, async (db, actor) => {
    const [row] = await db.select({ count: sql<number>`count(distinct ${eventShifts.id})::int` })
      .from(eventStaffSlots).innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
      .innerJoin(events, eq(events.id, eventShifts.eventId))
      // Current assignments, as My shifts shows them.
      .where(and(eq(eventStaffSlots.assigneeId, actor.userId), isNull(eventStaffSlots.archivedAt),
        isNull(eventShifts.archivedAt), isNull(events.archivedAt), ne(events.status, "canceled"), gte(eventShifts.endsAt, new Date())));
    return { count: row?.count ?? 0 };
  })));
  routes.get("/kitchen", requirePermission("home.kitchen"), async (c) => c.json(await record(c, async (db, actor) => {
    const [menus, orders] = await Promise.all([
      db.select({ count: sql<number>`count(*)::int` }).from(kitchenMenus)
        .innerJoin(events, eq(events.id, kitchenMenus.eventId))
        .where(and(isNull(kitchenMenus.archivedAt), tabKept(kitchenMenus.eventId, "food"), isNull(events.archivedAt),
          visibleEvents(actor), gte(events.startsAt, new Date()))),
      db.select({ count: sql<number>`count(*)::int` }).from(orderLists)
        .where(and(isNull(orderLists.archivedAt), sql`${orderLists.status} not in ('received', 'cancelled')`)),
    ]);
    return { menus: menus[0]?.count ?? 0, openOrderLists: orders[0]?.count ?? 0 };
  })));
  routes.get("/kitchen-orders", requirePermission("home.kitchen"), async (c) => c.json(await record(c, (db) => {
    return db.select({ id: orderLists.id, fromDate: orderLists.fromDate, toDate: orderLists.toDate, status: orderLists.status })
      .from(orderLists).where(isNull(orderLists.archivedAt)).orderBy(desc(orderLists.createdAt)).limit(100);
  })));
  return routes;
}
