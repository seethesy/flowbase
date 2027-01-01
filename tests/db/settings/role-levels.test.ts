import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import { isAdminRole, roles, setRoles, type Actor, type Role } from "../../../shared/access";
import { actions, builtInCan, can, clientScope, eventScope, leadScope, recordScopes, taskScope } from "../../../shared/policy";
import { defaultMatrix, setPolicyMatrix, type AreaKey, type Level, type Matrix } from "../../../shared/role-permissions";
import type { Calendar } from "../../../shared/calendar";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { Task, TaskSummary } from "../../../shared/tasks";
import { invalidatePolicy, loadMatrix } from "../../../worker/records/settings/permissions";

// Part Time Staff is an ordinary role, the Salesperson picker follows
// the levels, and Marketing's level (Marketing reads every event; any role at Events =
// Read sees them all) against the real matrix, API and database.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const people = {
  admin: "68800000-0000-4000-8000-000000000001",
  pat: "68800000-0000-4000-8000-000000000002",
  casey: "68800000-0000-4000-8000-000000000003",
  kit: "68800000-0000-4000-8000-000000000004",
  dylan: "68800000-0000-4000-8000-000000000005",
};
const directory: [keyof typeof people, Role][] = [
  ["admin", "admin"],
  ["pat", "part_time_staff"],
  ["casey", "staff"],
  ["kit", "kitchen_staff"],
  ["dylan", "marketing"],
];
const signedInAs = (who: keyof typeof people, role = directory.find(([name]) => name === who)![1]) => {
  const actor: Actor = { userId: people[who], role };
  const app = createApp({ withDb, resolveActor: async () => actor, loadPolicy: true, isolateCaches: false });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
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
const pat = signedInAs("pat");
const kit = signedInAs("kit");
const dylan = signedInAs("dylan");

const edited = (matrix: Matrix, role: string, area: AreaKey, level: Level): Matrix => ({
  ...matrix,
  [role]: { ...matrix[role], [area]: level },
});
const savePermissions = (matrix: Matrix) => signedInAs("admin", "software_engineer").send("PUT", "/api/permissions", { matrix }, 200);
const storedLevel = async (role: string, area: string) =>
  (
    await db
      .select({ level: schema.rolePermissions.level })
      .from(schema.rolePermissions)
      .where(and(eq(schema.rolePermissions.role, role), eq(schema.rolePermissions.area, area)))
  )[0]?.level;
const setStored = (role: string, area: string, level: Level) =>
  db
    .update(schema.rolePermissions)
    .set({ level })
    .where(and(eq(schema.rolePermissions.role, role), eq(schema.rolePermissions.area, area)));
// Migration 0160 again, on rows set up as production may hold them.
const rerunSeededLevelsMigration = async () => {
  const statements = readFileSync("drizzle/0160_flow_688_689_seeded_levels.sql", "utf8").split("--> statement-breakpoint");
  for (const statement of statements) await db.execute(sql.raw(statement));
};

const tables = sql`truncate table marketing_orders, role_permissions, role_nav_hidden, audit_log, task_comments, task_checklist_items, task_assignees, task_managers, tasks, event_status_history, event_salespeople, events, client_contacts, clients cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db
    .insert(schema.users)
    .values(
      directory.map(([name, role], i) => ({
        id: people[name],
        email: `${name}@role-levels.example`,
        name: name[0].toUpperCase() + name.slice(1),
        role,
        mobile: `20255596${i}`,
        status: "active" as const,
      })),
    )
    .onConflictDoNothing({ target: schema.users.id });
  await db.update(schema.users).set({ status: "active", hasAccount: true }).where(inArray(schema.users.id, Object.values(people)));
  invalidatePolicy();
  setPolicyMatrix(null);
  setRoles(null);
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  invalidatePolicy();
  setPolicyMatrix(null);
  setRoles(null);
  await client.end();
});

async function newEvent(title = "Fall gala") {
  const juniper = await admin.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] });
  const event = await admin.send<FlowEvent>("POST", "/api/events", {
    title,
    clientId: juniper.id,
    date: "2026-09-17",
    startTime: "17:00",
  });
  // The calendar shows Negotiation and later; stored directly.
  await db.update(schema.events).set({ status: "pending" }).where(eq(schema.events.id, event.id));
  return event;
}
const calendarIds = async (who: ReturnType<typeof signedInAs>) =>
  (await who.send<Calendar>("GET", "/api/calendar?from=2026-09-01&to=2026-09-30")).events.map((event) => event.id);

describe("Part Time Staff is an ordinary role", () => {
  it("with no level changed, every built-in role keeps today's access", async () => {
    const matrix = await loadMatrix(db);
    expect(matrix).toEqual(defaultMatrix);
    // Part Time Staff's seeded Tasks level is Own; Contact details and Costs
    // are Read for every role but Part Time Staff.
    expect(await storedLevel("part_time_staff", "tasks")).toBe("own");
    expect(await storedLevel("staff", "tasks")).toBe("write");
    for (const role of roles) {
      const expected: Level = isAdminRole(role) ? "write" : role === "part_time_staff" ? "none" : "read";
      expect(await storedLevel(role, "contacts"), role).toBe(expected);
      expect(await storedLevel(role, "costs"), role).toBe(expected);
    }
    setPolicyMatrix(matrix);
    for (const role of roles) {
      const actor: Actor = { userId: people.admin, role };
      for (const action of actions) expect(can(actor, action), `${role} ${action}`).toBe(builtInCan(actor, action));
      expect([clientScope(actor), leadScope(actor), eventScope(actor), taskScope(actor)], role).toEqual([
        recordScopes[role].client,
        recordScopes[role].lead,
        recordScopes[role].event,
        recordScopes[role].task === "own" ? "own" : "all",
      ]);
    }
  });

  it("migration 0160 keeps a stored Part Time Staff Tasks cell at the old seeded Write behaving as before", async () => {
    await loadMatrix(db);
    await setStored("part_time_staff", "tasks", "write");
    await rerunSeededLevelsMigration();
    expect(await storedLevel("part_time_staff", "tasks")).toBe("own");
    // A cell an Admin lowered stays.
    await setStored("part_time_staff", "tasks", "read");
    await rerunSeededLevelsMigration();
    expect(await storedLevel("part_time_staff", "tasks")).toBe("read");
  });

  it("Part Time Staff see tasks per their Tasks level, not a hard-wired own-only rule", async () => {
    const theirs = await admin.send<Task>("POST", "/api/tasks", { title: "Pat's task", assigneeIds: [people.pat] });
    const other = await admin.send<Task>("POST", "/api/tasks", { title: "Casey's task", assigneeIds: [people.casey] });
    const seen = async () => (await pat.send<TaskSummary[]>("GET", "/api/tasks")).map((task) => task.id).sort();
    expect(await seen()).toEqual([theirs.id]);
    expect((await pat.call("GET", `/api/tasks/${other.id}`)).status).toBe(404);
    await savePermissions(edited(defaultMatrix, "part_time_staff", "tasks", "write"));
    expect(await seen()).toEqual([theirs.id, other.id].sort());
    expect((await pat.call("GET", `/api/tasks/${other.id}`)).status).toBe(200);
    // Contact details follow their level too.
    await savePermissions(edited(defaultMatrix, "part_time_staff", "contacts", "read"));
    const staff = await pat.send<{ id: string; mobile: string | null }[]>("GET", "/api/staff");
    expect(staff.find((person) => person.id === people.casey)?.mobile).toBe("202555962");
  });

  it("the Salespeople picker lists people by role, not by their Leads or Events level", async () => {
    const owners = async () => (await admin.send<{ id: string }[]>("GET", "/api/leads/owners")).map((owner) => owner.id);
    // Part Time Staff are never offered, whatever their Events or Leads level says.
    expect(await owners()).not.toContain(people.pat);
    // Marketing is one of the salesperson roles (Admin, Sales Manager, Salesperson, Marketing).
    expect(await owners()).toContain(people.dylan);
    await savePermissions(edited(edited(defaultMatrix, "part_time_staff", "events", "write"), "part_time_staff", "leads", "write"));
    expect(await owners()).not.toContain(people.pat);
    await savePermissions(edited(edited(defaultMatrix, "marketing", "events", "none"), "marketing", "leads", "none"));
    expect(await owners()).toContain(people.dylan);
    // A staff member without an account is never offered.
    await db.update(schema.users).set({ hasAccount: false }).where(eq(schema.users.id, people.casey));
    expect(await owners()).not.toContain(people.casey);
    // Saved as an event's salesperson (read back: the list and the lead column agree).
    const created = await newEvent();
    const event = await admin.send<FlowEvent>("GET", `/api/events/${created.id}`);
    const saved = await admin.send<FlowEvent>("PUT", `/api/events/${event.id}`, {
      title: "Fall gala",
      date: "2026-09-17",
      startTime: "17:00",
      clientId: event.client?.id ?? null,
      salespeopleIds: [people.dylan],
      updatedAt: event.updatedAt,
    });
    expect(saved.assignedSalespersonId).toBe(people.dylan);
    expect(saved.salespeople?.map((person) => person.id)).toEqual([people.dylan]);
  });
});

describe("Events = Read sees every event", () => {
  it("Marketing, staffed on nothing, sees every event on the calendar and opens it read-only", async () => {
    const event = await newEvent();
    expect(await storedLevel("marketing", "events")).toBe("read");
    expect(await calendarIds(dylan)).toEqual([event.id]);
    expect((await dylan.send<FlowEvent[]>("GET", "/api/events")).map((row) => row.id)).toContain(event.id);
    expect((await dylan.call("GET", `/api/events/${event.id}`)).status).toBe(200);
    expect(
      (await dylan.call("PUT", `/api/events/${event.id}`, { title: "Renamed", date: "2026-09-17", startTime: "17:00", updatedAt: event.updatedAt })).status,
    ).toBe(403);
    // Still no Leads or Clients.
    expect((await dylan.call("GET", "/api/leads")).status).toBe(403);
    expect((await dylan.call("GET", "/api/clients")).status).toBe(403);
  });

  it("Kitchen Staff at Events = Read sees every event", async () => {
    const event = await newEvent();
    expect(await calendarIds(kit)).toEqual([]);
    await savePermissions(edited(defaultMatrix, "kitchen_staff", "events", "read"));
    expect(await calendarIds(kit)).toEqual([event.id]);
  });

  it("migration 0160 moves only a Marketing cell still at the old seeded Own", async () => {
    await loadMatrix(db);
    await setStored("marketing", "events", "own");
    await setStored("marketing", "beos", "own");
    await rerunSeededLevelsMigration();
    expect(await storedLevel("marketing", "events")).toBe("read");
    expect(await storedLevel("marketing", "beos")).toBe("read");
    await setStored("marketing", "events", "none");
    await rerunSeededLevelsMigration();
    expect(await storedLevel("marketing", "events")).toBe("none");
    // Other roles' Own cells are theirs.
    expect(await storedLevel("staff", "events")).toBe("own");
  });
});
