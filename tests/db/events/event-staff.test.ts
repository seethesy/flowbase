import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { EventHub } from "../../../shared/event-hub";
import type { EventRoster, ShiftInput } from "../../../shared/event-staff";
import type { StaffingSheet } from "../../../shared/schedule";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";

// Staff assignment and Production Leads through the real API and
// database: shifts and slots, double-booking warnings, open slots and the
// staffing breakdown, and the Production Lead rules.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c1400000-0000-4000-8000-000000000001",
  manager: "c1400000-0000-4000-8000-000000000002",
  sam: "c1400000-0000-4000-8000-000000000003",
  jamie: "c1400000-0000-4000-8000-000000000004",
  casey: "c1400000-0000-4000-8000-000000000005",
  kit: "c1400000-0000-4000-8000-000000000006",
  gone: "c1400000-0000-4000-8000-000000000007",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["manager", "sales_manager", "full_time"],
  ["sam", "salesperson", "full_time"],
  ["jamie", "staff", "part_time"],
  ["casey", "staff", "full_time"],
  ["kit", "kitchen_staff", "part_time"],
  ["gone", "staff", "full_time"],
];
const signedInAs = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({
    withDb,
    resolveActor: async () => ({ userId: people[who], role: employmentType === "part_time" ? "part_time_staff" : role, employmentType }),
  });
  const call = (method: string, path: string, body?: unknown) =>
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
  const send = async <T>(
    method: string,
    path: string,
    body?: unknown,
    status = method === "POST" ? 201 : 200,
  ) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const manager = signedInAs("manager");
const sam = signedInAs("sam");
const jamie = signedInAs("jamie");
const kit = signedInAs("kit");

const tables = sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, event_staff_slots, event_shifts, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs, staff_time_off, staff_usual_weeks, chat_messages, conversation_members, conversations, action_bar_pins, dashboard_layouts, users`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    directory.map(([name, role, employmentType], i) => ({
      id: people[name],
      email: `${name}@roster.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role: employmentType === "part_time" ? "part_time_staff" : role,
      mobile: `20255590${i}`,
      status: name === "gone" ? ("deactivated" as const) : ("active" as const),
    })),
  );
});
afterAll(async () => {
  // Other suites delete users; leave no slot pointing at one.
  await db.execute(tables);
  await client.end();
});

let clientId = "";
const newEvent = async (title: string, date = "2026-11-14") => {
  if (!clientId)
    clientId = (
      await sam.send<Client>("POST", "/api/clients", {
        name: "Juniper & Co.",
        kind: "organization",
        contacts: [],
      })
    ).id;
  return sam.send<FlowEvent>("POST", "/api/events", {
    title,
    date,
    startTime: "18:00",
    endTime: "23:00",
    clientId,
  });
};
beforeEach(() => {
  clientId = "";
});
const addShift = (event: FlowEvent, input: ShiftInput, as = sam) =>
  as.send<EventRoster>("POST", `/api/events/${event.id}/shifts`, input);
const addSlots = (
  event: FlowEvent,
  shiftId: string,
  position: string,
  count = 1,
  department = "service",
) =>
  sam.send<EventRoster>("POST", `/api/events/${event.id}/slots`, {
    shiftId,
    position,
    department,
    count,
  });
const assign = (event: FlowEvent, slotId: string, assigneeId: string | null) =>
  sam.send<EventRoster>("PATCH", `/api/events/${event.id}/slots/${slotId}`, {
    assigneeId,
  });
const eventDay = (date = "2026-11-14"): ShiftInput => ({
  kind: "event_day",
  date,
  startTime: "16:00",
  endTime: "23:30",
});

describe("roster", () => {
  it("builds a multi-day roster with numbered open slots and a staffing breakdown", async () => {
    const gala = await newEvent("Fall gala");
    await addShift(gala, {
      kind: "pull_load",
      date: "2026-11-13",
      startTime: "08:00",
      endTime: "12:00",
      activities: "Pull rentals and load Truck 1",
    });
    await addShift(gala, {
      kind: "setup",
      date: "2026-11-13",
      startTime: "13:00",
      endTime: "18:00",
    });
    let roster = await addShift(gala, eventDay());
    expect(roster.shifts.map((shift) => shift.kind)).toEqual([
      "pull_load",
      "setup",
      "event_day",
    ]);
    expect(roster.shifts[0]).toMatchObject({
      date: "2026-11-13",
      startTime: "08:00",
      endTime: "12:00",
      activities: "Pull rentals and load Truck 1",
    });
    const [pull, setup, day] = roster.shifts;
    await addSlots(gala, pull.id, "Pull/Load crew", 2, "pull_load");
    await addSlots(gala, setup.id, "Sous Chef", 3, "kitchen");
    await addSlots(gala, day.id, "Chef on site", 1, "kitchen");
    roster = await addSlots(gala, day.id, "Server", 5);
    const servers = roster.shifts[2].slots.filter((s) => s.position === "Server");
    expect(servers.map((slot) => slot.number)).toEqual([1, 2, 3, 4, 5]);
    expect(roster.shifts[2].slots[0]).toMatchObject({
      position: "Chef on site",
      number: null,
    });
    roster = await assign(gala, servers[0].id, people.jamie);
    roster = await assign(gala, roster.shifts[1].slots[0].id, people.kit);
    expect(roster.shifts[2].slots[1].assignee).toEqual({
      id: people.jamie,
      name: "Jamie",
    });
    expect(roster.shifts[2].slots[5]).toMatchObject({
      number: 5,
      assignee: null,
    });
    expect(roster.breakdown).toEqual([
      { department: "kitchen", total: 4, filled: 1 },
      { department: "service", total: 5, filled: 1 },
      { department: "pull_load", total: 2, filled: 0 },
    ]);
    expect(roster.openSlots).toBe(9);
    expect(roster).toMatchObject({ canEdit: true, canNameLeads: false });

    // Removing a shift removes its slots from the roster and the breakdown.
    roster = await sam.send<EventRoster>(
      "POST",
      `/api/events/${gala.id}/shifts/${pull.id}/archive`,
      {},
      200,
    );
    expect(roster.shifts).toHaveLength(2);
    expect(roster.openSlots).toBe(7);
    const hub = await sam.send<EventHub>("GET", `/api/events/${gala.id}/hub`);
    expect(hub.sections).toContain("staff");
  });

  it("warns about double-booking on both overlapping shifts, not on back-to-back ones", async () => {
    const gala = await newEvent("Fall gala");
    const brunch = await newEvent("Board brunch");
    const galaRoster = await addShift(gala, eventDay());
    const brunchRoster = await addShift(brunch, {
      kind: "event_day",
      date: "2026-11-14",
      startTime: "09:00",
      endTime: "16:00",
    });
    const galaSlot = (await addSlots(gala, galaRoster.shifts[0].id, "Server"))
      .shifts[0].slots[0];
    const brunchSlot = (
      await addSlots(brunch, brunchRoster.shifts[0].id, "Server")
    ).shifts[0].slots[0];
    await assign(gala, galaSlot.id, people.jamie);
    // Back to back (brunch ends at 4 pm when the gala shift starts): no warning.
    let roster = await assign(brunch, brunchSlot.id, people.jamie);
    expect(roster.shifts[0].slots[0].conflicts).toEqual([]);

    // Moving the brunch shift to overlap warns on both events.
    roster = await sam.send<EventRoster>(
      "PUT",
      `/api/events/${brunch.id}/shifts/${brunchRoster.shifts[0].id}`,
      { kind: "event_day", date: "2026-11-14", startTime: "12:00", endTime: "17:00" },
    );
    expect(roster.shifts[0].slots[0].conflicts).toEqual([
      expect.objectContaining({
        eventId: gala.id,
        eventTitle: "Fall gala",
        shiftKind: "event_day",
      }),
    ]);
    const gala2 = await sam.send<EventRoster>("GET", `/api/events/${gala.id}/roster`);
    expect(gala2.shifts[0].slots[0].conflicts).toEqual([
      expect.objectContaining({ eventId: brunch.id, eventTitle: "Board brunch" }),
    ]);

    // Two slots on the same shift overlap too.
    const second = (await addSlots(gala, galaRoster.shifts[0].id, "Bartender"))
      .shifts[0].slots[1];
    roster = await assign(gala, second.id, people.jamie);
    expect(roster.shifts[0].slots[1].conflicts.map((c) => c.eventId)).toEqual(
      expect.arrayContaining([gala.id, brunch.id]),
    );

    // A canceled event does not count.
    await admin.send("POST", `/api/events/${brunch.id}/status`, {
      status: "canceled",
    }, 200);
    roster = await assign(gala, second.id, null);
    expect(roster.shifts[0].slots[0].conflicts).toEqual([]);
  });

  it("hides the other event's title from someone who can't open it", async () => {
    const gala = await newEvent("Fall gala");
    const other = await admin.send<FlowEvent>("POST", "/api/events", {
      title: "Someone else's party",
      date: "2026-11-14",
      startTime: "18:00",
      clientId: (
        await admin.send<Client>("POST", "/api/clients", {
          name: "Glasshouse",
          kind: "organization",
          contacts: [],
        })
      ).id,
      assignedSalespersonId: people.manager,
    });
    const otherRoster = await addShift(other, eventDay(), admin);
    const otherSlot = (
      await admin.send<EventRoster>("POST", `/api/events/${other.id}/slots`, {
        shiftId: otherRoster.shifts[0].id,
        position: "Server",
        department: "service",
      })
    ).shifts[0].slots[0];
    await admin.send(
      "PATCH",
      `/api/events/${other.id}/slots/${otherSlot.id}`,
      { assigneeId: people.jamie },
    );
    const roster = await addShift(gala, eventDay());
    const slot = (await addSlots(gala, roster.shifts[0].id, "Server")).shifts[0]
      .slots[0];
    const assigned = await assign(gala, slot.id, people.jamie);
    expect(assigned.shifts[0].slots[0].conflicts).toEqual([
      expect.objectContaining({ eventId: other.id, eventTitle: null }),
    ]);
  });

  it("doesn't notify the assignee at once (the schedule notice sweep does) and lets assigned staff open the event", async () => {
    const gala = await newEvent("Fall gala");
    const roster = await addShift(gala, eventDay());
    const slot = (await addSlots(gala, roster.shifts[0].id, "Server")).shifts[0]
      .slots[0];
    expect((await jamie.call("GET", `/api/events/${gala.id}`)).status).toBe(404);
    await assign(gala, slot.id, people.jamie);
    const jobs = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.type, "event:event.staff_assigned"));
    expect(jobs).toEqual([]);
    expect((await jamie.call("GET", `/api/events/${gala.id}`)).status).toBe(200);
    const seen = await jamie.send<EventRoster>(
      "GET",
      `/api/events/${gala.id}/roster`,
    );
    expect(seen.canEdit).toBe(false);
    // Unassigning ends access again.
    await assign(gala, slot.id, null);
    expect((await jamie.call("GET", `/api/events/${gala.id}`)).status).toBe(404);
  });

  it("rejects inactive assignees, unknown positions and other events' shifts", async () => {
    const gala = await newEvent("Fall gala");
    const brunch = await newEvent("Board brunch");
    const roster = await addShift(gala, eventDay());
    const shiftId = roster.shifts[0].id;
    const slot = (await addSlots(gala, shiftId, "Server")).shifts[0].slots[0];
    const inactive = await sam.call(
      "PATCH",
      `/api/events/${gala.id}/slots/${slot.id}`,
      { assigneeId: people.gone },
    );
    expect(inactive.status).toBe(400);
    const unknown = await sam.call("POST", `/api/events/${gala.id}/slots`, {
      shiftId,
      position: "Juggler",
      department: "other",
    });
    expect(unknown.status).toBe(400);
    const elsewhere = await sam.call("POST", `/api/events/${brunch.id}/slots`, {
      shiftId,
      position: "Server",
      department: "service",
    });
    expect(elsewhere.status).toBe(404);
    const backwards = await sam.call("POST", `/api/events/${gala.id}/shifts`, {
      ...eventDay(),
      endTime: "16:00",
    });
    expect(backwards.status).toBe(400);
    // Staff without events.write read the roster but can't change it.
    await assign(gala, slot.id, people.kit);
    expect(
      (await kit.call("POST", `/api/events/${gala.id}/shifts`, eventDay()))
        .status,
    ).toBe(403);
  });
});

describe("Production Leads", () => {
  const setLeads = (
    as: ReturnType<typeof signedInAs>,
    event: FlowEvent,
    body: unknown,
  ) => as.call("PUT", `/api/events/${event.id}/production-leads`, body);

  it("can't have assistants without a primary", async () => {
    const gala = await newEvent("Fall gala");
    const response = await setLeads(manager, gala, {
      productionLeadId: null,
      assistantLeadIds: [people.jamie],
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe(
      "Name a primary Production Lead before adding assistants.",
    );
  });

  it("names only full-time staff as the primary", async () => {
    const gala = await newEvent("Fall gala");
    const partTime = await setLeads(manager, gala, {
      productionLeadId: people.jamie,
      assistantLeadIds: [],
    });
    expect(partTime.status).toBe(400);
    expect((await partTime.json()).error.message).toBe(
      "The primary Production Lead's role must be able to see contact details.",
    );
    const inactive = await setLeads(manager, gala, {
      productionLeadId: people.gone,
      assistantLeadIds: [],
    });
    expect(inactive.status).toBe(400);

    const ok = await setLeads(manager, gala, {
      productionLeadId: people.casey,
      assistantLeadIds: [people.jamie],
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      productionLeadId: people.casey,
      assistantLeadIds: [people.jamie],
    });
    const roster = await sam.send<EventRoster>(
      "GET",
      `/api/events/${gala.id}/roster`,
    );
    expect(roster).toMatchObject({
      productionLead: { id: people.casey, name: "Casey" },
      assistantLeads: [{ id: people.jamie, name: "Jamie" }],
    });
    const [job] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.type, "event:event.production_leads_changed"));
    expect(job.payload).toMatchObject({
      entityId: gala.id,
      productionLeadId: people.casey,
      assistantLeadIds: [people.jamie],
      previousProductionLeadId: null,
    });
    // The leads now see the event.
    expect((await jamie.call("GET", `/api/events/${gala.id}`)).status).toBe(200);
  });

  it("is the Sales Manager's and Admin's call, and the event form doesn't change it", async () => {
    const gala = await newEvent("Fall gala");
    expect(
      (
        await setLeads(sam, gala, {
          productionLeadId: people.casey,
          assistantLeadIds: [],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await setLeads(admin, gala, {
          productionLeadId: people.casey,
          assistantLeadIds: [],
        })
      ).status,
    ).toBe(200);
    // Naming the leads changed the event: save from its current version.
    const current = await sam.send<FlowEvent>("GET", `/api/events/${gala.id}`);
    const saved = await sam.send<FlowEvent>("PUT", `/api/events/${gala.id}`, {
      updatedAt: current.updatedAt,
      title: "Fall gala",
      date: "2026-11-14",
      startTime: "18:00",
      clientId: gala.client!.id,
      arrivalTime: "15:30",
      productionLeadId: people.jamie,
    });
    expect(saved).toMatchObject({
      productionLeadId: people.casey,
      arrivalTime: "15:30",
    });
  });
});

describe("the Staffing card's changes", () => {
  const soon = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const path = (event: FlowEvent, rest: string) => `/api/events/${event.id}/staffing/${rest}`;
  // The event with one open Server, as the card adds it.
  const withServer = async (title: string) => {
    const event = await newEvent(title, soon);
    const roster = await sam.send<EventRoster>("POST", path(event, "roles"), { position: "Server" });
    return { event, role: roster.shifts[0].slots[0] };
  };
  const onSchedule = async (event: FlowEvent) =>
    (await admin.send<StaffingSheet>("GET", "/api/schedule/sheet")).events.find((row) => row.id === event.id)!;

  it("saves a role's position, person, shift and note, and the Schedule shows them", async () => {
    const { event, role } = await withServer("Fall gala");
    const change = (body: object) => sam.send<EventRoster>("PATCH", path(event, `roles/${role.id}`), body);
    await change({ position: "Bartender" });
    await change({ assigneeId: people.jamie });
    await change({ time: "5PM–11PM" });
    const roster = await change({ note: "Bring the ice" });
    expect(roster.openSlots).toBe(0);
    expect(roster.shifts[0].slots[0]).toMatchObject({ position: "Bartender", assignee: { id: people.jamie }, time: "5PM–11PM", note: "Bring the ice" });
    const [shown] = (await onSchedule(event)).roles;
    expect(shown).toMatchObject({ position: "Bartender", assigneeId: people.jamie, name: "Jamie", time: "5PM–11PM", note: "Bring the ice", conflicts: [] });
    // The person can be taken off again.
    expect((await change({ person: "" })).shifts[0].slots[0].assignee).toBeNull();
  });

  it("puts a removed role back with its person, time and note", async () => {
    const { event, role } = await withServer("Fall gala");
    await sam.send("PATCH", path(event, `roles/${role.id}`), { assigneeId: people.jamie, time: "5PM–11PM", note: "Bring the ice" });
    const removed = await sam.send<EventRoster>("POST", path(event, `roles/${role.id}/archive`), {}, 200);
    expect(removed.shifts[0].slots).toEqual([]);
    expect((await onSchedule(event)).roles).toEqual([]);
    const back = await sam.send<EventRoster>("POST", path(event, `roles/${role.id}/restore`), {}, 200);
    expect(back.shifts[0].slots).toEqual([expect.objectContaining({ id: role.id, assignee: { id: people.jamie, name: "Jamie" }, time: "5PM–11PM", note: "Bring the ice" })]);
    expect((await onSchedule(event)).roles.map((each) => each.id)).toEqual([role.id]);
    const actions = await db.select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.entityId, role.id));
    expect(actions.map((entry) => entry.action)).toContain("restore");
    // Another event's address doesn't reach it, nor does someone who can't edit the event.
    const other = await newEvent("Board brunch", soon);
    expect((await sam.call("POST", path(other, `roles/${role.id}/restore`), {})).status).toBe(404);
    expect((await jamie.call("POST", path(event, `roles/${role.id}/restore`), {})).status).toBe(403);
  });

  it("can't put a role back on a day that was removed", async () => {
    const { event, role } = await withServer("Fall gala");
    await sam.send("POST", path(event, `roles/${role.id}/archive`), {}, 200);
    await sam.send("POST", `/api/events/${event.id}/shifts/${role.shiftId}/archive`, {}, 200);
    expect((await sam.call("POST", path(event, `roles/${role.id}/restore`), {})).status).toBe(409);
  });

  it("warns here and on the Schedule when the roles' own times overlap, not when only their days do", async () => {
    const gala = await withServer("Fall gala");
    const brunch = await withServer("Board brunch");
    const put = (at: typeof gala, body: object) => sam.send<EventRoster>("PATCH", path(at.event, `roles/${at.role.id}`), body);
    await put(brunch, { assigneeId: people.jamie, time: "7AM–10AM" });
    // Both days run from 6 to 11 PM, but the brunch role is worked in the morning.
    expect((await put(gala, { assigneeId: people.jamie })).shifts[0].slots[0].conflicts).toEqual([]);
    await put(brunch, { time: "4PM–7PM" });
    const roster = await sam.send<EventRoster>("GET", `/api/events/${gala.event.id}/roster`);
    const clash = [expect.objectContaining({ eventId: brunch.event.id, eventTitle: "Board brunch" })];
    expect(roster.shifts[0].slots[0].conflicts).toEqual(clash);
    expect((await onSchedule(gala.event)).roles[0].conflicts).toEqual(clash);
  });

  it("gives other people's availability only to those who see it on the Schedule", async () => {
    const { event, role } = await withServer("Fall gala");
    await sam.send("PATCH", path(event, `roles/${role.id}`), { assigneeId: people.jamie });
    await admin.send("POST", "/api/schedule/unavailable", { userId: people.casey, from: soon, to: soon });
    const seenBy = async (who: typeof sam) => (await who.send<EventRoster>("GET", `/api/events/${event.id}/roster`)).availability;
    expect((await seenBy(admin))?.unavailable.map((entry) => entry.userId)).toEqual([people.casey]);
    expect(await seenBy(sam)).toBeNull();
    expect(await seenBy(jamie)).toBeNull();
  });

  it("keeps the event's version when its Staffing Notes are saved, so an open Edit still saves, and refuses it after a change of the event itself", async () => {
    const event = await newEvent("Fall gala", soon);
    const pageSave = (title: string) => sam.call("PUT", `/api/events/${event.id}`, {
      title, date: event.date, startTime: event.startTime, endTime: event.endTime, clientId: event.client?.id ?? null, updatedAt: event.updatedAt,
    });
    const roster = await sam.send<EventRoster>("PUT", path(event, "notes"), { notes: "Doors at 6." });
    expect(roster).toMatchObject({ notes: "Doors at 6." });
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).updatedAt).toBe(event.updatedAt);
    const saved = await pageSave("Winter gala");
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ title: "Winter gala" });
    expect((await sam.send<EventRoster>("GET", `/api/events/${event.id}/roster`)).notes).toBe("Doors at 6.");
    // The first save gave the event a new version.
    expect((await pageSave("Spring gala")).status).toBe(409);
  });
});
