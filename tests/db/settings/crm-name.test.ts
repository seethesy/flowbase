import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, inArray } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import type { RunWithDb } from "../../../worker/hono";
import { loadCrmName } from "../../../worker/records/settings/crm-name";
import type { RecentChange } from "../../../shared/recent-changes";
import { defaultCompanyProfile, type CompanyProfile } from "../../../shared/settings";
import type { Actor } from "../../../shared/access";

// The CRM name through the real routes and database: saved with the company
// profile, recorded in History, and read at once by the sign-in page and the
// invitation email.
const makeLink = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { admin: { generateLink: makeLink } } }) }));

if (!process.env.DATABASE_URL)
  throw new Error("DATABASE_URL must point to disposable CI Postgres.");
const connection = postgres(process.env.DATABASE_URL, { max: 1 });
const db = drizzle(connection, { schema });
const admin: Actor = { userId: "10960000-0000-4000-8000-000000000001", role: "admin" };
const withDb: RunWithDb = (_env, run) => run(db);
const app = createApp({ withDb, resolveActor: async () => admin, publishChanged: async () => {} });
const env = {
  ASSETS: { fetch },
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "publishable",
  SUPABASE_SECRET_KEY: "synthetic",
  APP_URL: "https://app.example",
  EMAIL_API_KEY: "synthetic",
  EMAIL_FROM: "Example <notices@example.com>",
} as unknown as Bindings;
const save = (company: Partial<CompanyProfile>) =>
  app.request("/api/settings/company", { method: "PUT", body: JSON.stringify(company), headers: { "Content-Type": "application/json" } }, env);
const publicName = async () => ((await (await app.request("/api/auth/config", {}, env)).json()) as { crmName?: string }).crmName;

const cleanUp = async () => {
  await db.delete(schema.settings).where(eq(schema.settings.key, "company"));
  await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityType, ["setting", "user"]));
  await db.delete(schema.users);
};
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await cleanUp();
  makeLink.mockReset();
  await db.insert(schema.users).values({ id: admin.userId, email: "crm-name-admin@example.com", name: "Name Admin", role: "admin", mobile: "2025550101", status: "active" });
});
afterAll(async () => { await cleanUp(); await connection.end(); });

it("starts a new database as Flowbase, and a saved name is public at once", async () => {
  expect(await publicName()).toBe("Flowbase");
  expect((await save({ ...defaultCompanyProfile, name: "Example Catering", crmName: "  Harbor CRM " })).status).toBe(200);
  expect(await loadCrmName(db)).toBe("Harbor CRM");
  expect(await publicName()).toBe("Harbor CRM");
});

it("records the change in History with who made it and when", async () => {
  await save({ ...defaultCompanyProfile, crmName: "Ace CRM" });
  const from = Date.now();
  await save({ ...defaultCompanyProfile, crmName: "Harbor CRM" });
  const [latest] = (await (await app.request("/api/settings/history", {}, env)).json()) as RecentChange[];
  expect(latest).toMatchObject({ subject: "Company profile", action: "changed", actorId: admin.userId, actorName: "Name Admin" });
  expect(latest.changes).toEqual({ crmName: { before: "Ace CRM", after: "Harbor CRM" } });
  // The database's own clock, so a little either side.
  expect(Math.abs(new Date(latest.at).getTime() - from)).toBeLessThan(60_000);
});

it("refuses an empty or too long name and keeps the saved one, also when a save leaves it out", async () => {
  await save({ ...defaultCompanyProfile, crmName: "Harbor CRM" });
  for (const crmName of ["", "   ", "H".repeat(41), "Harbor\r\nBcc: someone@example.com"])
    expect((await save({ ...defaultCompanyProfile, crmName })).status, JSON.stringify(crmName)).toBe(400);
  // JSON leaves an undefined value out, like a page loaded before the field existed.
  expect((await save({ ...defaultCompanyProfile, crmName: undefined, name: "Example Catering" })).status).toBe(200);
  expect(await loadCrmName(db)).toBe("Harbor CRM");
});

it("names the CRM in an invitation sent after the change, as the sender and in the text", async () => {
  await save({ ...defaultCompanyProfile, name: "Example Catering", crmName: "Harbor CRM" });
  makeLink.mockResolvedValue({ data: { properties: { action_link: "https://test.supabase.co/auth/v1/verify?token=synthetic" } }, error: null });
  const mail = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
  try {
    const response = await app.request("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: "crm-name-invited@example.com", role: "part_time_staff", mobile: "2025550102" }),
    }, env);
    expect(response.status, await response.clone().text()).toBe(201);
    const [, init] = mail.mock.calls.find(([url]) => url === "https://api.resend.com/emails")!;
    const sent = JSON.parse(String((init as RequestInit).body)) as { from: string; subject: string; text: string; html: string };
    expect(sent).toMatchObject({ from: "Harbor CRM <notices@example.com>", subject: "You're invited to Harbor CRM" });
    expect(sent.text).toContain("join Harbor CRM");
    expect(sent.html).toContain("join Harbor CRM");
    expect(JSON.stringify(sent)).not.toMatch(/flowbase|ace crm/i);
  } finally {
    mail.mockRestore();
  }
});
