import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { PersonAvailability, Unavailable, UsualDay } from "../../../shared/availability";
import type { ScheduleWeek, StaffingSheet } from "../../../shared/schedule";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staff availability against Postgres, through the Worker's routes: the usual
// week and Unavailable entries, who may set and change whose
// (Admin and Sales Manager anyone's, everyone else their own), the notice to
// Admin and Sales Manager when someone becomes unavailable for a shift they
// hold, and migration 0161 turning time off requests into entries.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c4200000-0000-4000-8000-000000000001",
  manager: "c4200000-0000-4000-8000-000000000002",
  pat: "c4200000-0000-4000-8000-000000000003",
  lee: "c4200000-0000-4000-8000-000000000004",
  // A staff member with no sign-in.
  dana: "c4200000-0000-4000-8000-000000000005",
};
type Who = keyof typeof people;
const roleOf: Record<Who, Role> = { admin: "admin", manager: "sales_manager", pat: "staff", lee: "staff", dana: "part_time_staff" };
const as = (who: Who) => {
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

const gala = "c4200000-0000-4000-8000-0000000000e1";
const today = utcToBusinessTime(new Date()).date;
const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today, days), time);
const galaDay = addLocalDays(today, 4);
const all: UsualDay = { mode: "all", from: null, to: null };
const off: UsualDay = { mode: "off", from: null, to: null };

const tables = sql`truncate table marketing_orders, staff_time_off, staff_usual_weeks, approval_requests, audit_log, jobs, event_staff_slots, event_shifts, event_salespeople, events cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    (Object.keys(people) as Who[]).map((who, i) => ({
      id: people[who],
      email: who === "dana" ? "" : `${who}@availability.example`,
      name: who[0].toUpperCase() + who.slice(1),
      role: roleOf[who],
      mobile: `20255597${i}`,
      status: "active" as const,
      hasAccount: who !== "dana",
    })),
  ).onConflictDoNothing({ target: schema.users.id });
  await db.insert(schema.events).values({ id: gala, title: "Fall gala", startsAt: on(4, "17:00"), status: "preparation" });
  const [shift] = await db.insert(schema.eventShifts).values({ eventId: gala, kind: "event_day", startsAt: on(4, "16:00"), endsAt: on(4, "23:00") })
    .returning({ id: schema.eventShifts.id });
  await db.insert(schema.eventStaffSlots).values([
    { shiftId: shift.id, position: "Server", department: "service", assigneeId: people.pat, timeText: "4PM–11PM" },
  ]);
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

const conflictJobs = () => db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:staff.unavailable_for_shift"));

describe("Unavailable entries", () => {
  it("a whole-day entry for today saves and shows on the person's card, the Grid and the sheet", async () => {
    const added = await as("lee")<Unavailable>("/api/schedule/unavailable", 201, "POST", { from: today, to: today });
    expect(added).toMatchObject({ userId: people.lee, from: today, to: today, startTime: null, endTime: null, enteredBy: "Lee", changedBy: null });
    const mine = await as("lee")<PersonAvailability>("/api/schedule/availability");
    expect(mine).toMatchObject({ person: { id: people.lee, name: "Lee" }, week: null, people: [] });
    expect(mine.entries.map((entry) => entry.id)).toEqual([added.id]);
    const week = await as("admin")<ScheduleWeek>(`/api/schedule/week?from=${today}`);
    expect(week.unavailable.map((entry) => entry.id)).toEqual([added.id]);
    expect((await as("manager")<StaffingSheet>("/api/schedule/sheet")).unavailable.map((entry) => entry.userId)).toEqual([people.lee]);
  });

  it("Admin adds part of a day for staff with no sign-in, entered by the Admin", async () => {
    const day = addLocalDays(today, 10);
    const added = await as("admin")<Unavailable>("/api/schedule/unavailable", 201, "POST",
      { userId: people.dana, from: day, to: day, endTime: "16:00", note: "Class until 3:30" });
    expect(added).toMatchObject({ userId: people.dana, userName: "Dana", startTime: null, endTime: "16:00", note: "Class until 3:30", enteredBy: "Admin" });
    const card = await as("admin")<PersonAvailability>(`/api/schedule/availability?user=${people.dana}`);
    expect(card.person).toEqual({ id: people.dana, name: "Dana", hasAccount: false });
    expect(card.entries).toHaveLength(1);
    // The Who picker lists everyone active, no-sign-in staff included.
    expect(card.people.map((person) => person.id)).toContain(people.dana);
    const [audit] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "staff_time_off"), eq(schema.auditLog.entityId, added.id)));
    expect(audit).toMatchObject({ action: "create" });
  });

  it("the usual week saves, reads back, and an Admin's change shows Changed by", async () => {
    const days: UsualDay[] = [off, { mode: "hours", from: "17:00", to: "23:00" }, all, all, all, all, all];
    const saved = await as("lee")<PersonAvailability>(`/api/schedule/availability/${people.lee}/week`, 200, "PUT", { days });
    expect(saved.week).toMatchObject({ userId: people.lee, days, enteredBy: "Lee", changedBy: null });
    expect((await as("admin")<ScheduleWeek>(`/api/schedule/week?from=${today}`)).usualWeeks.map((week) => week.userId)).toEqual([people.lee]);
    // Hours times on a day that isn't Hours are dropped.
    const changed = await as("admin")<PersonAvailability>(`/api/schedule/availability/${people.lee}/week`, 200, "PUT",
      { days: [{ mode: "all", from: "09:00", to: "10:00" }, ...days.slice(1)] });
    expect(changed.week).toMatchObject({ enteredBy: "Lee", changedBy: "Admin" });
    expect(changed.week!.days[0]).toEqual(all);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "staff_usual_week"));
    expect(audit.map((row) => row.action).sort()).toEqual(["create", "update"]);
  });

  it("Admin and Sales Manager edit and remove anyone's entries; Changed by shows", async () => {
    const day = addLocalDays(today, 6);
    const mine = await as("lee")<Unavailable>("/api/schedule/unavailable", 201, "POST", { from: day, to: day, note: "Exam" });
    const edited = await as("admin")<Unavailable>(`/api/schedule/unavailable/${mine.id}`, 200, "PATCH",
      { from: day, to: day, startTime: "08:00", endTime: "12:00", note: "Exam" });
    expect(edited).toMatchObject({ startTime: "08:00", endTime: "12:00", enteredBy: "Lee", changedBy: "Admin" });
    await as("manager")(`/api/schedule/unavailable/${mine.id}/archive`, 204, "POST");
    expect((await as("lee")<PersonAvailability>("/api/schedule/availability")).entries).toEqual([]);
  });

  it("a Staff user can't read or change another person's availability", async () => {
    const day = addLocalDays(today, 6);
    const lees = await as("lee")<Unavailable>("/api/schedule/unavailable", 201, "POST", { from: day, to: day });
    await as("pat")(`/api/schedule/availability?user=${people.lee}`, 403);
    await as("pat")(`/api/schedule/availability/${people.lee}/week`, 403, "PUT", { days: [all, all, all, all, all, all, all] });
    await as("pat")("/api/schedule/unavailable", 403, "POST", { userId: people.lee, from: day, to: day });
    await as("pat")(`/api/schedule/unavailable/${lees.id}`, 404, "PATCH", { from: day, to: day });
    await as("pat")(`/api/schedule/unavailable/${lees.id}/archive`, 404, "POST");
    // The sheet and the Grid (everyone's) stay Admin and Sales Manager only.
    await as("pat")(`/api/schedule/week?from=${today}`, 403);
    // Their own still works.
    expect((await as("lee")<PersonAvailability>(`/api/schedule/availability?user=${people.lee}`)).entries).toHaveLength(1);
  });

  it("refuses backwards dates and times", async () => {
    await as("lee")("/api/schedule/unavailable", 400, "POST", { from: addLocalDays(today, 2), to: today });
    await as("lee")("/api/schedule/unavailable", 400, "POST", { from: today, to: today, startTime: "16:00", endTime: "09:00" });
    await as("lee")(`/api/schedule/availability/${people.lee}/week`, 400, "PUT", { days: [all] });
  });

  it("past entries hide after their day", async () => {
    await db.insert(schema.staffTimeOff).values({ userId: people.lee, kind: "unavailable", status: "approved",
      fromDate: addLocalDays(today, -3), toDate: addLocalDays(today, -1), createdBy: people.lee });
    expect((await as("lee")<PersonAvailability>("/api/schedule/availability")).entries).toEqual([]);
  });
});

describe("a notice when someone becomes unavailable for a shift they hold", () => {
  // Admins and Sales Managers other test files leave in this worker's database are told too.
  const ours = (ids: string[]) => ids.filter((id) => (Object.values(people) as string[]).includes(id)).sort();
  it("marking the shift's day notifies Admin and Sales Manager once; a free day notifies nobody", async () => {
    await as("pat")("/api/schedule/unavailable", 201, "POST", { from: addLocalDays(today, 5), to: addLocalDays(today, 5) });
    expect(await conflictJobs()).toEqual([]);
    await as("pat")("/api/schedule/unavailable", 201, "POST", { from: galaDay, to: galaDay, note: "Wedding" });
    const jobs = await conflictJobs();
    expect(jobs).toHaveLength(1);
    const payload = jobs[0].payload as { recipientIds: string[]; title: string; body: string; link: string };
    expect(ours(payload.recipientIds)).toEqual([people.admin, people.manager].sort());
    expect(payload.title).toBe("Pat is unavailable for a shift");
    expect(payload.body).toContain("Fall gala (Server, 4PM–11PM)");
    expect(payload.link).toBe(`/staff/${people.pat}`);
    // Another entry on the same, already blocked shift tells nobody again.
    await as("pat")("/api/schedule/unavailable", 201, "POST", { from: galaDay, to: galaDay, startTime: "18:00" });
    expect(await conflictJobs()).toHaveLength(1);
  });

  it("part of the day counts only when it overlaps the role's time", async () => {
    await as("pat")("/api/schedule/unavailable", 201, "POST", { from: galaDay, to: galaDay, endTime: "12:00" });
    expect(await conflictJobs()).toEqual([]);
    await as("pat")("/api/schedule/unavailable", 201, "POST", { from: galaDay, to: galaDay, endTime: "17:00" });
    expect(await conflictJobs()).toHaveLength(1);
  });

  it("a usual week change notifies too; the Admin who makes it isn't told", async () => {
    const days: UsualDay[] = Array.from({ length: 7 }, () => off);
    await as("admin")<PersonAvailability>(`/api/schedule/availability/${people.pat}/week`, 200, "PUT", { days });
    const [job] = await conflictJobs();
    expect(ours((job.payload as { recipientIds: string[] }).recipientIds)).toEqual([people.manager]);
  });
});

describe("migration 0161: time off requests become Unavailable entries", () => {
  const statements = readFileSync(new URL("../../../drizzle/0161_flow_673_availability.sql", import.meta.url), "utf8")
    .split("--> statement-breakpoint")
    .map((one) => one.trim())
    .filter((one) => /^(--[^\n]*\n)*\s*UPDATE/.test(one));

  it("turns waiting and approved requests into entries, closes their approvals and leaves declined ones", async () => {
    const day = addLocalDays(today, 8);
    const request = (status: "pending" | "approved" | "declined", note: string) => ({
      userId: people.pat, kind: "request" as const, status, fromDate: day, toDate: day, note, createdBy: people.pat,
    });
    const [waiting, approved, declined] = await db.insert(schema.staffTimeOff)
      .values([request("pending", "Family trip"), request("approved", "Doctor"), request("declined", "Concert")]).returning();
    const approvals = await db.insert(schema.approvalRequests).values([
      { subjectType: "staff_time_off", subjectId: waiting.id, summary: "Time off for Pat", link: "/staffing/schedule", requesterId: people.pat, approverRole: "admin", status: "pending" },
      { subjectType: "staff_time_off", subjectId: approved.id, summary: "Time off for Pat", link: "/staffing/schedule", requesterId: people.pat, approverRole: "admin", status: "approved" },
      { subjectType: "staff_time_off", subjectId: declined.id, summary: "Time off for Pat", link: "/staffing/schedule", requesterId: people.pat, approverRole: "admin", status: "rejected" },
    ]).returning();
    expect(statements).toHaveLength(2);
    for (const statement of statements) await db.execute(sql.raw(statement));

    const rows = await db.select().from(schema.staffTimeOff).where(eq(schema.staffTimeOff.userId, people.pat));
    const byNote = Object.fromEntries(rows.map((row) => [row.note, row]));
    expect(byNote["Family trip"]).toMatchObject({ kind: "unavailable", status: "approved", createdBy: people.pat });
    expect(byNote.Doctor).toMatchObject({ kind: "unavailable", status: "approved" });
    expect(byNote.Concert).toMatchObject({ kind: "request", status: "declined" });
    const after = await db.select().from(schema.approvalRequests).where(inArray(schema.approvalRequests.id, approvals.map((row) => row.id)));
    const statusOf = Object.fromEntries(after.map((row) => [row.subjectId, row]));
    expect(statusOf[waiting.id]).toMatchObject({ status: "withdrawn", comment: "Converted to an Unavailable entry" });
    expect(statusOf[approved.id].status).toBe("approved");
    expect(statusOf[declined.id].status).toBe("rejected");
    // The waiting one is no longer in the Admin's Approvals queue.
    expect(await db.select().from(schema.approvalRequests)
      .where(and(eq(schema.approvalRequests.status, "pending"), eq(schema.approvalRequests.subjectType, "staff_time_off")))).toEqual([]);
    // Both show as entries on Pat's card, entered by Pat; the declined one doesn't.
    const card = await as("pat")<PersonAvailability>("/api/schedule/availability");
    expect(card.entries.map((entry) => [entry.note, entry.enteredBy]).sort()).toEqual([["Doctor", "Pat"], ["Family trip", "Pat"]]);
  });
});
