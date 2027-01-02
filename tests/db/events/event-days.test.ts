import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { moveEventDays } from "../../../worker/records/events/event-days";
import { sendScheduleNotices } from "../../../worker/records/staff/schedule";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { EventActivity } from "../../../shared/event-activity";
import type { EventRoster } from "../../../shared/event-staff";
import type { EventTimeline } from "../../../shared/event-timeline";
import type { ImportBatchResult, ImportLog } from "../../../shared/imports";
import type { Lead } from "../../../shared/leads";
import type { ProposalMapping } from "../../../shared/proposal-mapping";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { countingDb } from "../counting-db";
import { leadOfEvent } from "../lead-of-event";

// An event's staffing days and timeline move with its date, by as many days and
// at the same New York clock times, whichever page or file changes the date.
// Synthetic people and records only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);

const people = {
  admin: "d1230000-0000-4000-8000-000000000001",
  pat: "d1230000-0000-4000-8000-000000000002",
};
const actor: Actor = { userId: people.admin, role: "admin" };
const app = createApp({ withDb, resolveActor: async () => actor });
// Imports are a Software Engineer's.
const importer = createApp({ withDb, resolveActor: async () => ({ ...actor, role: "software_engineer" }) });
const call = (method: string, path: string, body?: unknown) =>
  (path.startsWith("/api/imports") ? importer : app).request(path, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  }, { ASSETS: { fetch } });
const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const response = await call(method, path, body);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
};

const clean = () => db.execute(
  sql`truncate table leads, audit_log, event_status_history, event_staff_slots, event_shifts, event_timeline_entries, event_salespeople, events, clients, import_keys, import_logs, ingest_receipts, jobs cascade`,
);
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.insert(schema.users).values([
    { id: people.admin, email: "admin@event-days.example", name: "Synthetic Admin", role: "admin", mobile: "", status: "active" },
    { id: people.pat, email: "pat@event-days.example", name: "Synthetic Pat", role: "staff", mobile: "", status: "active" },
  ]).onConflictDoNothing({ target: schema.users.id });
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

const { eventShifts, eventStaffSlots, eventTimelineEntries } = schema;
const at = (date: string, time: string) => businessTimeToUtc(date, time);

// Fills in an event's staffing and timeline around `date`: a setup day and a
// production entry the day before, the event day with two roles, an entry that
// runs past midnight, and a day and an entry that were removed.
async function fillPlan(eventId: string, date: string) {
  const before = addLocalDays(date, -1);
  const [setup, day] = await db.insert(eventShifts).values([
    { eventId, kind: "setup", startsAt: at(before, "10:00"), endsAt: at(before, "14:00"), activities: "Tent and tables" },
    { eventId, kind: "event_day", startsAt: at(date, "16:00"), endsAt: at(date, "23:00") },
    { eventId, kind: "pull_load", startsAt: at(before, "08:00"), endsAt: at(before, "09:00"), archivedAt: new Date() },
  ]).returning({ id: eventShifts.id });
  await db.insert(eventStaffSlots).values([
    { shiftId: setup.id, position: "Driver", department: "transport", personName: "Someone typed" },
    { shiftId: day.id, position: "Server", department: "service", assigneeId: people.pat, note: "Bring the ice" },
    { shiftId: day.id, position: "Bartender", department: "bar", sortOrder: 1 },
  ]);
  await db.insert(eventTimelineEntries).values([
    { eventId, kind: "production", startsAt: at(before, "09:30"), endsAt: at(before, "12:00"), activity: "Load the truck", whoType: "role", whoRole: "Driver", areaName: "Warehouse", notes: "Two trips" },
    { eventId, kind: "event", startsAt: at(date, "18:00"), endsAt: at(date, "18:30"), activity: "Guests arrive", whoType: "staff", whoUserId: people.pat, areaName: "Foyer" },
    { eventId, kind: "event", startsAt: at(date, "22:00"), endsAt: at(addLocalDays(date, 1), "01:00"), activity: "Dancing", areaName: "Ballroom", notes: "Band plays two sets" },
    { eventId, kind: "event", startsAt: at(date, "19:00"), endsAt: at(date, "19:30"), activity: "Toasts", archivedAt: new Date() },
  ]);
}

// Every staffing day and timeline entry of an event, removed ones too, with
// New York dates and clock times.
const local = (instant: Date) => Object.values(utcToBusinessTime(instant)).join(" ");
async function planOf(eventId: string) {
  const shifts = await db.select().from(eventShifts).where(eq(eventShifts.eventId, eventId)).orderBy(asc(eventShifts.kind), asc(eventShifts.id));
  const slots = shifts.length
    ? await db.select().from(eventStaffSlots).where(inArray(eventStaffSlots.shiftId, shifts.map((shift) => shift.id))).orderBy(asc(eventStaffSlots.sortOrder), asc(eventStaffSlots.id))
    : [];
  const entries = await db.select().from(eventTimelineEntries).where(eq(eventTimelineEntries.eventId, eventId)).orderBy(asc(eventTimelineEntries.activity));
  return {
    shifts: shifts.map((shift) => ({
      id: shift.id, kind: shift.kind, removed: shift.archivedAt !== null, starts: local(shift.startsAt), ends: local(shift.endsAt), activities: shift.activities,
      roles: slots.filter((slot) => slot.shiftId === shift.id).map(({ id, position, assigneeId, personName, note }) => ({ id, position, assigneeId, personName, note })),
    })),
    entries: entries.map(({ id, kind, archivedAt, startsAt, endsAt, activity, whoType, whoUserId, whoRole, areaName, notes }) => ({
      id, kind, removed: archivedAt !== null, starts: local(startsAt), ends: local(endsAt), activity, whoType, whoUserId, whoRole, areaName, notes,
    })),
  };
}
type Plan = Awaited<ReturnType<typeof planOf>>;
// The same plan `days` later: the clock times, people, notes and areas as they
// were, and what was removed left where it was.
const movedBy = (plan: Plan, days: number): Plan => {
  const later = (when: string) => `${addLocalDays(when.slice(0, 10), days)}${when.slice(10)}`;
  const move = <T extends { removed: boolean; starts: string; ends: string }>(row: T): T =>
    row.removed ? row : { ...row, starts: later(row.starts), ends: later(row.ends) };
  return { shifts: plan.shifts.map(move), entries: plan.entries.map(move) };
};

const getEvent = (id: string) => send<FlowEvent>("GET", `/api/events/${id}`);
const dateOf = async (id: string) => (await getEvent(id)).date;
// What Edit on the event page and on the Operations page sends.
const eventEdit = (event: FlowEvent, changes: Record<string, unknown>) => ({
  title: event.title, date: event.date, startTime: event.startTime, endTime: event.endTime, clientId: event.client?.id ?? null, pocContactId: event.pocContactId,
  venueId: event.venue?.id ?? null, address: event.address, eventType: event.eventType, serviceType: event.serviceType, foodServiceStyle: event.foodServiceStyle,
  guestCount: event.guestCount, servingsCount: event.servingsCount, updatedAt: event.updatedAt, ...changes,
});
const editEvent = async (id: string, changes: Record<string, unknown>, status = 200) =>
  send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(await getEvent(id), changes), status);

const DATE = "2027-06-12";
const LATER = "2027-06-15";
async function eventOn(date: string, values: Partial<typeof schema.events.$inferInsert> = {}) {
  const [event] = await db.insert(schema.events)
    .values({ title: "Garden gala", startsAt: at(date, "17:00"), endsAt: at(date, "22:00"), status: "pending", ...values }).returning({ id: schema.events.id });
  await fillPlan(event.id, date);
  return event.id;
}
const moves = () => db.select().from(schema.auditLog)
  .where(and(inArray(schema.auditLog.entityType, ["event_shift", "event_timeline_entry"]), eq(schema.auditLog.action, "update")));

describe("a new event date", () => {
  it("moves the staffing days and the timeline by as many days when the event is edited, earlier or later", async () => {
    const id = await eventOn(DATE);
    const plan = await planOf(id);
    await editEvent(id, { date: LATER });
    expect(await dateOf(id)).toBe(LATER);
    expect(await planOf(id)).toEqual(movedBy(plan, 3));

    // The Staffing and Timeline cards read the new dates.
    const roster = await send<EventRoster>("GET", `/api/events/${id}/roster`);
    expect(roster.shifts.map((shift) => [shift.kind, shift.date, shift.startTime, shift.endTime]))
      .toEqual([["setup", "2027-06-14", "10:00", "14:00"], ["event_day", LATER, "16:00", "23:00"]]);
    const timeline = await send<EventTimeline>("GET", `/api/events/${id}/timeline`);
    expect(timeline.days.map((day) => [day.date, day.isEventDay, day.entries.map((entry) => entry.activity)]))
      .toEqual([["2027-06-14", false, ["Load the truck"]], [LATER, true, ["Guests arrive", "Dancing"]]]);

    await editEvent(id, { date: "2027-05-31" });
    expect(await planOf(id)).toEqual(movedBy(plan, -12));
  });

  it("moves them when the lead's date changes", async () => {
    const id = await eventOn(DATE);
    const leadId = await leadOfEvent(db, id);
    const plan = await planOf(id);
    await send<Lead>("PUT", `/api/leads/${leadId}`, { eventDate: LATER, was: { eventDate: DATE } });
    expect(await dateOf(id)).toBe(LATER);
    expect(await planOf(id)).toEqual(movedBy(plan, 3));
  });

  it("moves them once when the date changes on the staffing sheet", async () => {
    const id = await eventOn(DATE);
    const plan = await planOf(id);
    await send("PATCH", `/api/schedule/sheet/events/${id}`, { date: LATER });
    expect(await dateOf(id)).toBe(LATER);
    expect(await planOf(id)).toEqual(movedBy(plan, 3));
  });

  it.each([
    ["a lead and its event", "Closing"],
    ["an event with no lead", "Confirmed"],
  ])("moves them when an import gives %s another date", async (_what, status) => {
    const importRow = async () => {
      const log = await send<ImportLog>("POST", "/api/imports", { module: "events", fileName: "Events.csv", rowCount: 1 }, 201);
      const values = { event: "Sample Gala", date: LATER, start_time: "17:00", status, client: "Sample Org", contact: "Sample Person", email: "sample@example.com", guests: "80", venue: "Sample Hall", event_type: "Gala" };
      const { results } = await send<ImportBatchResult>("POST", `/api/imports/${log.id}/rows`, { rows: [{ rowNumber: 2, values }] });
      await send("POST", `/api/imports/${log.id}/complete`);
      return results[0];
    };
    expect(await importRow()).toMatchObject({ outcome: "created" });
    const [{ id, leadId }] = await db.select().from(schema.events);
    expect(leadId !== null).toBe(status === "Closing");
    await fillPlan(id, LATER);
    // The date was changed in the app since, and the file brings its own back.
    await editEvent(id, { date: DATE });
    const plan = await planOf(id);
    expect(await importRow()).toMatchObject({ outcome: "updated" });
    expect(await dateOf(id)).toBe(LATER);
    expect(await planOf(id)).toEqual(movedBy(plan, 3));
  });

  it("moves what the event had when a proposal's details give it another date, and adds the proposal's entries on that date once", async () => {
    const id = await eventOn(DATE);
    const leadId = await leadOfEvent(db, id);
    const [proposal] = await db.insert(schema.proposals).values({ leadId, title: "Gala dinner" }).returning();
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
    const data: ProposalMapping = {
      versionId: version.id, totalCents: null, fields: { eventDate: { value: "June 15, 2027", sourceBlockId: null } }, lines: [], staffing: [],
      timeline: [{ value: "7:30 PM - Dinner served", sourceBlockId: "t1" }, { value: "11:45 PM - Late snacks", sourceBlockId: "t2" }],
      charges: [], paymentSchedule: [], unextractedBlockIds: [],
    };
    await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId: version.id, data });
    const plan = await planOf(id);

    await send("POST", `/api/proposals/${proposal.id}/beo`, {});
    expect(await dateOf(id)).toBe(LATER);
    const after = await planOf(id);
    const had = new Set(plan.entries.map((entry) => entry.id));
    expect({ ...after, entries: after.entries.filter((entry) => had.has(entry.id)) }).toEqual(movedBy(plan, 3));
    expect(after.entries.filter((entry) => !had.has(entry.id)).map((entry) => [entry.activity, entry.starts, entry.ends])).toEqual([
      ["Dinner served", `${LATER} 19:30`, `${LATER} 20:00`],
      ["Late snacks", `${LATER} 23:45`, "2027-06-16 00:15"],
    ]);
  });

  it("keeps the clock times when the move crosses a daylight saving change", async () => {
    // The clocks go forward on March 14 and back on November 7, 2027.
    for (const [from, to] of [["2027-03-12", "2027-03-15"], ["2027-11-05", "2027-11-08"]]) {
      const id = await eventOn(from);
      const plan = await planOf(id);
      await editEvent(id, { date: to });
      const after = await planOf(id);
      expect(after).toEqual(movedBy(plan, 3));
      // Past midnight still ends the next day.
      expect(after.entries.find((entry) => entry.activity === "Dancing"))
        .toMatchObject({ starts: `${to} 22:00`, ends: `${addLocalDays(to, 1)} 01:00` });
    }
  });

  it("counts from the stand-in date of an event with no date yet", async () => {
    const id = await eventOn(DATE, { dateTbd: true });
    const plan = await planOf(id);
    await editEvent(id, { date: LATER });
    expect(await getEvent(id)).toMatchObject({ date: LATER, dateTbd: false });
    expect(await planOf(id)).toEqual(movedBy(plan, 3));
  });

  it("takes the same number of statements however many days and entries move", async () => {
    const counted = countingDb(client);
    const few = await eventOn(DATE);
    const many = await eventOn(DATE);
    for (let i = 0; i < 4; i++) await fillPlan(many, DATE);
    const statements = (id: string) => counted.during(() => counted.db.transaction((tx) => moveEventDays(tx, actor, id, at(DATE, "17:00"), at(LATER, "17:00"))));
    expect(await statements(many)).toHaveLength((await statements(few)).length);
  });
});

it("a save that changes the time or anything else but the date moves nothing", async () => {
  const id = await eventOn(DATE);
  const plan = await planOf(id);
  await editEvent(id, { startTime: "19:00", endTime: "23:30" });
  await editEvent(id, { title: "Winter gala", guestCount: 90 });
  await send("PATCH", `/api/schedule/sheet/events/${id}`, { date: DATE, title: "Garden gala" });
  expect(await planOf(id)).toEqual(plan);
  expect(await moves()).toEqual([]);
});

it("a save that fails leaves the event, its lead, its staffing days and its timeline on the old date", async () => {
  const id = await eventOn(DATE);
  const leadId = await leadOfEvent(db, id);
  const plan = await planOf(id);
  // A salesperson who doesn't exist is refused after the date was written.
  await editEvent(id, { date: LATER, salespeopleIds: ["d1230000-0000-4000-8000-0000000000ff"] }, 400);
  expect(await dateOf(id)).toBe(DATE);
  expect((await send<Lead>("GET", `/api/leads/${leadId}`)).eventDate).toBe(DATE);
  expect(await planOf(id)).toEqual(plan);
  expect(await moves()).toEqual([]);
});

it("the event's history shows each staffing day and timeline entry that moved, with its old and new times", async () => {
  const id = await eventOn(DATE);
  await editEvent(id, { date: LATER });
  const history = async (filter: string) => (await send<EventActivity[]>("GET", `/api/events/${id}/activity?filter=${filter}`))
    .filter((entry) => entry.record === "shift" || entry.record === "timeline")
    .map(({ record, action, subject, actorName, changes }) => ({ record, action, subject, actorName, changes }))
    .sort((a, b) => a.subject.localeCompare(b.subject));
  const moved = (record: string, subject: string, starts: [string, string], ends: [string, string]) => {
    const change = ([day, time]: [string, string]) =>
      ({ before: at(day, time).toISOString(), after: at(addLocalDays(day, 3), time).toISOString() });
    return { record, action: "update", subject, actorName: "Synthetic Admin", changes: { startsAt: change(starts), endsAt: change(ends) } };
  };
  const days = [
    moved("shift", "event_day", [DATE, "16:00"], [DATE, "23:00"]),
    moved("shift", "setup", ["2027-06-11", "10:00"], ["2027-06-11", "14:00"]),
  ];
  const entries = [
    moved("timeline", "Dancing", [DATE, "22:00"], ["2027-06-13", "01:00"]),
    moved("timeline", "Guests arrive", [DATE, "18:00"], [DATE, "18:30"]),
    moved("timeline", "Load the truck", ["2027-06-11", "09:30"], ["2027-06-11", "12:00"]),
  ];
  expect(await history("staffing")).toEqual(days);
  expect(await history("details")).toEqual(entries);
  expect(await history("all")).toHaveLength(5);
});

it("a person on a role gets one notice with the new date, and none when the date is put back first", async () => {
  const today = utcToBusinessTime(new Date()).date;
  const [date, later] = [addLocalDays(today, 20), addLocalDays(today, 23)];
  const id = await eventOn(date, { status: "preparation" });
  // Pat was told about the role already.
  await db.update(eventStaffSlots)
    .set({ notifiedAssigneeId: people.pat, notifiedDetail: { date, position: "Server", time: "4PM–11PM", eventTitle: "Garden gala" } })
    .where(eq(eventStaffSlots.assigneeId, people.pat));
  const sweep = (minutes: number) => sendScheduleNotices(db, new Date(Date.now() + minutes * 60_000));
  const notices = async () => (await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:event.staff_assigned"))).map((job) => job.payload);

  await editEvent(id, { date: later });
  expect(await sweep(5)).toBe(0);
  await editEvent(id, { date });
  expect(await sweep(11)).toBe(0);
  expect(await notices()).toEqual([]);

  await editEvent(id, { date: later });
  expect(await sweep(11)).toBe(1);
  expect(await sweep(30)).toBe(0);
  expect(await notices()).toEqual([expect.objectContaining({ userId: people.pat, lines: [`Changed: Garden gala, ${later}, Server, 4PM–11PM`] })]);
});
