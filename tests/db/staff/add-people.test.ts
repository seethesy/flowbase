import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import type { RunWithDb } from "../../../worker/hono";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";
import type { Role } from "../../../shared/access";
import type { StaffMember } from "../../../shared/staff";
import type { StaffAccess, User } from "../../../shared/users";

// Company Settings › Staff's Invite User and Create Staff, through their real
// routes and the database, by someone who may manage accounts and by people who may not.
const makeLink = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { admin: { generateLink: makeLink } } }) }));

if (!process.env.DATABASE_URL)
  throw new Error("DATABASE_URL must point to disposable CI Postgres.");
const connection = postgres(process.env.DATABASE_URL, { max: 1 });
const db = drizzle(connection, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const people = {
  admin: { id: "10980000-0000-4000-8000-000000000001", role: "admin" },
  manager: { id: "10980000-0000-4000-8000-000000000002", role: "sales_manager" },
  technical: { id: "10980000-0000-4000-8000-000000000003", role: "technical" },
} as const satisfies Record<string, { id: string; role: Role }>;
const env = {
  ASSETS: { fetch },
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "publishable",
  SUPABASE_SECRET_KEY: "synthetic",
  APP_URL: "https://app.example",
  EMAIL_API_KEY: "synthetic",
  EMAIL_FROM: "Example <notices@example.com>",
} as unknown as Bindings;
const call = (who: keyof typeof people, method: string, path: string, body?: unknown) =>
  createApp({ withDb, resolveActor: async () => ({ userId: people[who].id, role: people[who].role }), publishChanged: async () => {} })
    .request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
const listed = async () => (await (await call("admin", "GET", "/api/admin/users")).json()) as StaffAccess[];

const cleanUp = async () => {
  await db.delete(schema.auditLog).where(eq(schema.auditLog.entityType, "user"));
  await db.delete(schema.users);
};
const fetched = vi.spyOn(globalThis, "fetch");
const emails = () => fetched.mock.calls.filter(([url]) => url === "https://api.resend.com/emails");
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await cleanUp();
  invalidatePolicy();
  makeLink.mockReset().mockResolvedValue({ data: { properties: { action_link: "https://test.supabase.co/auth/v1/verify?token=synthetic" } }, error: null });
  fetched.mockReset().mockImplementation(async () => new Response("{}", { status: 200 }));
  await db.insert(schema.users).values(Object.entries(people).map(([name, { id, role }], i) => (
    { id, role, email: `${name}@add-people.example`, name: `Example ${name}`, mobile: `202555010${i}`, status: "active" as const })));
});
afterAll(async () => { fetched.mockRestore(); await cleanUp(); await connection.end(); });

describe("Invite User", () => {
  const input = { email: "invited@add-people.example", role: "staff", mobile: "2025550142" };

  it("an Admin's invite makes the profile, sends the email and is in the table", async () => {
    const response = await call("admin", "POST", "/api/admin/users", input);
    expect(response.status, await response.clone().text()).toBe(201);
    const invited = (await response.json()) as User;
    expect(invited).toMatchObject({ email: input.email, role: "staff", status: "pending" });
    expect(emails()).toHaveLength(1);
    // The newest first, so it opens the table's first page.
    expect((await listed())[0]).toMatchObject({ id: invited.id, hasAccount: true, status: "pending" });
  });

  it("is refused to everyone who can't manage accounts", async () => {
    for (const who of ["manager", "technical"] as const) expect((await call(who, "POST", "/api/admin/users", input)).status, who).toBe(403);
    expect(makeLink).not.toHaveBeenCalled();
    expect(await listed()).toHaveLength(3);
  });
});

describe("Create Staff", () => {
  const input = { name: "Robin Runner", mobile: "", positions: [] };

  it("an Admin's new person has no sign-in and no invite, and is in the table without a role", async () => {
    const response = await call("admin", "POST", "/api/staff", input);
    expect(response.status, await response.clone().text()).toBe(201);
    const made = (await response.json()) as StaffMember;
    expect(made).toMatchObject({ name: "Robin Runner", hasAccount: false, role: null, email: "" });
    expect(emails()).toEqual([]);
    expect((await listed())[0]).toMatchObject({ id: made.id, name: "Robin Runner", hasAccount: false, role: null, email: "", mobile: "" });
    // No access to change through the accounts' routes.
    expect((await call("admin", "POST", `/api/admin/users/${made.id}/deactivate`, {})).status).toBe(404);
    // Deleted from the directory, they leave the table too.
    await db.update(schema.users).set({ archivedAt: new Date() }).where(eq(schema.users.id, made.id));
    expect((await listed()).map((person) => person.id)).not.toContain(made.id);
  });

  it("is refused to everyone who can't manage accounts", async () => {
    for (const who of ["manager", "technical"] as const) expect((await call(who, "POST", "/api/staff", input)).status, who).toBe(403);
    expect(await listed()).toHaveLength(3);
  });
});
