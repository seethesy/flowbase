import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import { roles, setRoles, type Actor } from "../../../shared/access";
import { areas, canBeSalesperson, salespersonRoleKeys, setPolicyMatrix } from "../../../shared/role-permissions";
import { clientScope, eventScope, leadScope, can } from "../../../shared/policy";
import { invalidatePolicy, loadMatrix } from "../../../worker/records/settings/permissions";
import { resolveUser } from "../../../worker/records/settings/users";

// Stored roles through the real API and database.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const ADMIN_ID = "39300000-0000-4000-8000-000000000001";
const PERSON_ID = "39300000-0000-4000-8000-000000000002";
const ENGINEER_ID = "39300000-0000-4000-8000-000000000003";
const signedInAs = (actor: Actor) => {
  const app = createApp({ withDb, resolveActor: async () => actor, loadPolicy: true, isolateCaches: false });
  return (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
      },
      env,
    );
};
const admin = signedInAs({ userId: ADMIN_ID, role: "admin" });
const staff = signedInAs({ userId: PERSON_ID, role: "staff" });
// Who changes the roles and what each may do.
const engineer = signedInAs({ userId: ENGINEER_ID, role: "software_engineer" });

async function removeCustomRoles() {
  await db.update(schema.roleRecords).set({ archivedAt: null }).where(eq(schema.roleRecords.builtIn, true));
  const custom = await db.select({ key: schema.roleRecords.key }).from(schema.roleRecords).where(eq(schema.roleRecords.builtIn, false));
  const keys = custom.map((row) => row.key);
  if (keys.length) {
    await db.delete(schema.users).where(inArray(schema.users.role, keys));
    await db.delete(schema.rolePermissions).where(inArray(schema.rolePermissions.role, keys));
    await db.delete(schema.roleNavHidden).where(inArray(schema.roleNavHidden.role, keys));
    await db.delete(schema.roleRecords).where(inArray(schema.roleRecords.key, keys));
  }
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await removeCustomRoles();
  await db.delete(schema.users).where(inArray(schema.users.id, [ADMIN_ID, PERSON_ID]));
  await db.execute(sql`truncate table role_permissions, role_nav_hidden, audit_log`);
  invalidatePolicy();
  setPolicyMatrix(null);
  setRoles(null);
});
afterEach(async () => {
  await removeCustomRoles();
  await db.delete(schema.users).where(inArray(schema.users.id, [ADMIN_ID, PERSON_ID]));
  invalidatePolicy();
  setPolicyMatrix(null);
  setRoles(null);
});
afterAll(async () => {
  await client.end();
});

const addPerson = (role: string, id = PERSON_ID) =>
  db.insert(schema.users).values({ id, email: `${id}@example.com`, name: "Role Person", role, mobile: "2025550100", status: "active" });

describe("the roles table", () => {
  it("holds the ten built-in roles, and existing users, cells and nav settings keep working", async () => {
    const rows = await db.select().from(schema.roleRecords).where(eq(schema.roleRecords.builtIn, true));
    expect(rows.map((row) => row.key).sort()).toEqual([...roles].sort());
    expect(rows.filter((row) => row.basedOn !== row.key).map((row) => [row.key, row.basedOn])).toEqual([["software_engineer", "admin"]]);
    // A user in every built-in role, a permission cell and a sidebar setting.
    for (const [i, role] of roles.entries())
      await addPerson(role, `39300000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`);
    await db.insert(schema.rolePermissions).values({ role: "staff", area: "inventory_bar", level: "none" });
    await db.insert(schema.roleNavHidden).values({ role: "staff", hidden: ["sales"] });
    const matrix = (await (await staff("GET", "/api/permissions")).json()) as { matrix: Record<string, Record<string, string>>; navHidden: Record<string, string[]>; roles: { key: string }[] };
    expect(matrix.matrix.staff.inventory_bar).toBe("none");
    expect(matrix.navHidden.staff).toEqual(["sales"]);
    expect(matrix.roles.map((role) => role.key)).toEqual([...roles]);
    await db.delete(schema.users).where(sql`${schema.users.id}::text like '39300000-0000-4000-8000-0000000001%'`);
  });

  it("refuses a user, cell or approval naming a role that isn't stored", async () => {
    await expect(addPerson("nobody")).rejects.toThrow();
    await expect(db.insert(schema.rolePermissions).values({ role: "nobody", area: "leads", level: "read" })).rejects.toThrow();
  });
});

describe("custom roles", () => {
  it("lists every holder and atomically moves them before archiving", async () => {
    await engineer("POST", "/api/roles", { key: "event_captain", label: "Event Captain", basedOn: "staff" });
    await addPerson("event_captain");
    expect((await staff("GET", "/api/roles/holders")).status).toBe(403);
    const holders = await (await engineer("GET", "/api/roles/holders")).json() as { id: string; role: string }[];
    expect(holders).toEqual(expect.arrayContaining([{ id: PERSON_ID, role: "event_captain", name: "Role Person" }]));
    expect((await staff("POST", "/api/roles/event_captain/reassign-and-archive", { targetRole: "staff" })).status).toBe(403);
    expect((await engineer("POST", "/api/roles/event_captain/reassign-and-archive", { targetRole: "event_captain" })).status).toBe(400);
    const moved = await engineer("POST", "/api/roles/event_captain/reassign-and-archive", { targetRole: "staff" });
    expect(moved.status).toBe(200);
    expect((await moved.json()).archived).toBe(true);
    const [person] = await db.select().from(schema.users).where(eq(schema.users.id, PERSON_ID));
    expect(person.role).toBe("staff");
    expect((await engineer("POST", "/api/roles/event_captain/restore")).status).toBe(200);
  });
  it("a role based on Salesperson gets Salesperson's cells, can be assigned and is offered as Salesperson", async () => {
    await addPerson("admin", ADMIN_ID);
    // Salesperson's current cells, with one changed, are what the new role copies.
    await db.insert(schema.rolePermissions).values({ role: "salesperson", area: "vendors", level: "none" });
    await db.insert(schema.roleNavHidden).values({ role: "salesperson", hidden: ["kitchen"] });
    const created = await engineer("POST", "/api/roles", { key: "account_rep", label: "Account Rep", basedOn: "salesperson" });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ key: "account_rep", label: "Account Rep", basedOn: "salesperson", builtIn: false, archived: false });
    const cells = await db.select().from(schema.rolePermissions).where(eq(schema.rolePermissions.role, "account_rep"));
    expect(cells).toHaveLength(areas.length);
    expect(cells.find((cell) => cell.area === "vendors")?.level).toBe("none");
    const [nav] = await db.select().from(schema.roleNavHidden).where(eq(schema.roleNavHidden.role, "account_rep"));
    expect(nav.hidden).toEqual(["kitchen"]);
    // Assignable, and the Salesperson picker's query accepts them.
    await addPerson("account_rep");
    await loadMatrix(db);
    // The Salesperson picker and its server check take a custom role by its
    // levels: a copy of Salesperson owns Leads and Events.
    expect(salespersonRoleKeys()).toContain("account_rep");
    expect(canBeSalesperson("account_rep")).toBe(true);
    // Everyone reads the roles; the audit log has the create.
    const list = (await (await staff("GET", "/api/roles")).json()) as { key: string; label: string }[];
    expect(list.find((role) => role.key === "account_rep")?.label).toBe("Account Rep");
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "role"), eq(schema.auditLog.action, "create")));
    expect(audit).toHaveLength(1);
  });

  it("signs in as its based-on role, keeping its own key", async () => {
    await engineer("POST", "/api/roles", { key: "line_cook", label: "Line Cook", basedOn: "kitchen_staff" });
    await db.insert(schema.users).values({
      id: PERSON_ID, email: "cook@example.com", name: "Cook", role: "line_cook", mobile: "2025550100", status: "active",
      authId: "39300000-0000-4000-8000-0000000000aa",
    });
    const actor = await resolveUser(db, { sub: "39300000-0000-4000-8000-0000000000aa", email: "cook@example.com" });
    expect(actor).toEqual({ userId: PERSON_ID, role: "kitchen_staff", roleKey: "line_cook" });
  });

  it("archiving a role users still hold is refused with the count; once reassigned it archives", async () => {
    await engineer("POST", "/api/roles", { key: "event_runner", label: "Event Runner", basedOn: "staff" });
    await addPerson("event_runner");
    const refused = await engineer("POST", "/api/roles/event_runner/archive");
    expect(refused.status).toBe(409);
    const body = await refused.json();
    expect(body.error.code).toBe("ROLE_IN_USE");
    expect(body.error.message).toMatch(/^1 person has this role/);
    await db.update(schema.users).set({ role: "staff" }).where(eq(schema.users.id, PERSON_ID));
    const archived = await engineer("POST", "/api/roles/event_runner/archive");
    expect(archived.status).toBe(200);
    expect((await archived.json()).archived).toBe(true);
    expect((await engineer("POST", "/api/roles/event_runner/restore")).status).toBe(200);
    // Built-in roles other than Admin can be removed too,
    // with the same rule about people who hold them.
    const [{ holders }] = await db.select({ holders: sql<number>`count(*)::int` }).from(schema.users)
      .where(and(eq(schema.users.role, "marketing"), isNull(schema.users.archivedAt)));
    const inUse = Number(holders) > 0;
    const builtin = await engineer("POST", "/api/roles/marketing/archive");
    expect(builtin.status === 200).toBe(!inUse);
    expect(await builtin.json()).toMatchObject(inUse ? { error: { code: "ROLE_IN_USE" } } : { archived: true });
    // Archived, it comes back.
    const restored = inUse ? null : await engineer("POST", "/api/roles/marketing/restore");
    expect(restored?.status ?? 200).toBe(200);
  });

  it("Admin can't be archived, renamed away or rebased, and keeps Write", async () => {
    expect((await engineer("POST", "/api/roles/admin/archive")).status).toBe(400);
    expect((await engineer("PATCH", "/api/roles/admin", { label: "Owner" })).status).toBe(400);
    expect((await engineer("PATCH", "/api/roles/admin", { basedOn: "staff" })).status).toBe(400);
    expect((await engineer("POST", "/api/roles", { key: "deputy", label: "Deputy", basedOn: "admin" })).status).toBe(400);
    // A built-in role other than Admin can be renamed.
    const renamed = await engineer("PATCH", "/api/roles/staff", { label: "Crew" });
    expect(renamed.status).toBe(200);
    expect((await renamed.json()).label).toBe("Crew");
    await engineer("PATCH", "/api/roles/staff", { label: "Staff" });
    const { matrix } = (await (await admin("GET", "/api/permissions")).json()) as { matrix: Record<string, Record<string, string>> };
    expect(Object.values(matrix.admin).every((level) => level === "write")).toBe(true);
  });

  it("a Software Engineer adds a role and sets a level; an Admin is refused every change, and reads both", async () => {
    await engineer("POST", "/api/roles", { key: "event_captain", label: "Event Captain", basedOn: "staff" });
    await engineer("POST", "/api/roles", { key: "event_runner", label: "Event Runner", basedOn: "staff" });
    await engineer("POST", "/api/roles/event_runner/archive");
    const { matrix } = (await (await admin("GET", "/api/permissions")).json()) as { matrix: Record<string, Record<string, string>> };
    const raised = { matrix: { ...matrix, event_captain: { ...matrix.event_captain, vendors: "none" } } };
    for (const [who, call] of [["admin", admin], ["staff", staff]] as const)
      for (const [method, path, body] of [
        ["POST", "/api/roles", { key: "sneaky", label: "Sneaky", basedOn: "staff" }],
        ["PATCH", "/api/roles/staff", { label: "Crew" }],
        ["POST", "/api/roles/event_captain/archive"],
        ["POST", "/api/roles/event_captain/reassign-and-archive", { targetRole: "staff" }],
        ["POST", "/api/roles/event_runner/restore"],
        ["GET", "/api/roles/holders"],
        ["PUT", "/api/permissions", raised],
      ] as const)
        expect((await call(method, path, body)).status, `${who} ${method} ${path}`).toBe(403);
    expect((await engineer("PUT", "/api/permissions", raised)).status).toBe(200);
    const after = (await (await staff("GET", "/api/permissions")).json()) as { matrix: Record<string, Record<string, string>> };
    expect(after.matrix.event_captain.vendors).toBe("none");
  });

  it("an Admin gives a person any role in use, a new one too", async () => {
    await engineer("POST", "/api/roles", { key: "event_captain", label: "Event Captain", basedOn: "staff" });
    await addPerson("admin", ADMIN_ID);
    await addPerson("staff");
    const offered = (await (await admin("GET", "/api/roles")).json()) as { key: string; archived: boolean }[];
    expect(offered.filter((role) => !role.archived).map((role) => role.key)).toEqual(expect.arrayContaining(["sales_manager", "event_captain"]));
    for (const role of ["sales_manager", "event_captain"]) {
      const given = await admin("PATCH", `/api/staff/${PERSON_ID}`, { role });
      expect(given.status, await given.clone().text()).toBe(200);
      expect((await given.json()).role).toBe(role);
    }
  });

  it("the matrix and scopes work for a custom role", async () => {
    await engineer("POST", "/api/roles", { key: "account_rep", label: "Account Rep", basedOn: "salesperson" });
    invalidatePolicy();
    setPolicyMatrix(await loadMatrix(db));
    const rep: Actor = { userId: PERSON_ID, role: "salesperson", roleKey: "account_rep" };
    // Copied cells: the Salesperson's built-in answers.
    expect(leadScope(rep)).toBe("own");
    expect(clientScope(rep)).toBe("own");
    expect(eventScope(rep)).toBe("own");
    expect(can(rep, "leads.create")).toBe(true);
    // The custom role's own cell decides, apart from Salesperson's.
    const { matrix } = (await (await admin("GET", "/api/permissions")).json()) as { matrix: Record<string, Record<string, string>> };
    const saved = await engineer("PUT", "/api/permissions", { matrix: { ...matrix, account_rep: { ...matrix.account_rep, leads: "none" } } });
    expect(saved.status).toBe(200);
    invalidatePolicy();
    setPolicyMatrix(await loadMatrix(db));
    expect(leadScope(rep)).toBe("none");
    expect(can(rep, "leads.create")).toBe(false);
    expect(can({ userId: PERSON_ID, role: "salesperson" }, "leads.create")).toBe(true);
    // Through the API: the custom role is refused Leads, Salesperson isn't.
    const asRep = signedInAs(rep);
    expect((await asRep("GET", "/api/leads")).status).toBe(403);
  });
});
