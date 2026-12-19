import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { calendarEventStatuses, type Calendar, type CalendarEvent, type CalendarRange } from "../../../shared/calendar";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import {
  beos,
  clients,
  eventSalespeople,
  eventShifts,
  eventStaffSlots,
  events,
  kitchenMenuLines,
  kitchenMenus,
  proposals,
  tasks,
  truckAssignments,
  trucks,
  users,
  vendorOrders,
  venues,
} from "../../db/schema";
import { can } from "../../policy";
import { visibleEvents } from "./events";
import { eventOfProposalSql, proposalsOfEvents } from "../sales/proposal-lead";
import { involving, visibleTasks } from "../tasks/tasks";

// Basic calendar: the events the viewer may open (salespeople their
// own, staff the events they work, FT+ roles all: visibleEvents) that overlap the
// range. Times are New York wall-clock times, so the page draws them the same in
// any browser time zone.
//
// Overview mode adds each event's guest count, salesperson and staff
// count. Layers add production tasks, staff shifts, kitchen
// menus, the viewer's tasks, truck busy windows and expected vendor
// deliveries; they come with every response so the page can toggle them
// without a request. Each event carries its type, venue and staff for the
// filters.

// Enough for any real month; a guard against an unbounded response.
const MAX_ROWS = 1000;

const wallClock = (instant: Date) => {
  const { date, time } = utcToBusinessTime(instant);
  return `${date}T${time}`;
};

// The calendar's events matching `where` among those the viewer may open, with
// what the side panel and the filters need.
async function calendarEvents(db: DbLike, actor: Actor, where: SQL | undefined): Promise<CalendarEvent[]> {
  const eventRows = await db
    .select({
      id: events.id,
      title: events.title,
      status: events.status,
      internal: events.internal,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      clientName: clients.name,
      venueName: venues.name,
      venueId: events.venueId,
      eventType: events.eventType,
      guestCount: events.guestCount,
      salespersonName: users.name,
      salespersonEmail: users.email,
      salespersonId: events.assignedSalespersonId,
      // Every salesperson, in order, by name (email for a user with none).
      salespeople: sql<{ id: string; name: string }[]>`(select coalesce(json_agg(json_build_object('id', u.id, 'name', coalesce(nullif(trim(u.name), ''), u.email)) order by s.position, s.created_at, s.id), '[]'::json) from ${eventSalespeople} s join ${users} u on u.id = s.user_id where s.event_id = ${events.id})`,
      leadId: events.leadId,
      // People assigned to the event's staffing slots, each once.
      staffIds: sql<string[]>`(select coalesce(json_agg(distinct ${eventStaffSlots.assigneeId}), '[]'::json) from ${eventStaffSlots} join ${eventShifts} on ${eventShifts.id} = ${eventStaffSlots.shiftId} where ${eventShifts.eventId} = ${events.id} and ${eventShifts.archivedAt} is null and ${eventStaffSlots.archivedAt} is null and ${eventStaffSlots.assigneeId} is not null)`,
    })
    .from(events)
    .leftJoin(clients, eq(clients.id, events.clientId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(users, eq(users.id, events.assignedSalespersonId))
    .where(and(isNull(events.archivedAt), visibleEvents(actor), where))
    .orderBy(asc(events.startsAt), asc(events.id))
    .limit(MAX_ROWS);
  const eventIds = eventRows.map((row) => row.id);
  // The newest proposal of each event's lead and the event's BEO, for the side
  // panel.
  // Proposals only for those who may read them (Admin and sales by default),
  // BEOs for those who may read BEOs.
  const proposalRows = eventIds.length && can(actor, "proposals.read")
    ? await db
        .select({ id: proposals.id, title: proposals.title, eventId: eventOfProposalSql })
        .from(proposals)
        .where(and(proposalsOfEvents(eventIds), isNull(proposals.archivedAt)))
        .orderBy(desc(proposals.createdAt), desc(proposals.id))
    : [];
  const proposalOf = new Map<string, { id: string; title: string }>();
  for (const row of proposalRows)
    if (row.eventId && !proposalOf.has(row.eventId)) proposalOf.set(row.eventId, { id: row.id, title: row.title });
  const beoRows = eventIds.length && can(actor, "beos.read")
    ? await db
        .select({ id: beos.id, eventId: beos.eventId })
        .from(beos)
        .where(and(inArray(beos.eventId, eventIds), isNull(beos.archivedAt)))
    : [];
  const beoOf = new Map(beoRows.map((row) => [row.eventId, row.id]));
  return eventRows.map((row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    internal: row.internal,
    start: wallClock(row.startsAt),
    end: row.endsAt ? wallClock(row.endsAt) : null,
    clientName: row.clientName ?? "",
    venueName: row.venueName,
    guestCount: row.guestCount,
    // A user without a name shows as their email, as on the roster.
    salespersonName: row.salespersonName || row.salespersonEmail || null,
    staffCount: row.staffIds.length,
    salespersonId: row.salespersonId,
    salespeople: row.salespeople,
    leadId: row.leadId,
    proposal: proposalOf.get(row.id) ?? null,
    beoId: beoOf.get(row.id) ?? null,
    eventType: row.eventType,
    venueId: row.venueId,
    staffIds: row.staffIds,
  }));
}

export async function getCalendar(
  db: DbLike,
  actor: Actor,
  range: CalendarRange,
): Promise<Calendar> {
  const start = businessTimeToUtc(range.from, "00:00");
  const end = businessTimeToUtc(addLocalDays(range.to, 1), "00:00");
  const calendarRows = await calendarEvents(
    db,
    actor,
    and(
      // Pending, in Preparation or Finished; never Canceled.
      inArray(events.status, [...calendarEventStatuses]),
      // Overlaps the range: starts before its end and ends (or, without an end
      // time, starts) on or after its start. Compared column by column, so each
      // Date is sent the way its column's type encodes it.
      lt(events.startsAt, end),
      or(
        gte(events.endsAt, start),
        and(isNull(events.endsAt), gte(events.startsAt, start)),
      ),
    ),
  );
  // The Staff filter's names: the people working the events in view.
  const staffIds = [...new Set(calendarRows.flatMap((event) => event.staffIds))];
  const staffRows = staffIds.length
    ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, staffIds))
    : [];
  return {
    events: calendarRows,
    staff: staffRows
      .map((row) => ({ id: row.id, name: row.name || row.email }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    layers: await getLayers(db, actor, start, end),
  };
}

// One event as the calendar's side panel shows it, for a row of the
// events table: any status, as long as the viewer may open it.
export async function getCalendarEvent(db: DbLike, actor: Actor, id: string): Promise<CalendarEvent | null> {
  const [event] = await calendarEvents(db, actor, eq(events.id, id));
  return event ?? null;
}

// Open tasks the viewer is assigned to, manages or created (involving), or that
// belong to an event they are the salesperson of.
const tasksForCalendar = (userId: string) =>
  or(
    involving(userId),
    // An event with the person among its salespeople.
    sql`exists (select 1 from ${events} where ${events.id} = ${tasks.eventId} and (${events.assignedSalespersonId} = ${userId} or exists (select 1 from ${eventSalespeople} where ${eventSalespeople.eventId} = ${events.id} and ${eventSalespeople.userId} = ${userId})) and ${events.archivedAt} is null)`,
  );

async function getLayers(
  db: DbLike,
  actor: Actor,
  start: Date,
  end: Date,
): Promise<Calendar["layers"]> {
  const taskColumns = {
    id: tasks.id,
    title: tasks.title,
    status: tasks.status,
    priority: tasks.priority,
    dueAt: tasks.dueAt,
    dueHasTime: tasks.dueHasTime,
    eventId: tasks.eventId,
  };
  const productionRows = await db
    .select(taskColumns)
    .from(tasks)
    .where(
      and(
        isNull(tasks.archivedAt),
        eq(tasks.type, "production"),
        ne(tasks.status, "done"),
        visibleTasks(actor),
        gte(tasks.dueAt, start),
        lt(tasks.dueAt, end),
      ),
    )
    .orderBy(asc(tasks.dueAt), asc(tasks.id))
    .limit(MAX_ROWS);
  const taskRows = await db
    .select(taskColumns)
    .from(tasks)
    .where(
      and(
        isNull(tasks.archivedAt),
        ne(tasks.status, "done"),
        tasksForCalendar(actor.userId),
        gte(tasks.dueAt, start),
        lt(tasks.dueAt, end),
      ),
    )
    .orderBy(asc(tasks.dueAt), asc(tasks.id))
    .limit(MAX_ROWS);
  const shiftRows = await db
    .select({
      id: eventShifts.id,
      eventId: eventShifts.eventId,
      eventTitle: events.title,
      kind: eventShifts.kind,
      startsAt: eventShifts.startsAt,
      endsAt: eventShifts.endsAt,
      slots: sql<number>`(select count(*) from ${eventStaffSlots} where ${eventStaffSlots.shiftId} = ${eventShifts.id} and ${eventStaffSlots.archivedAt} is null)`.mapWith(Number),
      staffed: sql<number>`(select count(*) from ${eventStaffSlots} where ${eventStaffSlots.shiftId} = ${eventShifts.id} and ${eventStaffSlots.archivedAt} is null and ${eventStaffSlots.assigneeId} is not null)`.mapWith(Number),
    })
    .from(eventShifts)
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(
      and(
        isNull(eventShifts.archivedAt),
        isNull(events.archivedAt),
        visibleEvents(actor),
        lt(eventShifts.startsAt, end),
        gte(eventShifts.endsAt, start),
      ),
    )
    .orderBy(asc(eventShifts.startsAt), asc(eventShifts.id))
    .limit(MAX_ROWS);
  // Kitchen menus, for whoever may open Kitchen › Overview (events
  // and recipes): at the time food leaves the kitchen, else the event's start.
  const ready = sql`coalesce(${kitchenMenus.leavesKitchenAt}, ${events.startsAt})`;
  const kitchenRows = can(actor, "events.read") && can(actor, "recipes.read")
    ? await db
        .select({
          id: kitchenMenus.id,
          eventId: kitchenMenus.eventId,
          eventTitle: events.title,
          ready: sql<Date>`${ready}`.mapWith((value: Date | string) => new Date(value)),
          items: sql<number>`(select count(*) from ${kitchenMenuLines} where ${kitchenMenuLines.menuId} = ${kitchenMenus.id} and ${kitchenMenuLines.archivedAt} is null)`.mapWith(Number),
        })
        .from(kitchenMenus)
        .innerJoin(events, eq(events.id, kitchenMenus.eventId))
        .where(
          and(
            isNull(kitchenMenus.archivedAt),
            isNull(events.archivedAt),
            visibleEvents(actor),
            inArray(events.status, [...calendarEventStatuses]),
            sql`${ready} >= ${start.toISOString()}::timestamptz`,
            sql`${ready} < ${end.toISOString()}::timestamptz`,
          ),
        )
        .orderBy(asc(ready), asc(kitchenMenus.id))
        .limit(MAX_ROWS)
    : [];
  // Truck busy windows (departure until back at the warehouse) that overlap
  // the range, on the events the viewer may open. A Canceled event's truck
  // isn't busy.
  const truckRows = await db
    .select({
      id: truckAssignments.id,
      truckName: trucks.name,
      eventId: truckAssignments.eventId,
      eventTitle: events.title,
      departsAt: truckAssignments.departsAt,
      returnsAt: truckAssignments.returnsAt,
    })
    .from(truckAssignments)
    .innerJoin(trucks, eq(trucks.id, truckAssignments.truckId))
    .innerJoin(events, eq(events.id, truckAssignments.eventId))
    .where(
      and(
        isNull(truckAssignments.archivedAt),
        isNull(events.archivedAt),
        visibleEvents(actor),
        inArray(events.status, [...calendarEventStatuses]),
        lt(truckAssignments.departsAt, end),
        gt(truckAssignments.returnsAt, start),
      ),
    )
    .orderBy(asc(truckAssignments.departsAt), asc(truckAssignments.id))
    .limit(MAX_ROWS);
  // Vendor orders still on their way (Ordered or Partially received), on
  // their expected New York delivery date, for whoever may see the order lists.
  const deliveryRows = can(actor, "order_lists.write")
    ? await db
        .select({
          id: vendorOrders.id,
          orderListId: vendorOrders.orderListId,
          vendorName: vendorOrders.vendorName,
          portalOrderNumber: vendorOrders.portalOrderNumber,
          status: vendorOrders.status,
          date: vendorOrders.expectedDelivery,
        })
        .from(vendorOrders)
        .where(
          and(
            isNull(vendorOrders.archivedAt),
            inArray(vendorOrders.status, ["ordered", "partially_received"]),
            gte(vendorOrders.expectedDelivery, utcToBusinessTime(start).date),
            lt(vendorOrders.expectedDelivery, utcToBusinessTime(end).date),
          ),
        )
        .orderBy(asc(vendorOrders.expectedDelivery), asc(vendorOrders.vendorName), asc(vendorOrders.id))
        .limit(MAX_ROWS)
    : [];
  const toTask = (row: (typeof productionRows)[number]) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    priority: row.priority,
    // Rows without a due time are filtered out above.
    due: wallClock(row.dueAt as Date),
    dueHasTime: row.dueHasTime,
    eventId: row.eventId,
  });
  return {
    production: productionRows.map(toTask),
    shifts: shiftRows.map((row) => ({
      id: row.id,
      eventId: row.eventId,
      eventTitle: row.eventTitle,
      kind: row.kind,
      start: wallClock(row.startsAt),
      end: wallClock(row.endsAt),
      slots: row.slots,
      staffed: row.staffed,
    })),
    kitchen: kitchenRows.map((row) => ({
      id: row.id,
      eventId: row.eventId,
      eventTitle: row.eventTitle,
      ready: wallClock(row.ready),
      items: row.items,
    })),
    tasks: taskRows.map(toTask),
    trucks: truckRows.map((row) => ({
      id: row.id,
      truckName: row.truckName,
      eventId: row.eventId,
      eventTitle: row.eventTitle,
      start: wallClock(row.departsAt),
      end: wallClock(row.returnsAt),
    })),
    deliveries: deliveryRows.map((row) => ({
      ...row,
      status: row.status as "ordered" | "partially_received",
    })),
  };
}
