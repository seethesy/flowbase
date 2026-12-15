import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// Migration 0155 moves every Preparation event, its status history
// and a calendar view filtered on Prep to Closed. Its statements run against a
// scratch schema holding the three tables it touches (synthetic rows only), so
// the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0155_flow_692_preparation_to_closed.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);

describe("Preparation → Closed migration", () => {
  it("moves events, status history and calendar views from Preparation to Closed", async () => {
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema flow692_migration");
      await tx.unsafe("set local search_path to flow692_migration");
      await tx.unsafe("create table events (title text primary key, status text not null)");
      await tx.unsafe("create table event_status_history (n int primary key, from_status text, to_status text not null)");
      await tx.unsafe("create table calendar_views (n int primary key, filter jsonb not null)");
      await tx.unsafe(`insert into events values ('Sample prep', 'preparation'), ('Sample closed', 'closed'), ('Sample done', 'finished')`);
      await tx.unsafe(`insert into event_status_history values (1, 'closing', 'closed'), (2, 'closed', 'preparation'),
        (3, 'preparation', 'finished'), (4, null, 'preparation')`);
      await tx.unsafe(`insert into calendar_views values
        (1, '{"status":["preparation"],"layers":["tasks"]}'::jsonb),
        (2, '{"status":["confirmed","preparation","done"],"type":[]}'::jsonb),
        (3, '{"status":["pending"]}'::jsonb),
        (4, '{"layers":["kitchen"]}'::jsonb)`);
      for (const statement of statements) await tx.unsafe(statement);
      const events = await tx.unsafe("select title, status from events order by title");
      const history = await tx.unsafe("select n, from_status, to_status from event_status_history order by n");
      const views = await tx.unsafe("select n, filter from calendar_views order by n");
      await tx.unsafe("drop schema flow692_migration cascade");
      return { events, history, views };
    });
    expect(result.events.map((row) => [row.title, row.status])).toEqual([
      ["Sample closed", "closed"], ["Sample done", "finished"], ["Sample prep", "closed"],
    ]);
    expect(result.history.map((row) => [row.from_status, row.to_status])).toEqual([
      ["closing", "closed"], ["closed", "closed"], ["closed", "finished"], [null, "closed"],
    ]);
    const filters = result.views.map((row) => row.filter as { status?: string[] });
    expect(filters[0]).toEqual({ status: ["confirmed"], layers: ["tasks"] });
    expect([...filters[1].status!].sort()).toEqual(["confirmed", "done"]);
    expect(filters[2]).toEqual({ status: ["pending"] });
    expect(filters[3]).toEqual({ layers: ["kitchen"] });
  });
});
