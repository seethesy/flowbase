import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import { isAdminRole, roles, setRoles, type Actor, type RoleInfo } from "../../../shared/access";
import type { ApprovalRequest } from "../../../shared/approvals";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { DeleteResult, PurgeResult } from "../../../shared/deletions";
import type { Lead } from "../../../shared/leads";
import { areas, levelsFor, setPolicyMatrix, type Matrix } from "../../../shared/role-permissions";
import { defaultBusinessDefaults, type BusinessSettings } from "../../../shared/settings";
import type { StaffMember } from "../../../shared/staff";
import type { User } from "../../../shared/users";
import { registerApprovalSubject, requestApproval } from "../../../worker/records/inventory/approvals";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";
import { invalidateSettings } from "../../../worker/records/settings/settings";
import { inviteUser, resolveUser } from "../../../worker/records/settings/users";

// The Software Engineer role on the real API and database: what it reaches, who
// may give it and take it away, and the script that gives it to the first person.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 4 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const people = {
  admin: "c1015000-0000-4000-8000-000000000001",
  engineer: "c1015000-0000-4000-8000-000000000002",
  second: "c1015000-0000-4000-8000-000000000003",
  casey: "c1015000-0000-4000-8000-000000000004",
  sam: "c1015000-0000-4000-8000-000000000005",
  tech: "c1015000-0000-4000-8000-000000000006",
};
const roleOf = {
  admin: "admin", engineer: "software_engineer", second: "software_engineer", casey: "staff", sam: "salesperson", tech: "technical",
} as const satisfies Record<keyof typeof people, Actor["role"]>;
type Who = keyof typeof people;
const actorOf = (who: Who): Actor => ({ userId: people[who], role: roleOf[who] });
const signedInAs = (actor: Actor) => {
  const app = createApp({ withDb, resolveActor: async () => actor, loadPolicy: true, isolateCaches: false });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const as = (who: Who) => signedInAs(actorOf(who));
const refusal = async (response: Response) => ((await response.json()) as { error: { code: string; message: string } }).error;
const accountOf = async (id: string) => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0];

const clear = sql`truncate table marketing_orders, approval_requests, deletions, notifications, sms_outbox, audit_log, event_salespeople, events, leads, client_contacts, clients, jobs, role_permissions, role_nav_hidden, users cascade`;
const addPerson = (who: Who, more: Partial<typeof schema.users.$inferInsert> = {}) =>
  db.insert(schema.users).values({
    id: people[who], email: `${who}@engineer.example`, name: `Synthetic ${who}`, role: roleOf[who], mobile: "2025550100", status: "active", ...more,
  });
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(clear);
  invalidatePolicy();
  setPolicyMatrix(null);
  setRoles(null);
  for (const who of Object.keys(people) as Who[]) if (who !== "second") await addPerson(who);
});
afterAll(async () => {
  await db.execute(clear);
  invalidatePolicy();
  setPolicyMatrix(null);
  setRoles(null);
  await client.end();
});

registerApprovalSubject("test_engineer_signoff", { approverRole: "sales_manager", onApproved: async () => {} });
registerApprovalSubject("test_engineer_admin", { approverRole: "admin", onApproved: async () => {} });

describe("what a Software Engineer reaches", () => {
  it("signs in with the role itself, not as the role it is based on", async () => {
    await db.update(schema.users).set({ authId: "c1015000-0000-4000-8000-0000000000aa" }).where(eq(schema.users.id, people.engineer));
    expect(await resolveUser(db, { sub: "c1015000-0000-4000-8000-0000000000aa", email: "engineer@engineer.example" }))
      .toEqual({ userId: people.engineer, role: "software_engineer" });
  });

  it("sees every client, lead and event an Admin sees", async () => {
    const owned = await as("sam").send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] }, 201);
    const event = await as("sam").send<FlowEvent>("POST", "/api/events", { title: "Fall gala", clientId: owned.id, date: "2026-11-14", startTime: "18:00" }, 201);
    const lead = await as("admin").send<Lead>("POST", "/api/leads", { source: "Phone", name: "Caller", email: "caller@engineer.example" }, 201);
    for (const [path, id] of [["/api/clients", owned.id], ["/api/events", event.id], ["/api/leads", lead.id]] as const) {
      const [mine, admins] = await Promise.all([as("engineer").send<{ id: string }[]>("GET", path), as("admin").send<{ id: string }[]>("GET", path)]);
      expect(mine.map((row) => row.id), path).toEqual(admins.map((row) => row.id));
      expect(mine.map((row) => row.id), path).toContain(id);
      expect((await as("engineer").call("GET", `${path}/${id}`)).status, path).toBe(200);
      expect((await as("casey").call("GET", `${path}/${id}`)).status, path).not.toBe(200);
    }
  });

  it("is asked for the approvals Admins are asked for, and decides whatever an Admin decides", async () => {
    const ask = (subjectType: string) => db.transaction((tx) =>
      requestApproval(tx, actorOf("sam"), { subjectType, subjectId: crypto.randomUUID(), summary: "Synthetic request", link: null }));
    const forAdmins = await ask("test_engineer_admin");
    const [asked] = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:approval.requested"));
    expect((asked.payload as { recipientIds: string[] }).recipientIds.sort()).toEqual([people.admin, people.engineer].sort());
    for (const id of [forAdmins, await ask("test_engineer_signoff")]) {
      expect((await as("engineer").send<ApprovalRequest[]>("GET", "/api/approvals")).map((row) => row.id)).toContain(id);
      // A request that is neither theirs nor theirs to decide isn't there for them.
      expect((await as("tech").call("POST", `/api/approvals/${id}/approve`, { comment: "" })).status).toBe(404);
      expect(await as("engineer").send<ApprovalRequest>("POST", `/api/approvals/${id}/approve`, { comment: "" }))
        .toMatchObject({ status: "approved", decidedBy: { id: people.engineer } });
    }
  });
});

describe("giving and taking the role", () => {
  it("an Admin can't give it: not in an invite, a role change or a removed role's move", async () => {
    const admin = as("admin");
    await expect(inviteUser(db, actorOf("admin"), { email: "new@engineer.example", role: "software_engineer", mobile: "2025550111" }))
      .rejects.toMatchObject({ status: 403, message: "Only a Software Engineer can give the Software Engineer role." });
    for (const who of ["admin", "tech"] as const)
      expect((await as(who).call("PATCH", `/api/staff/${people.casey}`, { role: "software_engineer" })).status, who).toBe(403);
    await as("engineer").send<RoleInfo>("POST", "/api/roles", { key: "event_captain", label: "Event Captain", basedOn: "staff" }, 201);
    try {
      await db.update(schema.users).set({ role: "event_captain" }).where(eq(schema.users.id, people.casey));
      expect((await admin.call("POST", "/api/roles/event_captain/reassign-and-archive", { targetRole: "software_engineer" })).status).toBe(403);
      expect((await accountOf(people.casey)).role).toBe("event_captain");
    } finally {
      await db.update(schema.users).set({ role: "staff" }).where(eq(schema.users.id, people.casey));
      for (const table of [schema.rolePermissions, schema.roleNavHidden]) await db.delete(table).where(eq(table.role, "event_captain"));
      await db.delete(schema.roleRecords).where(eq(schema.roleRecords.key, "event_captain"));
    }
    expect((await db.select().from(schema.users).where(eq(schema.users.role, "software_engineer"))).map((row) => row.id)).toEqual([people.engineer]);
  });

  it("an Admin can't take it away, or deactivate, revoke, reactivate, delete or restore the account", async () => {
    await addPerson("second");
    const admin = as("admin");
    const path = `/api/admin/users/${people.second}`;
    const unchanged = await accountOf(people.second);
    for (const who of ["admin", "tech"] as const)
      expect((await as(who).call("PATCH", `/api/staff/${people.second}`, { role: "staff" })).status, who).toBe(403);
    expect((await admin.call("POST", `${path}/deactivate`)).status).toBe(403);
    expect(await admin.send<DeleteResult>("POST", "/api/deletions/staff_member", { ids: [people.second] })).toEqual({
      deleted: [], skipped: [{ id: people.second, name: "Synthetic second", reason: "is a Software Engineer, whom only a Software Engineer can delete" }],
    });
    expect(await accountOf(people.second)).toEqual(unchanged);

    await db.update(schema.users).set({ status: "pending" }).where(eq(schema.users.id, people.second));
    expect((await admin.call("POST", `${path}/revoke`)).status).toBe(403);
    // Until the first sign-in, whoever holds the address gets the role.
    expect((await admin.call("PUT", `${path}/email`, { email: "admins-own@engineer.example" })).status).toBe(403);
    await db.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, people.second));
    expect((await admin.call("POST", `${path}/reactivate`)).status).toBe(403);
    await db.update(schema.users).set({ status: "active" }).where(eq(schema.users.id, people.second));

    await as("engineer").send<DeleteResult>("POST", "/api/deletions/staff_member", { ids: [people.second] });
    expect((await admin.call("POST", "/api/deletions/staff_member/restore", { ids: [people.second] })).status).toBe(403);
    expect((await admin.send<PurgeResult>("POST", "/api/deletions/staff_member/purge", { ids: [people.second] })).purged).toEqual([]);
    expect(await accountOf(people.second)).toMatchObject({ role: "software_engineer" });
  });

  it("a Software Engineer gives it, takes it away, and deactivates, reactivates, deletes and restores the account", async () => {
    const engineer = as("engineer");
    expect((await engineer.send<StaffMember>("PATCH", `/api/staff/${people.casey}`, { role: "software_engineer" })).role).toBe("software_engineer");
    expect((await engineer.send<StaffMember>("PATCH", `/api/staff/${people.casey}`, { role: "staff" })).role).toBe("staff");
    expect(await inviteUser(db, actorOf("engineer"), { email: "new@engineer.example", role: "software_engineer", mobile: "2025550111" }))
      .toMatchObject({ role: "software_engineer", status: "pending" });
    await addPerson("second");
    expect((await engineer.send<User>("POST", `/api/admin/users/${people.second}/deactivate`)).status).toBe("deactivated");
    expect((await engineer.send<User>("POST", `/api/admin/users/${people.second}/reactivate`)).status).toBe("active");
    expect((await engineer.send<DeleteResult>("POST", "/api/deletions/staff_member", { ids: [people.second] })).deleted).toEqual([people.second]);
    await engineer.send("POST", "/api/deletions/staff_member/restore", { ids: [people.second] });
    expect(await accountOf(people.second)).toMatchObject({ role: "software_engineer", status: "active", archivedAt: null });
  });

  it("an Admin still gives, takes and deactivates every other role", async () => {
    const admin = as("admin");
    for (const role of roles.filter((each) => each !== "software_engineer"))
      expect((await admin.send<StaffMember>("PATCH", `/api/staff/${people.casey}`, { role })).role).toBe(role);
    expect((await admin.send<User>("POST", `/api/admin/users/${people.casey}/deactivate`)).status).toBe("deactivated");
  });

  it("the last active Software Engineer keeps the role and the account", async () => {
    // Neither of these can stand in: one can't sign in, one hasn't yet.
    await addPerson("second", { status: "deactivated" });
    await inviteUser(db, actorOf("engineer"), { email: "new@engineer.example", role: "software_engineer", mobile: "2025550111" });
    // Someone who has the role but is not in this list of accounts asks, so
    // nothing is refused for being their own account.
    const other = signedInAs({ userId: people.admin, role: "software_engineer" });
    const taken = await other.call("PATCH", `/api/staff/${people.engineer}`, { role: "staff" });
    expect(taken.status).toBe(409);
    expect(await refusal(taken)).toMatchObject({
      code: "LAST_SOFTWARE_ENGINEER", message: "This is the last active Software Engineer. Give someone else the role first.",
    });
    expect((await other.call("POST", `/api/admin/users/${people.engineer}/deactivate`)).status).toBe(409);
    expect(await other.send<DeleteResult>("POST", "/api/deletions/staff_member", { ids: [people.engineer] }))
      .toMatchObject({ deleted: [], skipped: [{ id: people.engineer, reason: "This is the last active Software Engineer. Give someone else the role first." }] });
    expect(await accountOf(people.engineer)).toMatchObject({ role: "software_engineer", status: "active", archivedAt: null });
    // With a second active one, either goes; and of two leaving at once, one stays.
    await db.update(schema.users).set({ status: "active" }).where(eq(schema.users.id, people.second));
    const both = await Promise.all([people.engineer, people.second].map(async (id) => other.call("PATCH", `/api/staff/${id}`, { role: "staff" })));
    expect(both.map((response) => response.status).sort()).toEqual([200, 409]);
  });
});

describe("the role's permissions", () => {
  it("answers what Developer's pages read for a Software Engineer and for nobody else", async () => {
    const reads = ["/api/imports", "/api/imports/modules", "/api/app-usage/report", "/api/admin/system-status", "/api/admin/connections", "/api/admin/sms-outbox",
      "/api/admin/usage", "/api/admin/collector-health", "/api/admin/backup-runs", "/api/admin/jobs", "/api/admin/ingest-receipts"];
    for (const role of roles)
      for (const path of reads) {
        const response = await signedInAs({ userId: people.engineer, role }).call("GET", path);
        expect(response.status, `${role} ${path}: ${await response.clone().text()}`).toBe(role === "software_engineer" ? 200 : 403);
      }
  });

  it("lets only a Software Engineer change what Developer's pages change", async () => {
    const limits = { noLeadsGapHours: 24, failureThreshold: 2 };
    for (const who of ["admin", "tech"] as const) {
      expect((await as(who).call("PUT", "/api/admin/collector-health/bark", limits)).status, who).toBe(403);
      expect((await as(who).call("PUT", "/api/app-usage/collection", { enabled: false })).status, who).toBe(403);
    }
    expect((await as("engineer").call("PUT", "/api/admin/collector-health/bark", limits)).status).toBe(200);
    await db.delete(schema.collectorSites);
  });

  it("lets only a Software Engineer change the monthly text limit, and an Admin save every other default", async () => {
    await db.delete(schema.settings);
    const saved = defaultBusinessDefaults;
    const refused = await as("admin").call("PUT", "/api/settings/defaults", { ...saved, monthlySmsCap: saved.monthlySmsCap + 1 });
    expect(refused.status).toBe(403);
    expect((await as("admin").call("PUT", "/api/settings/defaults", { ...saved, idleCutoffMinutes: 7 })).status).toBe(200);
    expect((await as("engineer").call("PUT", "/api/settings/defaults", { ...saved, idleCutoffMinutes: 7, monthlySmsCap: 25 })).status).toBe(200);
    // What an Admin saves next has to leave the new limit as it is.
    expect((await as("admin").call("PUT", "/api/settings/defaults", { ...saved, idleCutoffMinutes: 9 })).status).toBe(403);
    expect((await as("admin").call("PUT", "/api/settings/defaults", { ...saved, idleCutoffMinutes: 9, monthlySmsCap: 25 })).status).toBe(200);
    const { defaults } = await as("admin").send<BusinessSettings>("GET", "/api/settings");
    expect(defaults).toMatchObject({ idleCutoffMinutes: 9, monthlySmsCap: 25 });
    await db.delete(schema.settings);
    invalidateSettings();
  });

  it("no role's sidebar list holds Developer's keys", async () => {
    const { hidden } = await as("engineer").send<{ hidden: Record<string, string[]> }>("GET", "/api/permissions/navigation");
    for (const key of ["developer", "developer.connections", "company-settings.connections"]) {
      const refused = await as("engineer").call("PUT", "/api/permissions/navigation", { hidden: { ...hidden, staff: [key] } });
      expect(refused.status, key).toBe(400);
      expect((await refusal(refused)).message).toBe(`There is no heading or tab "${key}".`);
    }
  });

  it("no saved level reaches another role, and a Software Engineer's own can't be lowered", async () => {
    const engineer = as("engineer");
    const { matrix, roles: stored } = await engineer.send<{ matrix: Matrix; roles: RoleInfo[] }>("GET", "/api/permissions");
    expect(stored.at(-1)).toMatchObject({ key: "software_engineer", label: "Software Engineer", builtIn: true });
    const lowered = await engineer.call("PUT", "/api/permissions", {
      matrix: { ...matrix, software_engineer: { ...matrix.software_engineer, leads: "read" } },
    });
    expect(lowered.status).toBe(400);
    expect((await refusal(lowered)).message).toMatch(/^Software Engineer always has Write/);
    // Every area at its highest for Technical, and an area nobody defined.
    const raised = Object.fromEntries(areas.map((area) => [area.key, levelsFor(area).at(-1)]));
    await engineer.send("PUT", "/api/permissions", { matrix: { ...matrix, technical: raised } });
    expect((await engineer.call("PUT", "/api/permissions", { matrix: { ...matrix, technical: { ...matrix.technical, developer: "write" } } })).status).toBe(400);
    expect((await as("tech").call("GET", "/api/app-usage/report")).status).toBe(403);
  });

  it("can't be renamed, removed, rebased or used as another role's base", async () => {
    const { call } = as("engineer");
    expect((await call("PATCH", "/api/roles/software_engineer", { label: "Developer" })).status).toBe(400);
    expect((await call("PATCH", "/api/roles/software_engineer", { basedOn: "staff" })).status).toBe(400);
    expect((await call("POST", "/api/roles/software_engineer/archive")).status).toBe(400);
    expect((await call("POST", "/api/roles/software_engineer/reassign-and-archive", { targetRole: "staff" })).status).toBe(400);
    expect((await call("POST", "/api/roles", { key: "deputy", label: "Deputy", basedOn: "software_engineer" })).status).toBe(400);
    expect((await call("POST", "/api/roles", { key: "software_engineer", label: "Copy", basedOn: "staff" })).status).not.toBe(201);
    const [row] = await db.select().from(schema.roleRecords).where(eq(schema.roleRecords.key, "software_engineer"));
    expect(row).toMatchObject({ label: "Software Engineer", builtIn: true, basedOn: "admin", archivedAt: null });
    expect(isAdminRole(row.key)).toBe(true);
  });
});

describe("scripts/bootstrap-software-engineer.mjs", () => {
  const run = async (more: Record<string, string | undefined>) => {
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, ["scripts/bootstrap-software-engineer.mjs"], {
        env: { ...process.env, DATABASE_URL: url, FLOWBASE_ENGINEER_EMAIL: undefined, ...more } as NodeJS.ProcessEnv,
      });
      return { code: 0, stdout: stdout.trim(), stderr };
    } catch (error) {
      const failed = error as { code: number; stdout: string; stderr: string };
      return { code: failed.code, stdout: failed.stdout.trim(), stderr: failed.stderr };
    }
  };
  const everyone = async () => (await db.select({ id: schema.users.id, role: schema.users.role }).from(schema.users)).sort((a, b) => a.id.localeCompare(b.id));

  it("gives the role to the account with that address, whatever its capitals, and to no one else", async () => {
    const before = await everyone();
    expect(await run({ FLOWBASE_ENGINEER_EMAIL: "Casey@Engineer.example" })).toMatchObject({ code: 0, stdout: "1 account updated" });
    expect(await everyone()).toEqual(before.map((row) => (row.id === people.casey ? { ...row, role: "software_engineer" } : row)));
  });

  it("changes nothing when no account has the address, or it can't sign in", async () => {
    await db.update(schema.users).set({ archivedAt: new Date() }).where(eq(schema.users.id, people.tech));
    const before = await everyone();
    for (const email of ["nobody@engineer.example", "tech@engineer.example"])
      expect(await run({ FLOWBASE_ENGINEER_EMAIL: email })).toMatchObject({ code: 0, stdout: "No account has that address. Nothing was changed." });
    const missing = await run({});
    expect(missing.code).not.toBe(0);
    expect(missing.stderr).toContain("Set DATABASE_URL and FLOWBASE_ENGINEER_EMAIL in your shell.");
    expect(await everyone()).toEqual(before);
  }, 30_000);
});
