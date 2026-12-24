import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// The migration that takes six notifications out of the settings. Its
// statements on stored choices run against a scratch schema holding the tables
// they touch (synthetic rows only), so the real, already-migrated tables are
// untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0252_flow_1082_notification_types.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  // The table changes are Drizzle's own; only the row changes run here.
  .filter((one) => /^(--.*\n)*(DELETE|UPDATE)/.test(one));

const removed = ["account_email_changed", "task_claimed", "offline_reminder", "pickup_assigned", "availability_conflict", "production_urgent"];

describe("Taking six notifications out of the settings", () => {
  it("deletes their saved choices and texting marks, keeps every other one and every sent notice, and sends a waiting urgent alert as an ordinary one", async () => {
    expect(statements).toHaveLength(3);
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema notification_types_migration");
      await tx.unsafe("set local search_path to notification_types_migration");
      await tx.unsafe("create table notifications (n int primary key, type text not null)");
      await tx.unsafe("create table notification_preferences (n int primary key, type text not null)");
      await tx.unsafe("create table settings (key text primary key, value jsonb not null)");
      await tx.unsafe("create table jobs (n int primary key, type text not null, status text not null)");
      for (const [n, type] of [...removed, "pickup_ready", "production_alert", "task_assigned"].entries()) {
        await tx.unsafe("insert into notifications values ($1, $2)", [n, type]);
        await tx.unsafe("insert into notification_preferences values ($1, $2)", [n, type]);
      }
      await tx.unsafe(`insert into settings values
        ('defaults', '{"urgentNotificationTypes":["staff_assigned","production_urgent","task_claimed"],"monthlySmsCap":50}'::jsonb),
        ('company', '{"name":"Sample"}'::jsonb)`);
      await tx.unsafe(`insert into jobs values (1, 'event:production.urgent_raised', 'pending'),
        (2, 'event:production.urgent_raised', 'succeeded'), (3, 'event:task.due', 'pending')`);
      for (const statement of statements) await tx.unsafe(statement);
      const read = {
        notifications: await tx.unsafe("select type from notifications order by n"),
        preferences: await tx.unsafe("select type from notification_preferences order by n"),
        settings: await tx.unsafe("select value from settings order by key"),
        jobs: await tx.unsafe("select type from jobs order by n"),
      };
      await tx.unsafe("drop schema notification_types_migration cascade");
      return read;
    });
    expect(result.preferences.map((row) => row.type)).toEqual(["pickup_ready", "production_alert", "task_assigned"]);
    expect(result.notifications.map((row) => row.type)).toEqual([...removed, "pickup_ready", "production_alert", "task_assigned"]);
    expect(result.settings.map((row) => row.value)).toEqual([{ name: "Sample" }, { urgentNotificationTypes: ["staff_assigned"], monthlySmsCap: 50 }]);
    expect(result.jobs.map((row) => row.type)).toEqual(["event:production.alert_raised", "event:production.urgent_raised", "event:task.due"]);
  });
});
