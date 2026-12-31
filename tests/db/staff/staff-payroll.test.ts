import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { EventRoster } from "../../../shared/event-staff";
import type { StaffMember } from "../../../shared/staff";
import type { PayException } from "../../../shared/staff-pay";
import type { DeleteResult } from "../../../shared/deletions";
import { deliver } from "../../../worker/notifications/fanout";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";

// Staff directory, staff without accounts and pay exceptions through the real
// API and database.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c2700000-0000-4000-8000-000000000001",
  tech: "c2700000-0000-4000-8000-000000000002",
  manager: "c2700000-0000-4000-8000-000000000003",
  casey: "c2700000-0000-4000-8000-000000000004",
};
const directory: [keyof typeof people, Role, string][] = [
  ["admin", "admin", "Avery Admin"],
  ["tech", "technical", "Toni Tech"],
  ["manager", "sales_manager", "Morgan Manager"],
  ["casey", "staff", "Casey Crew"],
];
const signedInAs = (who: keyof typeof people) => {
  const [, role] = directory.find(([name]) => name === who)!;
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role }) });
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
  const send = async <T>(method: string, path: string, body?: unknown, status = method === "POST" ? 201 : 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const tech = signedInAs("tech");
const manager = signedInAs("manager");
const casey = signedInAs("casey");
const exceptions = "/api/staff-pay/exceptions";

const tables = sql`truncate table marketing_orders, staff_rates, staff_pay, staff_pay_exceptions, deletions, notifications, sms_outbox, activity_sessions, event_staff_slots, event_shifts, audit_log, event_salespeople, events, client_contacts, clients, jobs, role_permissions, users cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  invalidatePolicy();
  await db.insert(schema.users).values(
    directory.map(([key, role, name], i) => ({
      id: people[key],
      email: `${key}@payroll.example`,
      name,
      role,
      mobile: `20255580${i}`,
      status: "active" as const,
    })),
  );
});
afterAll(async () => {
  // Other suites delete users; leave no slot pointing at one.
  await db.execute(tables);
  await client.end();
});

const addNoAccount = (name = "Riley Runner") =>
  admin.send<StaffMember>("POST", "/api/staff", { name, mobile: "2025550199", positions: [] });

describe("staff without accounts", () => {
  it("an Admin adds one: blank role, no email, listed in the directory but not in Company settings › Users", async () => {
    const riley = await addNoAccount();
    expect(riley).toMatchObject({ name: "Riley Runner", role: null, hasAccount: false, email: "", status: "active", active: true });
    const listed = await casey.send<StaffMember[]>("GET", "/api/staff");
    expect(listed.find((member) => member.id === riley.id)).toMatchObject({ role: null, hasAccount: false });
    const users = await admin.send<{ id: string }[]>("GET", "/api/admin/users");
    expect(users.map((user) => user.id)).not.toContain(riley.id);
    // Only an Admin adds staff.
    expect((await tech.call("POST", "/api/staff", { name: "Someone" })).status).toBe(403);
    // A second person without an email doesn't collide with the first.
    expect((await addNoAccount("Sky Server")).hasAccount).toBe(false);
  });

  it("keeps their role blank and lets an Admin mark them Inactive", async () => {
    const riley = await addNoAccount();
    expect((await admin.call("PATCH", `/api/staff/${riley.id}`, { role: "staff" })).status).toBe(409);
    const inactive = await admin.send<StaffMember>("PATCH", `/api/staff/${riley.id}`, { status: "deactivated" });
    expect(inactive).toMatchObject({ status: "deactivated", active: false });
    // People with an account change status in Company settings › Users.
    expect((await admin.call("PATCH", `/api/staff/${people.casey}`, { status: "deactivated" })).status).toBe(409);
  });

  it("can be assigned to an event shift", async () => {
    const riley = await addNoAccount();
    const { id: clientId } = await admin.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] });
    const event = await admin.send<FlowEvent>("POST", "/api/events", {
      title: "Spring gala", date: "2027-05-01", startTime: "18:00", endTime: "23:00", clientId,
    });
    let roster = await admin.send<EventRoster>("POST", `/api/events/${event.id}/shifts`, {
      kind: "event_day", date: "2027-05-01", startTime: "16:00", endTime: "23:30",
    });
    roster = await admin.send<EventRoster>("POST", `/api/events/${event.id}/slots`, {
      shiftId: roster.shifts[0].id, position: "Server", department: "service", count: 1,
    });
    const slot = roster.shifts[0].slots[0];
    roster = await admin.send<EventRoster>("PATCH", `/api/events/${event.id}/slots/${slot.id}`, { assigneeId: riley.id });
    expect(roster.shifts[0].slots[0].assignee).toEqual({ id: riley.id, name: "Riley Runner" });
    // Delete skips people on upcoming shifts, and your own account (rules).
    const result = await admin.send<DeleteResult>("POST", "/api/deletions/staff_member", {
      ids: [riley.id, people.admin, people.manager],
    }, 200);
    expect(result.deleted).toEqual([people.manager]);
    expect(result.skipped.map((row) => [row.id, row.reason]).sort()).toEqual(
      [[people.admin, "is your own account"], [riley.id, "is on upcoming shifts"]].sort(),
    );
  });

  it("never receives notifications", async () => {
    const riley = await addNoAccount();
    const [job] = await db.insert(schema.jobs).values({ type: "event:test", payload: {}, idempotencyKey: "no-account" }).returning();
    const created = await deliver(db, job, "task_assigned", [
      { userId: riley.id, title: "A task", body: "", link: null },
      { userId: people.casey, title: "A task", body: "", link: null },
    ]);
    expect(created).toBe(1);
    const rows = await db.select().from(schema.notifications);
    expect(rows.map((row) => row.userId)).toEqual([people.casey]);
  });
});

describe("pay exceptions", () => {
  it("name an event or a project, keep what an Admin changes, and are in the history", async () => {
    const { id: clientId } = await admin.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] });
    const event = await admin.send<FlowEvent>("POST", "/api/events", {
      title: "Fall gala", date: "2027-05-02", startTime: "18:00", endTime: "23:00", clientId,
    });
    const forEvent = await admin.send<PayException>("POST", exceptions, { userId: people.casey, eventId: event.id, amountCents: 30000, note: "Lead server" });
    expect(forEvent).toMatchObject({ staffFullName: "Casey Crew", eventTitle: "Fall gala", project: null, date: "2027-05-02", amountCents: 30000, paid: false });
    const forProject = await admin.send<PayException>("POST", exceptions, { userId: people.casey, project: "Warehouse move", payDate: "2026-11-05", amountCents: 15000 });
    expect(forProject).toMatchObject({ project: "Warehouse move", eventId: null, date: "2026-11-05" });
    // Not both, and not neither.
    expect((await admin.call("POST", exceptions, { userId: people.casey, amountCents: 1 })).status).toBe(400);
    expect((await admin.call("POST", exceptions, { userId: people.casey, eventId: event.id, project: "Warehouse move", amountCents: 1 })).status).toBe(400);
    await admin.send("PATCH", `${exceptions}/${forProject.id}`, { amountCents: 16000 });
    await admin.send("DELETE", `${exceptions}/${forEvent.id}`);
    expect(await admin.send<PayException[]>("GET", exceptions)).toEqual([{ ...forProject, amountCents: 16000 }]);
    const audit = await db.select().from(schema.auditLog).where(sql`${schema.auditLog.entityType} = 'staff_pay_exception'`);
    expect(audit.map((row) => row.action).sort()).toEqual(["archive", "create", "create", "update"]);
  });

  it("follow the person when they are renamed, and two staff can't share a name", async () => {
    const riley = await addNoAccount();
    await admin.send("POST", exceptions, { userId: people.casey, project: "Inventory day", amountCents: 9000 });
    await admin.send("POST", exceptions, { userId: riley.id, project: "Inventory day", amountCents: 8000 });
    await admin.send<StaffMember>("PATCH", `/api/staff/${people.casey}`, { name: "Casey Crewe" });
    const listed = await admin.send<PayException[]>("GET", exceptions);
    expect(listed.map((row) => row.staffFullName).sort()).toEqual(["Casey Crewe", "Riley Runner"]);
    expect((await admin.call("PATCH", `/api/staff/${people.manager}`, { name: "casey crewe" })).status).toBe(409);
    expect((await admin.call("POST", "/api/staff", { name: "Casey Crewe" })).status).toBe(409);
  });

  it("are for people with the Staff Pay area, as pay is in the directory", async () => {
    await admin.send("POST", "/api/pay-settings/staff-rates", { userId: people.casey, payType: "hourly", positionId: null, rateCents: 2500 });
    for (const who of [tech, manager, casey]) {
      expect((await who.call("GET", exceptions)).status).toBe(403);
      expect((await who.call("POST", exceptions, { userId: people.casey, project: "Mine", amountCents: 1 })).status).toBe(403);
      expect(await (await who.call("GET", "/api/staff")).text()).not.toMatch(/payType|payRate|rateCents/);
      expect(await (await who.call("GET", `/api/staff/${people.casey}`)).text()).not.toMatch(/payType|payRate/);
    }
    const listed = await admin.send<StaffMember[]>("GET", "/api/staff");
    expect(listed.find((member) => member.id === people.casey)).toMatchObject({ payType: "hourly", payRate: "$25.00 / hr" });
  });
});

describe("roles in the directory", () => {
  it("Technical changes roles but never grants or removes Admin; others can't", async () => {
    expect((await tech.send<StaffMember>("PATCH", `/api/staff/${people.casey}`, { role: "kitchen_staff" })).role).toBe("kitchen_staff");
    expect((await tech.call("PATCH", `/api/staff/${people.casey}`, { role: "admin" })).status).toBe(403);
    expect((await tech.call("PATCH", `/api/staff/${people.admin}`, { role: "staff" })).status).toBe(403);
    // Technical still can't change other profile fields.
    expect((await tech.call("PATCH", `/api/staff/${people.casey}`, { name: "Casey Changed" })).status).toBe(403);
    expect((await manager.call("PATCH", `/api/staff/${people.casey}`, { role: "staff" })).status).toBe(403);
  });
});
