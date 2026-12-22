import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import { emptyCalendarFilter, type Calendar, type CalendarEvent, type CalendarViews } from "../../../shared/calendar";
import type { Client, EventInput, FlowEvent } from "../../../shared/core-records";
import type { EventHub } from "../../../shared/event-hub";
import type { EventRoster, ShiftInput } from "../../../shared/event-staff";
import type { Task, TaskInput, TaskSummary } from "../../../shared/tasks";
import { leadOfEvent } from "../lead-of-event";

// Basic calendar, its overview mode, layers,
// filters and default views and side panel, and
// the event hub's tasks and history sections against Postgres.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c6300000-0000-4000-8000-000000000001",
  sam: "c6300000-0000-4000-8000-000000000002",
  sue: "c6300000-0000-4000-8000-000000000003",
  helper: "c6300000-0000-4000-8000-000000000004",
  casey: "c6300000-0000-4000-8000-000000000005",
  kit: "c6300000-0000-4000-8000-000000000006",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["sam", "salesperson", "full_time"],
  ["sue", "salesperson", "full_time"],
  // Part-time staff: sees the events they work and their own tasks.
  ["helper", "staff", "part_time"],
  ["casey", "staff", "full_time"],
  ["kit", "kitchen_staff", "full_time"],
];
const signedInAs = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const actor: Actor = { userId: people[who], role: employmentType === "part_time" ? "part_time_staff" : role, employmentType };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = async (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
      env,
    );
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send, get: <T>(path: string) => send<T>("GET", path) };
};
// A truck of this file's own, so the default fleet stays as it is.
const calendarTruck = "c6300000-0000-4000-8000-0000000000c1";
const admin = signedInAs("admin");
const sam = signedInAs("sam");
const sue = signedInAs("sue");
const helper = signedInAs("helper");
const casey = signedInAs("casey");
const kit = signedInAs("kit");

const tables = sql`truncate table vendor_orders, order_lists, truck_assignments, marketing_orders, calendar_views, kitchen_menu_lines, kitchen_menus, reservation_conflicts, reservations, event_staff_slots, event_shifts, task_comments, task_checklist_items, task_assignees, task_managers, tasks, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, ingest_receipts, jobs cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  // Added once and kept; other files' users stay as they are.
  await db
    .insert(schema.users)
    .values(
      directory.map(([name, role, employmentType], i) => ({
        id: people[name],
        email: `${name}@calendar.example`,
        name: name[0].toUpperCase() + name.slice(1),
        role: employmentType === "part_time" ? "part_time_staff" : role,
        mobile: `20255595${i}`,
        status: "active" as const,
      })),
    )
    .onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.trucks).where(eq(schema.trucks.id, calendarTruck));
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

// The gala is Sam's (the helper is an Assistant Lead), the brunch Sue's; the
// late party runs past midnight; one October event and one archived event.
async function seed() {
  const juniper = await admin.send<Client>(
    "POST",
    "/api/clients",
    { name: "Juniper & Co.", kind: "organization", assignedSalespersonId: people.sam, contacts: [] },
    201,
  );
  const event = (title: string, overrides: Partial<EventInput>) =>
    admin.send<FlowEvent>(
      "POST",
      "/api/events",
      {
        title,
        clientId: juniper.id,
        assignedSalespersonId: people.sam,
        ...overrides,
      },
      201,
    );
  // Created on 9/17 at 5–10 PM.
  const gala = await event("Fall gala", { date: "2026-09-17", startTime: "17:00", endTime: "22:00" });
  const brunch = await event("Board brunch", {
    date: "2026-09-20",
    startTime: "10:00",
    assignedSalespersonId: people.sue,
  });
  const late = await event("Late party", { date: "2026-09-25", startTime: "22:00", endTime: "02:00" });
  const october = await event("Harvest dinner", { date: "2026-10-20", startTime: "18:00" });
  const gone = await event("Cancelled tasting", { date: "2026-09-10", startTime: "12:00" });
  await admin.send("POST", `/api/events/${gone.id}/archive`, {});
  // Stored directly: naming leads through the API is tested elsewhere.
  await db
    .update(schema.events)
    .set({ assistantLeadIds: [people.helper] })
    .where(eq(schema.events.id, gala.id));
  // The calendar shows Negotiation and later. Statuses are stored
  // directly: walking each event through the lifecycle is tested elsewhere.
  await db
    .update(schema.events)
    .set({ status: "pending" })
    .where(inArray(schema.events.id, [gala.id, brunch.id, late.id, october.id]));
  return { juniper, gala, brunch, late, october };
}
const newTask = (input: TaskInput) => admin.send<Task>("POST", "/api/tasks", input, 201);
const september = "/api/calendar?from=2026-09-01&to=2026-09-30";

describe("calendar", () => {
  it("shows an event made for 9/17 at 5–10 PM at those New York times", async () => {
    const { gala, brunch, late } = await seed();
    const calendar = await admin.get<Calendar>(september);
    expect(calendar.events).toEqual([
      {
        id: gala.id,
        title: "Fall gala",
        status: "pending",
        start: "2026-09-17T17:00",
        end: "2026-09-17T22:00",
        clientName: "Juniper & Co.",
        venueName: null,
        guestCount: null,
        salespersonName: "Sam",
        staffCount: 0,
        salespersonId: people.sam,
        // Every salesperson, the lead one first.
        salespeople: [{ id: people.sam, name: "Sam" }],
        leadId: null,
        proposal: null,
        beoId: null,
        eventType: "",
        // The calendar tags internal events.
        internal: false,
      },
      expect.objectContaining({ id: brunch.id, start: "2026-09-20T10:00", end: null }),
      // Past midnight: it ends on the next day.
      expect.objectContaining({ id: late.id, start: "2026-09-25T22:00", end: "2026-09-26T02:00" }),
    ]);
  });

  it("shows events at Pending, Preparation and Finished, never Canceled", async () => {
    const { gala, brunch, late } = await seed();
    const shown = async () => (await admin.get<Calendar>(september)).events.map((event) => event.id);
    expect(await shown()).toEqual([gala.id, brunch.id, late.id]);
    await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, brunch.id));
    expect(await shown()).toEqual([gala.id, late.id]);
    for (const status of ["pending", "preparation", "finished"] as const) {
      await db.update(schema.events).set({ status }).where(eq(schema.events.id, brunch.id));
      expect(await shown(), status).toEqual([gala.id, brunch.id, late.id]);
    }
  });

  it("gives the side panel the event's BEO and newest proposal, proposals only to sales roles", async () => {
    const { gala } = await seed();
    const [beo] = await db.insert(schema.beos).values({ eventId: gala.id, snapshot: {} }).returning();
    const insertProposal = async (title: string, createdAt: Date) =>
      db.insert(schema.proposals).values({ leadId: await leadOfEvent(db, gala.id), title, createdAt }).returning();
    await insertProposal("First draft", new Date("2026-08-01T12:00:00Z"));
    const [newest] = await insertProposal("Second draft", new Date("2026-08-02T12:00:00Z"));
    const fromAdmin = (await admin.get<Calendar>(september)).events.find((event) => event.id === gala.id)!;
    expect(fromAdmin).toMatchObject({ beoId: beo.id, proposal: { id: newest.id, title: "Second draft" } });
    const fromHelper = (await helper.get<Calendar>(september)).events.find((event) => event.id === gala.id)!;
    expect(fromHelper).toMatchObject({ beoId: beo.id, proposal: null });
  });

  it("includes an event that started before the range and runs into it", async () => {
    const { late } = await seed();
    const day = await admin.get<Calendar>("/api/calendar?from=2026-09-26&to=2026-09-26");
    expect(day.events.map((event) => event.id)).toEqual([late.id]);
    const before = await admin.get<Calendar>("/api/calendar?from=2026-09-24&to=2026-09-24");
    expect(before.events).toEqual([]);
  });

  it("shows a salesperson only their own events", async () => {
    const { gala, brunch, late } = await seed();
    expect((await sam.get<Calendar>(september)).events.map((e) => e.id)).toEqual([
      gala.id,
      late.id,
    ]);
    expect((await sue.get<Calendar>(september)).events.map((e) => e.id)).toEqual([brunch.id]);
  });

  it("shows staff the events they work and their own open tasks", async () => {
    const { gala } = await seed();
    const prep = await newTask({
      title: "Polish the chafing dishes",
      dueAt: "2026-09-16T14:00:00.000Z",
      assigneeIds: [people.helper],
      eventId: gala.id,
    });
    const other = await newTask({
      title: "Count linens",
      dueAt: "2026-09-16T15:00:00.000Z",
      assigneeIds: [people.casey],
    });
    const done = await newTask({
      title: "Book the truck",
      dueAt: "2026-09-15T15:00:00.000Z",
      assigneeIds: [people.helper],
    });
    await admin.send("PATCH", `/api/tasks/${done.id}`, { status: "done" });
    await newTask({ title: "No due time", assigneeIds: [people.helper] });
    await newTask({
      title: "Next month",
      dueAt: "2026-10-16T15:00:00.000Z",
      assigneeIds: [people.helper],
    });

    const mine = await helper.get<Calendar>(september);
    expect(mine.events.map((event) => event.id)).toEqual([gala.id]);
    expect(mine.layers.tasks).toEqual([
      {
        id: prep.id,
        title: "Polish the chafing dishes",
        status: "todo",
        priority: "normal",
        // 14:00 UTC is 10 AM in New York in September.
        due: "2026-09-16T10:00",
        dueHasTime: true,
        eventId: gala.id,
      },
    ]);
    // Full-time staff working no event see no events, and only their own tasks.
    const theirs = await casey.get<Calendar>(september);
    expect(theirs.events).toEqual([]);
    expect(theirs.layers.tasks.map((task) => task.id)).toEqual([other.id]);
    // The creator's calendar shows the tasks they made.
    expect((await admin.get<Calendar>(september)).layers.tasks.map((task) => task.id)).toEqual([
      prep.id,
      other.id,
    ]);
  });

  it("refuses a missing, reversed or too long range", async () => {
    for (const query of [
      "",
      "?from=2026-09-01",
      "?from=2026-09-30&to=2026-09-01",
      "?from=2026-09-01&to=2026-11-30",
      "?from=2026-02-30&to=2026-03-01",
    ]) {
      expect((await admin.call("GET", `/api/calendar${query}`)).status, query).toBe(400);
    }
    // Six weeks, as a month view asks for, is fine.
    expect((await admin.call("GET", "/api/calendar?from=2026-08-30&to=2026-10-10")).status).toBe(200);
  });
});

// Staffing: a shift through the API, its slots stored directly (adding
// them through the API checks the position list, which isn't this file's subject).
const addShift = async (eventId: string, input: ShiftInput) => {
  const roster = await admin.send<EventRoster>(
    "POST",
    `/api/events/${eventId}/shifts`,
    input,
    201,
  );
  return roster.shifts.find(
    (shift) => shift.kind === input.kind && shift.date === input.date,
  )!.id;
};
const addSlots = (shiftId: string, assignees: (string | null)[], archived = false) =>
  db.insert(schema.eventStaffSlots).values(
    assignees.map((assigneeId, sortOrder) => ({
      shiftId,
      position: "Server",
      department: "service" as const,
      assigneeId,
      sortOrder,
      archivedAt: archived ? new Date() : null,
    })),
  );

describe("calendar overview mode", () => {
  it("gives every event its venue, guest count, salesperson and staff count", async () => {
    const { gala, brunch } = await seed();
    await db
      .update(schema.events)
      .set({ guestCount: 120 })
      .where(eq(schema.events.id, gala.id));
    const setup = await addShift(gala.id, {
      kind: "setup",
      date: "2026-09-16",
      startTime: "14:00",
      endTime: "18:00",
    });
    const day = await addShift(gala.id, {
      kind: "event_day",
      date: "2026-09-17",
      startTime: "15:00",
      endTime: "23:00",
    });
    // The helper works both shifts but counts once; open and removed slots don't count.
    await addSlots(setup, [people.helper, people.casey, null]);
    await addSlots(day, [people.helper]);
    await addSlots(day, [people.sue], true);

    const events = (await admin.get<Calendar>(september)).events;
    const galaEvent = events.find((event) => event.id === gala.id)!;
    expect(galaEvent).toMatchObject({
      guestCount: 120,
      salespersonName: "Sam",
      staffCount: 2,
      venueName: null,
    });
    expect(events.find((event) => event.id === brunch.id)).toMatchObject({
      guestCount: null,
      salespersonName: "Sue",
      staffCount: 0,
    });
  });

  it("shows part-time staff the same overview, with no contact or pricing fields", async () => {
    const { gala } = await seed();
    const mine = await helper.get<Calendar>(september);
    const theirs = (await admin.get<Calendar>(september)).events.find((e) => e.id === gala.id);
    expect(mine.events).toEqual([theirs]);
    expect(Object.keys(mine.events[0]).sort()).toEqual(
      [
        "clientName",
        "end",
        "guestCount",
        "id",
        "salespersonName",
        "staffCount",
        "start",
        "status",
        "title",
        "venueName",
        "salespersonId",
        "leadId",
        "proposal",
        "beoId",
        "eventType",
        "internal",
        "salespeople",
      ].sort(),
    );
  });
});

describe("calendar layers", () => {

  it("lists open production tasks the viewer may see", async () => {
    const { gala } = await seed();
    const crudites = await newTask({
      title: "Prep crudités",
      type: "production",
      dueAt: "2026-09-17T13:00:00.000Z",
      assigneeIds: [people.casey],
      eventId: gala.id,
    });
    const mine = await newTask({
      title: "Fold napkins",
      type: "production",
      dueAt: "2026-09-16T13:00:00.000Z",
      assigneeIds: [people.helper],
    });
    await newTask({
      title: "Count linens",
      type: "core_team",
      dueAt: "2026-09-16T15:00:00.000Z",
      assigneeIds: [people.casey],
    });
    const done = await newTask({
      title: "Bake rolls",
      type: "production",
      dueAt: "2026-09-15T13:00:00.000Z",
      assigneeIds: [people.casey],
    });
    await admin.send("PATCH", `/api/tasks/${done.id}`, { status: "done" });

    const all = await admin.get<Calendar>(september);
    expect(all.layers.production).toEqual([
      expect.objectContaining({ id: mine.id, due: "2026-09-16T09:00" }),
      expect.objectContaining({ id: crudites.id, eventId: gala.id }),
    ]);
    // FT+ see every task; part-time staff only theirs.
    expect((await casey.get<Calendar>(september)).layers.production.map((t) => t.id)).toEqual([
      mine.id,
      crudites.id,
    ]);
    expect((await helper.get<Calendar>(september)).layers.production.map((t) => t.id)).toEqual([
      mine.id,
    ]);
  });

  it("puts each kitchen menu on its event's day at the food-ready time", async () => {
    const { gala, brunch, october } = await seed();
    const [galaMenu] = await db
      .insert(schema.kitchenMenus)
      .values({ eventId: gala.id, leavesKitchenAt: new Date("2026-09-17T20:30:00.000Z") })
      .returning();
    // No food-ready time yet: the event's start.
    const [brunchMenu] = await db.insert(schema.kitchenMenus).values({ eventId: brunch.id }).returning();
    // Outside the range.
    await db.insert(schema.kitchenMenus).values({ eventId: october.id });
    const kitchen = (await admin.get<Calendar>(september)).layers.kitchen;
    expect(kitchen).toEqual([
      { id: galaMenu.id, eventId: gala.id, eventTitle: "Fall gala", ready: "2026-09-17T16:30", items: 0 },
      { id: brunchMenu.id, eventId: brunch.id, eventTitle: "Board brunch", ready: "2026-09-20T10:00", items: 0 },
    ]);
    // The kitchen sees the menus of the events it works (as on Kitchen ›
    // Overview); a salesperson those of their events.
    expect((await kit.get<Calendar>(september)).layers.kitchen).toEqual([]);
    const day = await addShift(gala.id, { kind: "event_day", date: "2026-09-17", startTime: "15:00", endTime: "23:00" });
    await addSlots(day, [people.kit]);
    expect((await kit.get<Calendar>(september)).layers.kitchen.map((menu) => menu.id)).toEqual([galaMenu.id]);
    expect((await sue.get<Calendar>(september)).layers.kitchen.map((menu) => menu.id)).toEqual([brunchMenu.id]);
  });

  it("shows a salesperson the tasks on their events, assigned to anyone", async () => {
    const { gala, brunch } = await seed();
    const onSams = await newTask({
      title: "Confirm the florist",
      dueAt: "2026-09-16T14:00:00.000Z",
      assigneeIds: [people.casey],
      eventId: gala.id,
    });
    const onSues = await newTask({
      title: "Confirm the caterer",
      dueAt: "2026-09-19T14:00:00.000Z",
      assigneeIds: [people.casey],
      eventId: brunch.id,
    });
    expect((await sam.get<Calendar>(september)).layers.tasks.map((task) => task.id)).toEqual([onSams.id]);
    expect((await sue.get<Calendar>(september)).layers.tasks.map((task) => task.id)).toEqual([onSues.id]);
    // No relation to either: assigned to neither, manages neither, not the salesperson.
    expect((await helper.get<Calendar>(september)).layers.tasks).toEqual([]);
    expect((await casey.get<Calendar>(september)).layers.tasks.map((task) => task.id)).toEqual([onSams.id, onSues.id]);
  });

  it("puts each truck's busy window at its New York times, on the events the viewer may open", async () => {
    const { gala, brunch, late, october } = await seed();
    await db.insert(schema.trucks).values({ id: calendarTruck, name: "Calendar truck" }).onConflictDoNothing({ target: schema.trucks.id });
    const assign = async (eventId: string, departsAt: string, returnsAt: string, archived = false) => {
      const [row] = await db
        .insert(schema.truckAssignments)
        .values({ truckId: calendarTruck, eventId, departsAt: new Date(departsAt), returnsAt: new Date(returnsAt), archivedAt: archived ? new Date() : null })
        .returning();
      return row.id;
    };
    // Leaves at 1 PM and is back at 11:30 PM New York time (EDT).
    const galaRun = await assign(gala.id, "2026-09-17T17:00:00.000Z", "2026-09-18T03:30:00.000Z");
    const brunchRun = await assign(brunch.id, "2026-09-20T12:00:00.000Z", "2026-09-20T18:00:00.000Z");
    // Taken off its event, and outside the range.
    await assign(gala.id, "2026-09-17T12:00:00.000Z", "2026-09-17T14:00:00.000Z", true);
    await assign(october.id, "2026-10-20T20:00:00.000Z", "2026-10-21T02:00:00.000Z");
    expect((await admin.get<Calendar>(september)).layers.trucks).toEqual([
      { id: galaRun, truckName: "Calendar truck", eventId: gala.id, eventTitle: "Fall gala", start: "2026-09-17T13:00", end: "2026-09-17T23:30" },
      { id: brunchRun, truckName: "Calendar truck", eventId: brunch.id, eventTitle: "Board brunch", start: "2026-09-20T08:00", end: "2026-09-20T14:00" },
    ]);
    // A salesperson sees the trucks of their own events; part-time staff
    // those of the events they work on.
    expect((await sam.get<Calendar>(september)).layers.trucks.map((truck) => truck.id)).toEqual([galaRun]);
    expect((await sue.get<Calendar>(september)).layers.trucks.map((truck) => truck.id)).toEqual([brunchRun]);
    expect((await helper.get<Calendar>(september)).layers.trucks.map((truck) => truck.id)).toEqual([galaRun]);
    // Back at 11:30 PM New York time is still the event's day: nothing the day after.
    expect((await admin.get<Calendar>("/api/calendar?from=2026-09-18&to=2026-09-18")).layers.trucks).toEqual([]);
    // The late party's truck leaves at 8 PM and is back at 3 AM: it shows on
    // the next New York day too, though it left before that day began.
    const lateRun = await assign(late.id, "2026-09-26T00:00:00.000Z", "2026-09-26T07:00:00.000Z");
    const nextDay = await admin.get<Calendar>("/api/calendar?from=2026-09-26&to=2026-09-26");
    expect(nextDay.layers.trucks).toEqual([
      { id: lateRun, truckName: "Calendar truck", eventId: late.id, eventTitle: "Late party", start: "2026-09-25T20:00", end: "2026-09-26T03:00" },
    ]);
    // A Canceled event's truck isn't busy.
    await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, brunch.id));
    expect((await admin.get<Calendar>(september)).layers.trucks.map((truck) => truck.id)).toEqual([galaRun, lateRun]);
  });

  it("puts orders on their way on their expected New York date, for those who may see the order lists", async () => {
    await seed();
    const [list] = await db.insert(schema.orderLists).values({ fromDate: "2026-09-01", toDate: "2026-09-30", status: "ordered" }).returning();
    const order = async (vendorName: string, status: "ordered" | "partially_received" | "received" | "cancelled", expectedDelivery: string, archived = false) => {
      const [row] = await db
        .insert(schema.vendorOrders)
        .values({ orderListId: list.id, vendorName, status, portalOrderNumber: `PO-${vendorName}`, orderedOn: "2026-08-25", expectedDelivery, archivedAt: archived ? new Date() : null })
        .returning();
      return row.id;
    };
    const produce = await order("Produce", "ordered", "2026-09-15");
    const linens = await order("Linens", "partially_received", "2026-09-30");
    // Already in, cancelled, deleted, or outside the range.
    await order("Ice", "received", "2026-09-16");
    await order("Glassware", "cancelled", "2026-09-16");
    await order("Paper", "ordered", "2026-09-10", true);
    await order("Flowers", "ordered", "2026-10-01");
    await order("Napkins", "ordered", "2026-08-31");
    expect((await admin.get<Calendar>(september)).layers.deliveries).toEqual([
      { id: produce, orderListId: list.id, vendorName: "Produce", portalOrderNumber: "PO-Produce", status: "ordered", date: "2026-09-15" },
      { id: linens, orderListId: list.id, vendorName: "Linens", portalOrderNumber: "PO-Linens", status: "partially_received", date: "2026-09-30" },
    ]);
    // Only those who may see the order lists.
    expect((await kit.get<Calendar>(september)).layers.deliveries).toEqual([]);
    expect((await sam.get<Calendar>(september)).layers.deliveries).toEqual([]);
    expect((await casey.get<Calendar>(september)).layers.deliveries).toEqual([]);
  });

  it("puts a day-before setup shift on its own date for everyone who may open the event", async () => {
    const { gala } = await seed();
    const setup = await addShift(gala.id, {
      kind: "setup",
      date: "2026-09-16",
      startTime: "14:00",
      endTime: "18:00",
    });
    await addSlots(setup, [people.helper, null]);
    const shift = {
      id: setup,
      eventId: gala.id,
      eventTitle: "Fall gala",
      kind: "setup",
      start: "2026-09-16T14:00",
      end: "2026-09-16T18:00",
      slots: 2,
      staffed: 1,
    };
    expect((await admin.get<Calendar>(september)).layers.shifts).toEqual([shift]);
    expect((await helper.get<Calendar>(september)).layers.shifts).toEqual([shift]);
    expect((await sue.get<Calendar>(september)).layers.shifts).toEqual([]);
    // Only the day before is in this range: the shift, but not the event.
    const dayBefore = await admin.get<Calendar>("/api/calendar?from=2026-09-16&to=2026-09-16");
    expect(dayBefore.events).toEqual([]);
    expect(dayBefore.layers.shifts.map((s) => s.id)).toEqual([setup]);
  });
});

describe("event hub tasks and history", () => {
  it("lists the tasks and history sections for everyone who can open the event", async () => {
    const { gala } = await seed();
    const hub = await admin.get<EventHub>(`/api/events/${gala.id}/hub`);
    expect(hub.sections).toEqual(
      expect.arrayContaining(["details", "tasks", "files", "history"]),
    );
    expect(hub.sections.indexOf("tasks")).toBeLessThan(hub.sections.indexOf("history"));
    expect((await helper.get<EventHub>(`/api/events/${gala.id}/hub`)).sections).toEqual([
      "details",
      "inventory",
      "tasks",
      "production",
      "staff",
      "timeline",
      "pull_list",
      "trucks",
      "kitchen_menu",
      "closeout",
      "beo",
      "files",
      "history",
    ]);
  });

  it("shows part-time staff only their own tasks on the event", async () => {
    const { gala } = await seed();
    const prep = await newTask({
      title: "Polish the chafing dishes",
      assigneeIds: [people.helper],
      eventId: gala.id,
    });
    const other = await newTask({
      title: "Plan the seating",
      assigneeIds: [people.casey],
      eventId: gala.id,
    });
    // As the hub's tasks section asks: part-time users ask for their
    // own tasks; the team list gives them the same (no unassigned ones here).
    const tasksOf = async (who: ReturnType<typeof signedInAs>, mine = false) =>
      (
        await who.get<TaskSummary[]>(
          `/api/tasks?eventId=${gala.id}&includeDone=true${mine ? "&mine=true" : ""}`,
        )
      ).map((task) => task.id);
    expect(await tasksOf(helper, true)).toEqual([prep.id]);
    expect(await tasksOf(helper)).toEqual([prep.id]);
    expect((await tasksOf(admin)).sort()).toEqual([prep.id, other.id].sort());
  });

  it("shows the event's history to people who can open it, and no one else", async () => {
    const { gala, brunch } = await seed();
    await admin.send("PUT", `/api/events/${gala.id}`, {
      title: "Fall gala 2026",
      date: "2026-09-17",
      startTime: "17:00",
      endTime: "22:00",
      clientId: gala.client!.id,
      assignedSalespersonId: people.sam,
      updatedAt: (await admin.get<FlowEvent>(`/api/events/${gala.id}`)).updatedAt,
    });
    const history = await helper.get<HistoryEntry[]>(`/api/events/${gala.id}/history`);
    expect(history.map((entry) => entry.action)).toEqual(["update", "create"]);
    expect(history[0].changes.title).toEqual({ before: "Fall gala", after: "Fall gala 2026" });
    expect((await helper.call("GET", `/api/events/${brunch.id}/history`)).status).toBe(404);
    expect((await sam.call("GET", `/api/events/${brunch.id}/history`)).status).toBe(404);
  });
});

describe("calendar default views", () => {
  const views = (who: ReturnType<typeof signedInAs>) => who.get<CalendarViews>("/api/calendar/views");
  const view = (changes: Partial<ReturnType<typeof emptyCalendarFilter>>) => ({ ...emptyCalendarFilter(), ...changes });

  it("opens a new Kitchen Staff user with the kitchen default", async () => {
    expect(await views(kit)).toEqual({ view: view({ layers: ["kitchen", "tasks"] }), source: "built_in", roles: null });
    // The Admin's default for the role wins over the built-in one.
    const kitchenDefault = view({ status: ["confirmed", "done"], layers: ["kitchen"] });
    const saved = await admin.send<CalendarViews>("PUT", "/api/calendar/views/roles/kitchen_staff", { filter: kitchenDefault });
    expect(saved.roles?.kitchen_staff).toEqual(kitchenDefault);
    expect(await views(kit)).toMatchObject({ view: kitchenDefault, source: "role" });
    // Only the Admin sets role defaults, and sees them.
    expect((await sam.call("PUT", "/api/calendar/views/roles/salesperson", { filter: kitchenDefault })).status).toBe(403);
    expect((await views(sam)).roles).toBeNull();
    // Clearing it brings the built-in default back.
    await admin.send("PUT", "/api/calendar/views/roles/kitchen_staff", { filter: null });
    expect((await views(kit)).source).toBe("built_in");
  });

  it("reads a role default saved with the old Prep group as Confirmed", async () => {
    // Written as an older version stored it, before the Prep group went.
    await db.insert(schema.calendarViews).values({ role: "kitchen_staff",
      filter: { ...view({ layers: ["kitchen"] }), status: ["preparation", "confirmed"] } as unknown as ReturnType<typeof view>,
      createdBy: people.admin, updatedBy: people.admin });
    expect(await views(kit)).toMatchObject({ view: view({ status: ["confirmed"], layers: ["kitchen"] }), source: "role" });
    await admin.send("PUT", "/api/calendar/views/roles/kitchen_staff", { filter: null });
  });

  it("reads a role default saved with the Staff, Venue and Internal events filters without them", async () => {
    await db.insert(schema.calendarViews).values({ role: "kitchen_staff",
      filter: { ...view({ layers: ["kitchen"] }), staff: ["me"], venue: [people.sam], internal: "hidden" } as ReturnType<typeof view>,
      createdBy: people.admin, updatedBy: people.admin });
    expect((await views(kit)).view).toEqual(view({ layers: ["kitchen"] }));
    await admin.send("PUT", "/api/calendar/views/roles/kitchen_staff", { filter: null });
  });

  it("has no personal saved views: an older one is ignored and the role default applies", async () => {
    const roleDefault = view({ owner: ["me"], layers: ["tasks"] });
    await admin.send("PUT", "/api/calendar/views/roles/salesperson", { filter: roleDefault });
    // A personal view Sam saved in the older form.
    await db.insert(schema.calendarViews).values({ userId: people.sam, filter: view({ status: ["pending"] }), createdBy: people.sam, updatedBy: people.sam });
    expect(await views(sam)).toMatchObject({ view: roleDefault, source: "role" });
    expect((await sam.call("PUT", "/api/calendar/views/mine", { filter: view({ status: ["confirmed"] }) })).status).toBe(404);
  });

  it("refuses a malformed view", async () => {
    expect((await admin.call("PUT", "/api/calendar/views/roles/salesperson", { filter: { layers: ["holds"] } })).status).toBe(400);
    expect((await admin.call("PUT", "/api/calendar/views/roles/owner", { filter: null })).status).toBe(404);
  });
});

describe("the side panel for a row of the events table", () => {
  it("answers any event the viewer may open, Canceled ones too, and no other", async () => {
    const { gala, brunch } = await seed();
    await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, brunch.id));
    expect(await sue.get<CalendarEvent>(`/api/calendar/events/${brunch.id}`)).toMatchObject({ id: brunch.id, status: "canceled", beoId: null });
    expect((await sue.call("GET", `/api/calendar/events/${gala.id}`)).status).toBe(404);
    expect((await sam.get<CalendarEvent>(`/api/calendar/events/${gala.id}`)).id).toBe(gala.id);
  });
});
