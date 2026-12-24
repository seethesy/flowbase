import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { backupRuns, ingestReceipts } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { BackupRun } from "../../../shared/backup-runs";
import { JobRegistry, runDueJobs } from "../../../worker/jobs/queue";
import { registerIngestProcessing } from "../../../worker/ingest/receipts";
import { BACKUP_RUN_RETENTION_DAYS, pruneBackupRuns } from "../../../worker/jobs/cleanup";

// The nightly backup job's reports: POST /api/ingest/backup-runs with
// its own token, stored in backup_runs, read by Admins only, kept 90 days.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
let actor: Actor = { userId: "6c1d2f3e-4b5a-4978-8a1b-2c3d4e5f6a7b", role: "software_engineer" };
const app = createApp({ withDb, resolveActor: async () => actor });
const env = { ASSETS: { fetch }, INGEST_TOKEN_BACKUP: "backup-token", INGEST_TOKEN_LEADS: "lead-token" };
const registry = registerIngestProcessing(new JobRegistry());
const DAY = 24 * 60 * 60 * 1000;

const run = (overrides: Partial<BackupRun> = {}): BackupRun => ({
  runId: "0b6f1c9e-2d3a-4c5b-9e8f-7a6b5c4d3e2f",
  startedAt: "2026-12-08T07:15:04Z",
  finishedAt: "2026-12-08T07:21:40Z",
  status: "passed",
  dumpBytes: 5_242_880,
  restore: "passed",
  tables: 128,
  expectedTables: 128,
  migrations: 146,
  expectedMigrations: 146,
  filesCopied: 3,
  filesFailed: 0,
  error: "",
  ...overrides,
});
const post = (body: unknown, token: string | null = "backup-token", e: object = env) =>
  app.request(
    "/api/ingest/backup-runs",
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    },
    e,
  );

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  actor = { userId: "6c1d2f3e-4b5a-4978-8a1b-2c3d4e5f6a7b", role: "software_engineer" };
  await db.execute(sql`truncate table backup_runs, ingest_receipts, jobs`);
});
afterAll(async () => {
  await client.end();
});

describe("backup-runs intake", () => {
  it("stores a run once, with its counts and result", async () => {
    expect((await post(run())).status).toBe(202);
    expect((await post(run())).status).toBe(200);
    await runDueJobs(db, registry);
    const rows = await db.select().from(backupRuns);
    expect(rows).toEqual([
      expect.objectContaining({
        runId: "0b6f1c9e-2d3a-4c5b-9e8f-7a6b5c4d3e2f",
        status: "passed",
        restore: "passed",
        dumpBytes: 5_242_880,
        tables: 128,
        migrations: 146,
        filesCopied: 3,
        finishedAt: new Date("2026-12-08T07:21:40Z"),
      }),
    ]);
  });

  it("stores a failed restore check with its reason", async () => {
    const failed = run({
      status: "failed",
      restore: "failed",
      migrations: 145,
      error: "restore check: 145 migrations restored, the commit has 146",
    });
    expect((await post(failed)).status).toBe(202);
    await runDueJobs(db, registry);
    expect(await db.select().from(backupRuns)).toEqual([
      expect.objectContaining({ status: "failed", restore: "failed", error: failed.error }),
    ]);
  });

  it("refuses every token but INGEST_TOKEN_BACKUP, and stores nothing", async () => {
    expect((await post(run(), "lead-token")).status).toBe(401);
    expect((await post(run(), "guessed")).status).toBe(401);
    expect((await post(run(), null)).status).toBe(401);
    // Without the Worker secret the source is closed.
    expect((await post(run(), "backup-token", { ASSETS: { fetch } })).status).toBe(401);
    expect(await db.select().from(ingestReceipts)).toEqual([]);
  });

  it("refuses an unknown body field or a missing count with 400", async () => {
    expect((await post({ ...run(), clientName: "Sample" })).status).toBe(400);
    const missing: Partial<BackupRun> = run();
    delete missing.dumpBytes;
    expect((await post(missing)).status).toBe(400);
    expect((await post(run({ restore: "maybe" as BackupRun["restore"] }))).status).toBe(400);
    expect(await db.select().from(ingestReceipts)).toEqual([]);
  });
});

describe("reading backup runs", () => {
  it("lists runs newest first for a Software Engineer, and refuses other roles", async () => {
    await post(run());
    await post(run({ runId: "1c7a2d0f-3e4b-4d6c-8f9a-8b7c6d5e4f3a", finishedAt: "2026-12-09T07:20:00Z" }));
    await runDueJobs(db, registry);
    const listed = await app.request("/api/admin/backup-runs", {}, env);
    expect(listed.status).toBe(200);
    expect((await listed.json()).map((row: { runId: string }) => row.runId)).toEqual([
      "1c7a2d0f-3e4b-4d6c-8f9a-8b7c6d5e4f3a",
      "0b6f1c9e-2d3a-4c5b-9e8f-7a6b5c4d3e2f",
    ]);
    for (const role of ["admin", "technical", "sales_manager", "salesperson"] as const) {
      actor = { userId: "6c1d2f3e-4b5a-4978-8a1b-2c3d4e5f6a7b", role };
      expect((await app.request("/api/admin/backup-runs", {}, env)).status).toBe(403);
    }
  });

  it(`keeps ${BACKUP_RUN_RETENTION_DAYS} days of runs`, async () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const at = (days: number) => new Date(now.getTime() - days * DAY);
    await db.insert(backupRuns).values([
      { runId: "2d8b3e1a-4f5c-4e7d-9a0b-9c8d7e6f5a4b", startedAt: at(91), finishedAt: at(91), status: "passed", restore: "passed" },
      { runId: "3e9c4f2b-5a6d-4f8e-8b1c-0d9e8f7a6b5c", startedAt: at(89), finishedAt: at(89), status: "passed", restore: "passed" },
    ]);
    expect(await pruneBackupRuns(db, now)).toBe(1);
    expect((await db.select().from(backupRuns)).map((row) => row.runId)).toEqual([
      "3e9c4f2b-5a6d-4f8e-8b1c-0d9e8f7a6b5c",
    ]);
  });
});
