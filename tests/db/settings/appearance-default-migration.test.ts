import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// The migration that makes Match my device the starting Appearance. Its
// statements run against a scratch schema holding a users table shaped as it
// was (synthetic rows only), so the real, already-migrated table is untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0248_flow_1011_match_device_default.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);

describe("Match my device as the starting Appearance", () => {
  it("moves everyone on Light to Match my device once, keeps Dark, and starts new people on Match my device", async () => {
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema appearance_default_migration");
      await tx.unsafe("set local search_path to appearance_default_migration");
      await tx.unsafe(`create table users (n int primary key, appearance text default 'light' not null,
        updated_at timestamptz not null default '2026-01-05T12:00:00Z',
        constraint users_appearance_check check (appearance in ('light', 'dark', 'system')))`);
      await tx.unsafe("insert into users (n, appearance) values (1, 'light'), (2, 'dark'), (3, 'system')");
      await tx.unsafe("insert into users (n) values (4)");
      for (const statement of statements) await tx.unsafe(statement);
      const moved = await tx.unsafe("select n, appearance, updated_at from users order by n");
      // A person added afterwards has made no choice.
      await tx.unsafe("insert into users (n) values (5)");
      // Light picked afterwards is a choice: running the move again is the only thing that would undo it.
      await tx.unsafe("update users set appearance = 'light' where n = 1");
      const after = await tx.unsafe("select n, appearance from users order by n");
      await tx.unsafe("drop schema appearance_default_migration cascade");
      return { moved, after };
    });
    expect(result.moved.map((row) => [row.n, row.appearance])).toEqual([[1, "system"], [2, "dark"], [3, "system"], [4, "system"]]);
    // The move is not an edit of the person: updated_at stays, so an open staff edit doesn't go stale.
    for (const row of result.moved) expect(new Date(row.updated_at).toISOString()).toBe("2026-01-05T12:00:00.000Z");
    expect(result.after.map((row) => [row.n, row.appearance])).toEqual([[1, "light"], [2, "dark"], [3, "system"], [4, "system"], [5, "system"]]);
  });
});
