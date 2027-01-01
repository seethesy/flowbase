import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import { setRoles, type Actor } from "../../../shared/access";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { recentChangeLines, type RecentChange } from "../../../shared/recent-changes";
import { writeAudit } from "../../../worker/audit/log";
import { invalidatePolicy, reassignAndArchiveRole, createRole } from "../../../worker/records/settings/permissions";
import { recentChanges } from "../../../worker/records/settings/recent-changes";
import { changeUser, changeUserEmail, inviteUser, resolveUser } from "../../../worker/records/settings/users";
import { updateStaffMember } from "../../../worker/records/staff/staff";

// Company Settings › History's Recent changes: accounts beside settings and
// lists, who may read them, and the search and pages over the whole list.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);

const person = (n: number, role: string, name: string) => ({
  id: `11390000-0000-4000-8000-00000000000${n}`, role, name, email: `${name.split(" ")[0].toLowerCase()}@recent.example`, mobile: `202555110${n}`,
});
const avery = person(1, "admin", "Avery Admin");
const sam = person(2, "sales_manager", "Sam Seller");
const casey = person(3, "staff", "Casey Cook");
const admin: Actor = { userId: avery.id, role: "admin" };
const call = (who: { id: string; role: string }, method: string, path: string, body?: unknown) =>
  createApp({ withDb, resolveActor: async () => ({ userId: who.id, role: who.role }) as Actor, loadPolicy: true, isolateCaches: false })
    .request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      { ASSETS: { fetch } } as Bindings);
const entries = async (filter: Parameters<typeof recentChanges>[2] = {}) => (await recentChanges(db, admin, filter)).rows;
const seen = (rows: RecentChange[]) => rows.map((row) => [row.action, row.subject, row.actorName]);

const clear = sql`truncate table role_permissions, role_nav_hidden, audit_log, deletions, settings, users cascade`;
const reset = async () => {
  // Only its own: the other files read the lists the migrations fill.
  await db.delete(schema.listValues).where(sql`label ~ '^Synthetic [0-9]+$'`);
  await db.delete(schema.roleRecords).where(sql`key = 'line_cook'`);
  invalidatePolicy();
  setPolicyMatrix(null);
  setRoles(null);
};
beforeAll(() => migrate(db, { migrationsFolder: "drizzle" }));
beforeEach(async () => {
  await db.execute(clear);
  await db.insert(schema.users).values([avery, sam, casey].map((each) => ({ ...each, status: "active" as const })));
  await reset();
});
afterAll(async () => {
  await db.execute(clear);
  await reset();
  await client.end();
});

it("lists an invitation, sending it again, revoking it and the first sign-in, one entry each, without a link or token", async () => {
  const input = { email: "dana@gmail.com", role: "staff", mobile: "2025550101" };
  const dana = await inviteUser(db, admin, input);
  expect((await entries())[0].changes.role).toEqual({ before: null, after: "Staff" });
  await changeUser(db, admin, dana.id, "resend");
  await changeUser(db, admin, dana.id, "revoke");
  await inviteUser(db, admin, input);
  expect((await entries()).map((entry) => entry.action)).toEqual(["invited", "invitation_revoked", "invitation_resent", "invited"]);

  const identity = { sub: "11390000-0000-4000-8000-0000000000aa", email: input.email, name: "Dana Reyes" };
  let told = 0;
  await resolveUser(db, identity, () => told++);
  await resolveUser(db, identity, () => told++);
  expect(told).toBe(1);
  const rows = await entries();
  expect(seen(rows)).toEqual([
    ["signed_in", "Staff: Dana Reyes", "Dana Reyes"],
    ["invited", "Staff: Dana Reyes", "Avery Admin"],
    ["invitation_revoked", "Staff: Dana Reyes", "Avery Admin"],
    ["invitation_resent", "Staff: Dana Reyes", "Avery Admin"],
    ["invited", "Staff: Dana Reyes", "Avery Admin"],
  ]);
  const stored = JSON.stringify(await db.select().from(schema.auditLog));
  expect(stored).not.toMatch(/https?:|token|password/i);
});

it("lists deactivating and reactivating someone, and a role or email change with the old and new value", async () => {
  await changeUser(db, admin, casey.id, "deactivate");
  await changeUser(db, admin, casey.id, "reactivate");
  await updateStaffMember(db, admin, casey.id, { role: "sales_manager" });
  await changeUserEmail(db, admin, casey.id, "casey@gmail.com");
  const rows = await entries();
  expect(seen(rows)).toEqual([
    ["changed", "Staff: Casey Cook", "Avery Admin"],
    ["changed", "Staff: Casey Cook", "Avery Admin"],
    ["reactivated", "Staff: Casey Cook", "Avery Admin"],
    ["deactivated", "Staff: Casey Cook", "Avery Admin"],
  ]);
  expect(rows.map(recentChangeLines)).toEqual([["Email: casey@recent.example → casey@gmail.com"], ["Role: Staff → Sales Manager"], [], []]);
});

it("lists the new role of everyone moved off a role that was removed", async () => {
  await createRole(db, admin, { key: "line_cook", label: "Line Cook", basedOn: "kitchen_staff" });
  await db.update(schema.users).set({ role: "line_cook" }).where(sql`id in (${sam.id}, ${casey.id})`);
  await reassignAndArchiveRole(db, admin, "line_cook", "staff");
  const rows = await entries({ kind: "accounts" });
  expect(rows.map((row) => row.subject).sort()).toEqual(["Staff: Casey Cook", "Staff: Sam Seller"]);
  for (const row of rows) expect(recentChangeLines(row)).toEqual(["Role: Line Cook → Staff"]);
});

it("filters by kind, and searches and pages through the whole list by what changed and who changed it", async () => {
  await changeUser(db, admin, casey.id, "deactivate");
  await changeUser(db, { userId: sam.id, role: "admin" }, casey.id, "reactivate");
  const values = await db.insert(schema.listValues).values(Array.from({ length: 120 }, (_, i) =>
    ({ listKey: "event_type" as const, label: `Synthetic ${i}`, sortOrder: i }))).returning();
  // Newer than the two above.
  await db.insert(schema.auditLog).values(values.map((value, i) => ({ entityType: "list_value", entityId: value.id, action: "create" as const,
    changes: { label: { before: null, after: value.label } }, createdBy: avery.id, createdAt: new Date(Date.now() + 1000 * (i + 1)) })));

  const first = await recentChanges(db, admin, {}, { limit: 50 });
  expect(first.rows.every((row) => row.kind === "lists")).toBe(true);
  const all = [...first.rows];
  for (let cursor = first.next; cursor;) {
    const page = await recentChanges(db, admin, {}, { limit: 50, cursor });
    all.push(...page.rows);
    cursor = page.next;
  }
  expect(new Set(all.map((row) => row.id)).size).toBe(122);

  expect((await entries({ kind: "accounts" })).map((row) => row.action)).toEqual(["reactivated", "deactivated"]);
  expect(await entries({ kind: "settings" })).toEqual([]);
  expect((await entries({ search: "casey c" })).map((row) => row.action)).toEqual(["reactivated", "deactivated"]);
  expect((await entries({ search: "sam sell" })).map((row) => row.action)).toEqual(["reactivated"]);
  expect((await entries({ search: "event types: synthetic 7" })).length).toBe(11);
});

it("gives nobody without access to Settings and Users an entry, and leaves out what the reader may not see of a person", async () => {
  await updateStaffMember(db, admin, casey.id, { mobile: "2025550199", address: "1 Synthetic Way", name: "Casey Baker" });
  await updateStaffMember(db, admin, casey.id, { mobile: "2025550198" });
  await writeAudit(db, admin, { entityType: "user", entityId: casey.id, action: "update", before: { notes: "" }, after: { notes: "Prefers mornings" } });
  expect((await call(sam, "GET", "/api/settings/history")).status).toBe(403);

  await call({ ...avery, role: "software_engineer" }, "PUT", "/api/permissions", { matrix: { ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, settings_users: "write", contacts: "none" } } });
  const response = await call(sam, "GET", "/api/settings/history");
  expect(response.status).toBe(200);
  const rows = (await response.json()) as RecentChange[];
  // The changes of a mobile number or a note alone are left out altogether.
  expect(rows.map((row) => Object.keys(row.changes))).toEqual([["name"]]);
  expect(JSON.stringify(rows)).not.toMatch(/2025550|Synthetic Way|mornings/);
  const full = await (await call(avery, "GET", "/api/settings/history")).text();
  expect(full).toContain("1 Synthetic Way");
});

it("keeps naming someone deleted for good, as what changed and as who changed it", async () => {
  await updateStaffMember(db, { userId: sam.id, role: "admin" }, casey.id, { name: "Casey Baker" });
  for (const path of ["/api/deletions/staff_member", "/api/deletions/staff_member/purge"])
    expect((await call(avery, "POST", path, { ids: [sam.id] })).status).toBe(200);
  expect(await db.select().from(schema.users).where(sql`id = ${sam.id}`)).toEqual([]);
  const rows = await entries({ search: "sam seller" });
  expect(seen(rows)).toEqual([
    ["deleted_permanently", "Staff: Sam Seller", "Avery Admin"],
    ["deleted", "Staff: Sam Seller", "Avery Admin"],
    ["changed", "Staff: Casey Baker", "Sam Seller"],
  ]);
});
