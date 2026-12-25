import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import type { RunWithDb } from "../../../worker/hono";
import { runScheduledJobs } from "../../../worker/jobs/cron";
import { enqueueJob, JobRegistry } from "../../../worker/jobs/queue";
import type { Client } from "../../../shared/core-records";
import type { DeleteResult } from "../../../shared/deletions";
import { whileRefusing } from "../refused-write";

// What is logged, stored and sent when the database refuses a write: the code,
// the table and the constraint, and none of the record's values.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 2 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch }, HYPERDRIVE: { connectionString: "postgres://fixture" } } as unknown as Bindings;
const adminId = "f1360000-0000-4000-8000-000000000001";
// The client's invented name and email, which nothing below may repeat.
const NAME = "Marlowquince Alderlane";
const EMAIL = "marlowquince@alderlane.example";
const app = createApp({ withDb, resolveActor: async () => ({ userId: adminId, role: "admin" }) });
const call = async (method: string, path: string, body: unknown) => app.request(path,
  { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, { ASSETS: { fetch } });
const person = { name: NAME, kind: "person", contacts: [{ name: NAME, role: "primary_poc", email: EMAIL }] };
const refusesName = `name <> '${NAME}'`;

const tables = sql`truncate system_health, notifications, notification_preferences, deletions, audit_log, tasks, leads, client_contacts, clients, ingest_receipts, jobs, users cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
const lines: string[] = [];
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values([
    { id: adminId, email: "admin@errors.example", name: "Admin", mobile: "", role: "admin", status: "active", hasAccount: true },
    { email: "engineer@errors.example", name: "Engineer", mobile: "", role: "software_engineer", status: "active", hasAccount: true },
  ]);
  lines.length = 0;
  for (const level of ["log", "error", "warn"] as const)
    vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args.map(String).join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});
const logged = (event: string) => lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.event === event);
const expectNoValues = (text: string) => {
  for (const value of [NAME, "Marlowquince", EMAIL, "insert into", "update \""]) expect(text).not.toContain(value);
};

it("logs one line for a request that breaks a database rule, without the values it was about", async () => {
  const saved = await call("POST", "/api/clients", { ...person, name: "Juniper", contacts: [{ name: "Juniper", role: "primary_poc" }] });
  expect(saved.status).toBe(201);
  const created = (await saved.json()) as Client;
  const response = await whileRefusing(db, "clients", "fixture_refused_name", refusesName, () =>
    call("PUT", `/api/clients/${created.id}`, { ...person, updatedAt: created.updatedAt }));
  expect(response.status).toBe(400);
  const { error } = (await response.json()) as { error: { code: string; message: string; requestId: string } };
  expect(error).toMatchObject({ code: "INVALID_VALUE", message: "A value is not allowed." });
  expect(logged("api_error")).toEqual([{
    event: "api_error", requestId: error.requestId, code: "INVALID_VALUE", status: 400, method: "PUT", route: "/api/clients/:id",
    source: "database", error: "Database error 23514 (table clients, constraint fixture_refused_name)",
    dbCode: "23514", table: "clients", constraint: "fixture_refused_name",
  }]);
  expect(logged("api_request").at(-1)).toMatchObject({ route: "/api/clients/:id", status: 400 });
  expectNoValues(lines.join("\n"));
  expect(lines.join("\n")).not.toContain(created.id);
});

it("stores and logs only the description when a scheduled check and a job fail on the database, and in the notice", async () => {
  const [task] = await db.insert(schema.tasks).values({ title: NAME, dueAt: new Date(Date.now() - 60_000) }).returning();
  await db.insert(schema.taskAssignees).values({ taskId: task.id, userId: adminId });
  await enqueueJob(db, { type: "fixture.save", payload: {}, idempotencyKey: "fixture-save", runAt: new Date(Date.now() - 60_000) });
  const registry = new JobRegistry().register("fixture.save", async (_job, context) => {
    await context.db.insert(schema.clients).values({ name: NAME, kind: "person" });
  });
  await whileRefusing(db, "jobs", "fixture_no_due_tasks", "type <> 'event:task.due'", () =>
    whileRefusing(db, "clients", "fixture_refused_name", refusesName, () =>
      runScheduledJobs(env, registry, { withDb, maxAttempts: 1, scheduledTime: Date.UTC(2026, 11, 8, 15, 5) })));

  expect(logged("sweep_failed")).toEqual([{
    event: "sweep_failed", sweep: "tasks_due", source: "database", error: "Database error 23514 (table jobs, constraint fixture_no_due_tasks)",
    dbCode: "23514", table: "jobs", constraint: "fixture_no_due_tasks",
  }]);
  const said = "Database error 23514 (table clients, constraint fixture_refused_name)";
  expect(logged("job_failed")).toEqual([expect.objectContaining({ type: "fixture.save", attempt: 1, error: said, dbCode: "23514", table: "clients" })]);
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "fixture.save"));
  expect(job).toMatchObject({ status: "failed", lastError: said });
  const [notice] = await db.select().from(schema.notifications).where(eq(schema.notifications.title, "Background job failed: fixture.save"));
  expect(notice).toMatchObject({ type: "system_health", body: said });
  expectNoValues([lines.join("\n"), JSON.stringify(job), JSON.stringify(notice)].join("\n"));
  expect(lines.join("\n")).not.toContain(task.id);
});

it("tells staff in plain words why a bulk delete skipped a record, and logs what the database said", async () => {
  const created = (await (await call("POST", "/api/clients", person)).json()) as Client;
  const response = await whileRefusing(db, "clients", "fixture_no_archive", "archived_at is null", () =>
    call("POST", "/api/deletions/client", { ids: [created.id] }));
  expect(await response.json() as DeleteResult).toEqual({
    deleted: [], skipped: [{ id: created.id, name: NAME, reason: "wasn't deleted because something unexpected stopped it" }],
  });
  expect(logged("bulk_delete_skipped")).toEqual([expect.objectContaining({
    entityType: "client", entityId: created.id, dbCode: "23514", table: "clients", constraint: "fixture_no_archive",
  })]);
  expectNoValues(lines.join("\n"));
});
