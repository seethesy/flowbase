import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { sendScheduleNotices } from "../../../worker/records/staff/schedule";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { ScheduleWeek, SheetEvent, ShiftRow, StaffingSheet } from "../../../shared/schedule";
import type { EventRoster } from "../../../shared/event-staff";
import { addLocalDays, businessTimeToUtc, formatBusinessInstant, utcToBusinessTime } from "../../../shared/time";

// Staffing › Schedule against Postgres, through the Worker's routes: My shifts,
// the staffing sheet, the week Grid and the
// schedule notices that replaced Publish. Availability
// is in availability.test.ts.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c4100000-0000-4000-8000-000000000001",
  manager: "c4100000-0000-4000-8000-000000000002",
  pat: "c4100000-0000-4000-8000-000000000003",
  lee: "c4100000-0000-4000-8000-000000000004",
};
const roleOf: Record<keyof typeof people, Role> = { admin: "admin", manager: "sales_manager", pat: "staff", lee: "part_time_staff" };
const as = (who: keyof typeof people) => {
  const actor: Actor = { userId: people[who], role: roleOf[who] };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async <T>(path: string, status = 200, method = "GET", body?: unknown) => {
    const init = body === undefined && method === "GET" ? {} : {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
    };
    const response = await app.request(path, init, env);
    expect(response.status, await response.clone().text()).toBe(status);
    return (response.status === 204 ? null : await response.json()) as T;
  };
};

const ids = {
  gala: "c4100000-0000-4000-8000-0000000000e1",
  brunch: "c4100000-0000-4000-8000-0000000000e2",
  old: "c4100000-0000-4000-8000-0000000000e3",
  booked: "c4100000-0000-4000-8000-0000000000e4",
  lead: "c4100000-0000-4000-8000-0000000000e5",
};
const today = utcToBusinessTime(new Date()).date;
const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today, days), time);

const tables = sql`truncate table marketing_orders, staff_time_off, staff_usual_weeks, approval_requests, deletions, audit_log, event_status_history, jobs, event_staff_slots, event_shifts, event_salespeople, events cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    (Object.keys(people) as (keyof typeof people)[]).map((who, i) => ({
      id: people[who],
      email: `${who}@schedule.example`,
      name: who[0].toUpperCase() + who.slice(1),
      role: roleOf[who],
      mobile: `20255596${i}`,
      status: "active" as const,
    })),
  ).onConflictDoNothing({ target: schema.users.id });
  await db.insert(schema.events).values([
    { id: ids.gala, title: "Fall gala", startsAt: on(3, "17:00"), address: "1 Gala Way", arrivesAt: on(3, "15:30") },
    { id: ids.brunch, title: "Spring brunch", startsAt: on(10, "09:00") },
    { id: ids.old, title: "Old party", startsAt: on(-5, "18:00") },
    // A Confirmed or Pending event with no roles yet shows on the sheet; a
    // Canceled one never does.
    { id: ids.booked, title: "Winter lunch", startsAt: on(5, "12:00"), status: "preparation" },
    { id: ids.lead, title: "Maybe party", startsAt: on(6, "12:00"), status: "pending" },
    { title: "Called off", startsAt: on(7, "12:00"), status: "canceled" },
  ]);
  const shifts = await db.insert(schema.eventShifts).values([
    { eventId: ids.gala, kind: "event_day", startsAt: on(3, "16:00"), endsAt: on(3, "23:00") },
    { eventId: ids.brunch, kind: "event_day", startsAt: on(10, "08:30"), endsAt: on(10, "13:00") },
    { eventId: ids.old, kind: "event_day", startsAt: on(-5, "17:00"), endsAt: on(-5, "22:00") },
  ]).returning({ id: schema.eventShifts.id, eventId: schema.eventShifts.eventId });
  const shiftOf = (event: string) => shifts.find((shift) => shift.eventId === event)!.id;
  // Pat was told about these shifts already.
  const told = (days: number, eventTitle: string, time: string) => ({ notifiedAssigneeId: people.pat,
    notifiedDetail: { date: addLocalDays(today, days), position: "Server", time, eventTitle } });
  await db.insert(schema.eventStaffSlots).values([
    { shiftId: shiftOf(ids.gala), position: "Server", department: "service", assigneeId: people.pat, ...told(3, "Fall gala", "4PM–11PM") },
    { shiftId: shiftOf(ids.gala), position: "Bartender", department: "bar", assigneeId: null, sortOrder: 1 },
    { shiftId: shiftOf(ids.brunch), position: "Server", department: "service", assigneeId: people.pat, ...told(10, "Spring brunch", "8:30AM–1PM") },
    { shiftId: shiftOf(ids.old), position: "Server", department: "service", assigneeId: people.pat, ...told(-5, "Old party", "5PM–10PM") },
  ]);
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

it("My shifts lists the person's upcoming shifts with 12-hour times, and past ones on request", async () => {
  const mine = await as("pat")<ShiftRow[]>("/api/schedule/my-shifts");
  expect(mine.map((shift) => shift.eventName)).toEqual(["Fall gala", "Spring brunch"]);
  const gala = mine[0];
  expect(gala).toMatchObject({ position: "Server", eventStatus: "preparation", address: "1 Gala Way", date: addLocalDays(today, 3) });
  expect([formatBusinessInstant(gala.startsAt), formatBusinessInstant(gala.endsAt), formatBusinessInstant(gala.arrivesAt)])
    .toEqual(["4:00 PM", "11:00 PM", "3:30 PM"]);
  expect((await as("pat")<ShiftRow[]>("/api/schedule/my-shifts?past=1")).map((shift) => shift.eventName)).toEqual(["Old party"]);
  expect(await as("lee")<ShiftRow[]>("/api/schedule/my-shifts")).toEqual([]);
});

const sheetOf = async (who: keyof typeof people = "admin", past = false) =>
  as(who)<StaffingSheet>(`/api/schedule/sheet${past ? "?past=1" : ""}`);
const rowOf = (sheet: StaffingSheet, id: string) => sheet.events.find((event) => event.id === id)!;

it("the sheet lists Pending, Confirmed and Finished events, never a Canceled one, with their roles and names", async () => {
  for (const who of ["admin", "manager"] as const) {
    const sheet = await sheetOf(who);
    expect(sheet.events.map((event) => event.title)).toEqual(["Fall gala", "Winter lunch", "Maybe party", "Spring brunch"]);
    expect(rowOf(sheet, ids.lead).status).toBe("pending");
    expect(rowOf(sheet, ids.gala).roles.map((role) => [role.position, role.name])).toEqual([["Server", "Pat"], ["Bartender", ""]]);
  }
  expect((await sheetOf("admin", true)).events.map((event) => event.title)).toContain("Old party");
});

it("refuses the sheet and Grid to anyone but Admin and Sales Manager", async () => {
  for (const who of ["pat", "lee"] as const) {
    await as(who)("/api/schedule/sheet", 403);
    await as(who)("/api/schedule/week", 403);
    await as(who)(`/api/schedule/sheet/events/${ids.gala}`, 403, "PATCH", { notes: "x" });
  }
  // Publish is gone.
  await as("admin")("/api/schedule/publish", 404, "POST");
  await as("admin")("/api/schedule/unpublished", 404);
});

it("saves phases, roles, people, times and notes, each on its own", async () => {
  const admin = as("admin");
  let row = await admin<SheetEvent>(`/api/schedule/sheet/events/${ids.booked}`, 200, "PATCH",
    { phases: ["7AM–10AM Early load-in", "2PM–3PM Breakdown"], notes: "Bring the long tables" });
  expect(row.phases).toHaveLength(2);
  row = await admin<SheetEvent>(`/api/schedule/sheet/events/${ids.booked}/roles`, 201, "POST", { position: "Server" });
  expect(row.roles).toMatchObject([{ position: "Server", name: "", time: "7AM–3PM", assigneeId: null }]);
  const roleId = row.roles[0].id;
  // A typed name that isn't one person is kept as typed; an exact name links.
  row = await admin<SheetEvent>(`/api/schedule/sheet/roles/${roleId}`, 200, "PATCH", { person: "Pat or Lee" });
  expect(row.roles[0]).toMatchObject({ assigneeId: null, personName: "Pat or Lee", name: "Pat or Lee" });
  row = await admin<SheetEvent>(`/api/schedule/sheet/roles/${roleId}`, 200, "PATCH", { person: "lee", time: "8AM–2PM" });
  expect(row.roles[0]).toMatchObject({ assigneeId: people.lee, personName: "", name: "Lee", time: "8AM–2PM" });
  // No double-booking check: Lee on a second role at the same time.
  const second = await admin<SheetEvent>(`/api/schedule/sheet/events/${ids.booked}/roles`, 201, "POST", { position: "Bartender" });
  await admin(`/api/schedule/sheet/roles/${second.roles[1].id}`, 200, "PATCH", { person: "Lee" });
  // A position outside the Staff positions list is refused.
  await admin(`/api/schedule/sheet/events/${ids.booked}/roles`, 400, "POST", { position: "Juggler" });
  const reloaded = rowOf(await sheetOf(), ids.booked);
  expect(reloaded).toMatchObject({ notes: "Bring the long tables", phases: ["7AM–10AM Early load-in", "2PM–3PM Breakdown"] });
  expect(reloaded.roles.map((role) => [role.position, role.name, role.time])).toEqual([["Server", "Lee", "8AM–2PM"], ["Bartender", "Lee", "7AM–3PM"]]);
  // The event's Staff section shows the same roles.
  const roster = await admin<EventRoster>(`/api/events/${ids.booked}/roster`);
  expect(roster.shifts[0].slots.map((slot) => slot.assignee?.name)).toEqual(["Lee", "Lee"]);
  await admin(`/api/schedule/sheet/roles/${second.roles[1].id}/archive`, 200, "POST");
  expect(rowOf(await sheetOf(), ids.booked).roles).toHaveLength(1);
});

it("the event's Staffing card edits the same roles and Notes as the sheet", async () => {
  const admin = as("admin");
  // A prep day: a setup shift the day before the gala.
  const [setup] = await db.insert(schema.eventShifts).values({ eventId: ids.gala, kind: "setup", startsAt: on(2, "10:00"), endsAt: on(2, "14:00") })
    .returning({ id: schema.eventShifts.id });
  let roster = await admin<EventRoster>(`/api/events/${ids.gala}/staffing/roles`, 201, "POST", { position: "Server", shiftId: setup.id });
  expect(roster.shifts.map((shift) => [shift.kind, shift.slots.map((slot) => slot.position)]))
    .toEqual([["setup", ["Server"]], ["event_day", ["Server", "Bartender"]]]);
  const added = roster.shifts[0].slots[0].id;
  roster = await admin<EventRoster>(`/api/events/${ids.gala}/staffing/roles/${added}`, 200, "PATCH", { person: "Lee", time: "10AM–2PM" });
  expect(roster.shifts[0].slots[0]).toMatchObject({ assignee: { id: people.lee, name: "Lee" }, time: "10AM–2PM" });
  roster = await admin<EventRoster>(`/api/events/${ids.gala}/staffing/notes`, 200, "PUT", { notes: "Linens from the barn" });
  expect(roster.notes).toBe("Linens from the barn");
  // The sheet shows the card's changes, and the card the sheet's.
  const row = rowOf(await sheetOf(), ids.gala);
  expect(row.notes).toBe("Linens from the barn");
  expect(row.roles.map((role) => [role.position, role.name, role.time])).toContainEqual(["Server", "Lee", "10AM–2PM"]);
  const bartender = row.roles.find((role) => role.position === "Bartender")!;
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { person: "Pat" });
  roster = await admin<EventRoster>(`/api/events/${ids.gala}/roster`);
  expect(roster.shifts[1].slots.map((slot) => slot.assignee?.name ?? null)).toEqual(["Pat", "Pat"]);
  // Another event's role or day is not this event's.
  const brunchRole = rowOf(await sheetOf(), ids.brunch).roles[0].id;
  await admin(`/api/events/${ids.gala}/staffing/roles/${brunchRole}`, 404, "PATCH", { person: "Lee" });
  await admin(`/api/events/${ids.gala}/staffing/roles/${brunchRole}/archive`, 404, "POST");
  await admin(`/api/events/${ids.brunch}/staffing/roles`, 404, "POST", { position: "Server", shiftId: setup.id });
  // An event with no shift gets its event-day shift from the first role, as on the sheet.
  roster = await as("manager")<EventRoster>(`/api/events/${ids.booked}/staffing/roles`, 201, "POST", { position: "Bartender" });
  expect(roster.shifts.map((shift) => [shift.kind, shift.slots.length])).toEqual([["event_day", 1]]);
  roster = await admin<EventRoster>(`/api/events/${ids.gala}/staffing/roles/${added}/archive`, 200, "POST");
  expect(roster.shifts[0].slots).toEqual([]);
  // Without events.write the card can't change anything.
  for (const who of ["pat", "lee"] as const) {
    expect((await as(who)<EventRoster>(`/api/events/${ids.gala}/roster`).catch(() => null))?.canEdit ?? false).toBe(false);
    await as(who)(`/api/events/${ids.gala}/staffing/notes`, 403, "PUT", { notes: "x" });
    await as(who)(`/api/events/${ids.gala}/staffing/roles`, 403, "POST", { position: "Server" });
  }
});

it("the Staffing card's add row saves the role, its person and its note in one call", async () => {
  const admin = as("admin");
  const roster = await admin<EventRoster>(`/api/events/${ids.gala}/staffing/roles`, 201, "POST",
    { position: "Bartender", person: "Lee", note: "Bring the ice" });
  const added = roster.shifts.flatMap((shift) => shift.slots).at(-1)!;
  expect(added).toMatchObject({ position: "Bartender", assignee: { id: people.lee, name: "Lee" }, note: "Bring the ice" });
  // Left empty, the person is No one yet and the role keeps its default text.
  const open = await admin<EventRoster>(`/api/events/${ids.gala}/staffing/roles`, 201, "POST", { position: "Server", person: "", time: "" });
  expect(open.shifts.flatMap((shift) => shift.slots).at(-1)).toMatchObject({ position: "Server", assignee: null, personName: "" });
  // A role that isn't on the Staff positions list is refused, with nothing added.
  await admin(`/api/events/${ids.gala}/staffing/roles`, 400, "POST", { position: "Juggler", person: "Lee" });
  const after = await admin<EventRoster>(`/api/events/${ids.gala}/roster`);
  expect(after.shifts.flatMap((shift) => shift.slots)).toHaveLength(open.shifts.flatMap((shift) => shift.slots).length);
});

it("a position's note saves, shows on the sheet and the event's card, and clears", async () => {
  const admin = as("admin");
  const bartender = rowOf(await sheetOf(), ids.gala).roles.find((role) => role.position === "Bartender")!;
  let row = await admin<SheetEvent>(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { note: "  float " });
  expect(row.roles.find((role) => role.id === bartender.id)).toMatchObject({ note: "float", time: bartender.time });
  const roster = await admin<EventRoster>(`/api/events/${ids.gala}/roster`);
  expect(roster.shifts.flatMap((shift) => shift.slots).find((slot) => slot.id === bartender.id)?.note).toBe("float");
  // The change is audited with the role's other fields.
  const [audit] = await db.select().from(schema.auditLog)
    .where(sql`${schema.auditLog.entityId} = ${bartender.id} and ${schema.auditLog.action} = 'update'`);
  expect(audit.changes.note).toEqual({ before: "", after: "float" });
  // The event page's card saves it through its own route; emptying it removes it.
  await admin<EventRoster>(`/api/events/${ids.gala}/staffing/roles/${bartender.id}`, 200, "PATCH", { note: "lead" });
  expect(rowOf(await sheetOf(), ids.gala).roles.find((role) => role.id === bartender.id)?.note).toBe("lead");
  row = await admin<SheetEvent>(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { note: "" });
  expect(row.roles.find((role) => role.id === bartender.id)?.note).toBe("");
});

it("adds a booked event, internal when asked, and moves its roles with a new date", async () => {
  const admin = as("admin");
  const created = await admin<SheetEvent>("/api/schedule/sheet/events", 201, "POST", { title: "Prep day", date: addLocalDays(today, 4), internal: true });
  expect(created).toMatchObject({ title: "Prep day", status: "preparation", internal: true, phases: [], roles: [] });
  expect((await sheetOf()).events.map((event) => event.title)).toContain("Prep day");
  const [event] = await db.select().from(schema.events).where(eq(schema.events.id, created.id));
  expect(event.status).toBe("preparation");
  await admin(`/api/schedule/sheet/events/${created.id}/roles`, 201, "POST", { position: "Driver" });
  const moved = await admin<SheetEvent>(`/api/schedule/sheet/events/${created.id}`, 200, "PATCH", { date: addLocalDays(today, 8), title: "Prep day 2" });
  expect(moved).toMatchObject({ title: "Prep day 2", date: addLocalDays(today, 8) });
  expect(moved.roles[0].date).toBe(addLocalDays(today, 8));
});

const baseOf = ({ title, date, internal, phases, notes, roles }: SheetEvent) => ({
  title, date, internal, phases, notes,
  roles: roles.map(({ id, position, assigneeId, personName, time, note }) => ({ id, position, assigneeId, personName, time, note })),
});
const newRoleId = "c4100000-0000-4000-8000-0000000000d1";

it("saves a row's fields and roles together, or none of them when one role is refused", async () => {
  const admin = as("admin");
  const path = `/api/schedule/sheet/events/${ids.gala}`;
  const before = rowOf(await sheetOf(), ids.gala);
  const [server, bartender] = before.roles;
  const refused = await admin<{ error: { message: string }; roleId: string }>(path, 400, "PATCH", {
    notes: "Side door", base: baseOf(before),
    roles: { remove: [bartender.id], update: [{ id: server.id, person: "Lee" }], add: [{ id: newRoleId, position: "Juggler" }] },
  });
  expect(refused.roleId).toBe(newRoleId);
  expect(rowOf(await sheetOf(), ids.gala)).toEqual(before);
  const saved = await admin<SheetEvent>(path, 200, "PATCH", {
    title: "Fall gala night", date: addLocalDays(today, 4), notes: "Side door", phases: ["4PM Setup"], base: baseOf(before),
    roles: { remove: [bartender.id], update: [{ id: server.id, person: "Lee" }], add: [{ id: newRoleId, position: "Driver", person: "Pat", time: "5PM–6PM", note: "van" }] },
  });
  expect(saved).toMatchObject({ title: "Fall gala night", date: addLocalDays(today, 4), notes: "Side door", phases: ["4PM Setup"] });
  expect(saved.roles.map((role) => [role.position, role.name, role.time, role.note, role.date])).toEqual([
    ["Server", "Lee", server.time, server.note, addLocalDays(today, 4)], ["Driver", "Pat", "5PM–6PM", "van", addLocalDays(today, 4)],
  ]);
});

it("refuses to save over a row someone else changed, and answers with the row as it is now", async () => {
  const admin = as("admin");
  const path = `/api/schedule/sheet/events/${ids.gala}`;
  const before = rowOf(await sheetOf(), ids.gala);
  await as("manager")(`/api/schedule/sheet/roles/${before.roles[1].id}`, 200, "PATCH", { person: "Lee" });
  const stale = await admin<{ error: { code: string }; row: SheetEvent }>(path, 409, "PATCH", { notes: "Mine", base: baseOf(before) });
  expect(stale.error.code).toBe("STALE");
  expect(stale.row.roles[1].name).toBe("Lee");
  expect(rowOf(await sheetOf(), ids.gala).notes).toBe(before.notes);
  await admin(path, 200, "PATCH", { notes: "Mine", base: baseOf(stale.row) });
  expect(rowOf(await sheetOf(), ids.gala).notes).toBe("Mine");
});

it("adds an event with its phases, notes and roles in one save, or no event when a role is refused", async () => {
  const admin = as("admin");
  const input = { title: "Prep day", date: addLocalDays(today, 4), phases: ["8AM Prep"], notes: "Aprons", roles: [{ id: newRoleId, position: "Driver", person: "Lee", time: "8AM–10AM" }] };
  await admin("/api/schedule/sheet/events", 400, "POST", { ...input, roles: [{ id: newRoleId, position: "Juggler" }] });
  expect((await sheetOf()).events.map((event) => event.title)).not.toContain("Prep day");
  expect(await admin<SheetEvent>("/api/schedule/sheet/events", 201, "POST", input))
    .toMatchObject({ phases: ["8AM Prep"], notes: "Aprons", roles: [{ position: "Driver", assigneeId: people.lee, time: "8AM–10AM" }] });
});

it("says who on the rows being edited is already booked, by saved roles and by each other, and saves nothing", async () => {
  const admin = as("admin");
  const sheet = await sheetOf();
  const [server, bartender] = rowOf(sheet, ids.gala).roles;
  const ask = (rows: unknown[]) => admin<Record<string, { eventId: string }[]>>("/api/schedule/sheet/bookings", 200, "POST", { rows });
  const added = { id: newRoleId, title: "Prep day", date: addLocalDays(today, 3), roles: [{ id: bartender.id.replace(/.$/, "0"), assigneeId: people.pat, time: "5PM–6PM" }] };
  const addedRole = added.roles[0].id;
  // Against the gala's saved Server role; a day later there is nothing.
  expect((await ask([added]))[addedRole].map((booking) => booking.eventId)).toEqual([ids.gala]);
  expect(await ask([{ ...added, date: addLocalDays(today, 4) }])).toEqual({});
  // The gala is being edited too: its row counts as it stands on the screen.
  const gala = { id: ids.gala, title: "Fall gala", date: addLocalDays(today, 3), roles: [] as unknown[] };
  expect(await ask([added, gala])).toEqual({});
  const both = await ask([added, { ...gala, roles: [{ id: server.id, assigneeId: people.pat, time: "4PM–11PM" }] }]);
  expect(both[addedRole].map((booking) => booking.eventId)).toEqual([ids.gala]);
  expect(both[server.id].map((booking) => booking.eventId)).toEqual([newRoleId]);
  expect(await sheetOf()).toEqual(sheet);
  await as("pat")("/api/schedule/sheet/bookings", 403, "POST", { rows: [added] });
});

it("the Grid shows a week's roles and assigns them the same as the sheet", async () => {
  const admin = as("admin");
  const week = await admin<ScheduleWeek>(`/api/schedule/week?from=${addLocalDays(today, 3)}`);
  expect(week.days).toHaveLength(7);
  expect(new Date(`${week.from}T12:00:00Z`).getUTCDay()).toBe(1);
  const bartender = week.roles.find((role) => role.position === "Bartender")!;
  expect(bartender).toMatchObject({ eventTitle: "Fall gala", assigneeId: null });
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { person: "Seb?" });
  expect((await admin<ScheduleWeek>(`/api/schedule/week?from=${addLocalDays(today, 3)}`)).roles.find((role) => role.id === bartender.id))
    .toMatchObject({ assigneeId: null, personName: "Seb?" });
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { assigneeId: people.lee });
  expect(rowOf(await sheetOf(), ids.gala).roles[1]).toMatchObject({ assigneeId: people.lee, name: "Lee" });
  const roster = await admin<EventRoster>(`/api/events/${ids.gala}/roster`);
  expect(roster.shifts[0].slots[1].assignee?.name).toBe("Lee");
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { assigneeId: null });
  expect(rowOf(await sheetOf(), ids.gala).roles[1].assigneeId).toBeNull();
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 400, "PATCH", { assigneeId: "c4100000-0000-4000-8000-0000000000ff" });
});

// The cron's notice sweep, as if `minutes` had passed since now.
const sweep = (minutes: number) => sendScheduleNotices(db, new Date(Date.now() + minutes * 60_000));
const notices = async () => (await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:event.staff_assigned")))
  .map((job) => job.payload as { userId: string; lines: string[] });

it("an assignment is live at once, and the person is told 10 quiet minutes later", async () => {
  const admin = as("admin");
  const bartender = rowOf(await sheetOf(), ids.gala).roles[1];
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { person: "Lee" });
  // My shifts shows it at once.
  expect((await as("lee")<ShiftRow[]>("/api/schedule/my-shifts")).map((shift) => [shift.eventName, shift.position])).toEqual([["Fall gala", "Bartender"]]);
  // Nobody is told before 10 minutes without a change.
  expect(await sweep(0)).toBe(0);
  expect(await sweep(5)).toBe(0);
  expect(await notices()).toEqual([]);
  expect(await sweep(11)).toBe(1);
  expect(await notices()).toEqual([expect.objectContaining({ userId: people.lee, grouped: true, lines: [`New: Fall gala, ${addLocalDays(today, 3)}, Bartender, 4PM–11PM`] })]);
  // Nothing changed since: nothing more.
  expect(await sweep(30)).toBe(0);
  // A later change tells only the person it affects.
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { time: "5PM–11PM" });
  expect(await sweep(11)).toBe(1);
  expect((await notices()).at(-1)).toMatchObject({ userId: people.lee, lines: [`Changed: Fall gala, ${addLocalDays(today, 3)}, Bartender, 5PM–11PM`] });
  // A free-text person is never told; the person it replaced hears of the removal.
  const server = rowOf(await sheetOf(), ids.gala).roles[0];
  await admin(`/api/schedule/sheet/roles/${server.id}`, 200, "PATCH", { person: "Ian or John" });
  expect(await sweep(11)).toBe(1);
  expect((await notices()).at(-1)).toMatchObject({ userId: people.pat, lines: [`Removed: Fall gala, ${addLocalDays(today, 3)}, Server, 4PM–11PM`] });
  expect((await as("pat")<ShiftRow[]>("/api/schedule/my-shifts")).map((shift) => shift.eventName)).toEqual(["Spring brunch"]);
});

it("a burst of changes to one person sends one notice listing them all", async () => {
  const admin = as("admin");
  const bartender = rowOf(await sheetOf(), ids.gala).roles[1];
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { person: "Lee" });
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { time: "5PM–11PM" });
  const added = await admin<SheetEvent>(`/api/schedule/sheet/events/${ids.brunch}/roles`, 201, "POST", { position: "Bartender" });
  await admin(`/api/schedule/sheet/roles/${added.roles.find((role) => role.position === "Bartender")!.id}`, 200, "PATCH", { person: "Lee" });
  expect(await sweep(11)).toBe(1);
  const [notice] = await notices();
  expect(notice.userId).toBe(people.lee);
  expect(notice.lines).toEqual(expect.arrayContaining([
    `New: Fall gala, ${addLocalDays(today, 3)}, Bartender, 5PM–11PM`,
    expect.stringMatching(new RegExp(`^New: Spring brunch, ${addLocalDays(today, 10)}, Bartender`)),
  ]));
  expect(notice.lines).toHaveLength(2);
});

it("assigning and then un-assigning before anyone is told sends nothing", async () => {
  const admin = as("admin");
  const bartender = rowOf(await sheetOf(), ids.gala).roles[1];
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { person: "Lee" });
  await admin(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { person: "" });
  expect(await sweep(11)).toBe(0);
  expect(await notices()).toEqual([]);
});

it("deleting events from the sheet moves them to Deleted records", async () => {
  await as("admin")("/api/deletions/event", 200, "POST", { ids: [ids.booked] });
  expect((await sheetOf()).events.map((event) => event.id)).not.toContain(ids.booked);
  await as("admin")("/api/deletions/event/restore", 200, "POST", { ids: [ids.booked] });
  expect((await sheetOf()).events.map((event) => event.id)).toContain(ids.booked);
});

it("assigning someone who is unavailable that day is allowed, with no warning", async () => {
  const day = addLocalDays(today, 3);
  await as("lee")("/api/schedule/unavailable", 201, "POST", { from: day, to: day });
  const week = await as("admin")<ScheduleWeek>(`/api/schedule/week?from=${day}`);
  expect(week.unavailable.map((entry) => [entry.userId, entry.from])).toEqual([[people.lee, day]]);
  const bartender = rowOf(await sheetOf(), ids.gala).roles[1];
  const row = await as("admin")<SheetEvent>(`/api/schedule/sheet/roles/${bartender.id}`, 200, "PATCH", { person: "Lee" });
  expect(row.roles[1]).toMatchObject({ assigneeId: people.lee });
});
