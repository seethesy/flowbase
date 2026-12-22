import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// The migration that ends proposal approval. Its statements run against a
// scratch schema holding the four tables it touches (synthetic rows only), so
// the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0218_flow_991_close_proposal_approvals.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);

describe("Ending proposal approval", () => {
  it("closes every open proposal request, keeps the rest, and takes the retired choice out of the notifications", async () => {
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema proposal_approvals_migration");
      await tx.unsafe("set local search_path to proposal_approvals_migration");
      await tx.unsafe(`create table approval_requests (n int primary key, subject_type text not null, status text not null,
        decided_at timestamptz, updated_at timestamptz not null default now())`);
      await tx.unsafe("create table notifications (n int primary key, type text not null)");
      await tx.unsafe("create table notification_preferences (n int primary key, type text not null)");
      await tx.unsafe("create table settings (key text primary key, value jsonb not null)");
      await tx.unsafe(`insert into approval_requests (n, subject_type, status) values
        (1, 'proposal_version', 'pending'), (2, 'proposal_version', 'approved'), (3, 'order_list', 'pending'), (4, 'staff_proposal_bio', 'pending')`);
      await tx.unsafe("insert into notifications values (1, 'proposal_approved'), (2, 'task_due')");
      await tx.unsafe("insert into notification_preferences values (1, 'proposal_approved'), (2, 'task_due')");
      await tx.unsafe(`insert into settings values
        ('defaults', '{"urgentNotificationTypes":["task_due","proposal_approved"],"hideCompletedTasksAfterDays":7}'::jsonb),
        ('company', '{"name":"Sample"}'::jsonb)`);
      for (const statement of statements) await tx.unsafe(statement);
      const read = {
        requests: await tx.unsafe("select n, status, decided_at is not null as decided from approval_requests order by n"),
        notifications: await tx.unsafe("select type from notifications order by n"),
        preferences: await tx.unsafe("select type from notification_preferences order by n"),
        settings: await tx.unsafe("select key, value from settings order by key"),
      };
      await tx.unsafe("drop schema proposal_approvals_migration cascade");
      return read;
    });
    expect(result.requests.map((row) => [row.n, row.status, row.decided])).toEqual([
      [1, "withdrawn", true], [2, "approved", false], [3, "pending", false], [4, "pending", false],
    ]);
    expect(result.notifications.map((row) => row.type)).toEqual(["approval_decided", "task_due"]);
    expect(result.preferences.map((row) => row.type)).toEqual(["task_due"]);
    expect(result.settings.map((row) => row.value)).toEqual([
      { name: "Sample" }, { urgentNotificationTypes: ["task_due"], hideCompletedTasksAfterDays: 7 },
    ]);
  });
});
