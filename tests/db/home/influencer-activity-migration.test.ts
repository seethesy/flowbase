import { readdirSync, readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import postgres from "postgres";

// The migration that gives an influencer's activity the event of each tag. Its row
// changes run against a scratch schema holding the two tables they touch (invented
// rows only), so the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(`drizzle/${readdirSync("drizzle").find((name) => name.endsWith("_influencer_activity_event.sql"))}`, "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  // The table changes are Drizzle's own; only the row changes run here.
  .filter((one) => /^(--.*\n)*UPDATE/.test(one));

const id = (n: number) => `a1770000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [sunny, river] = [id(1), id(2)], [mara, adam] = [id(3), id(4)];
// The moments tags were saved at, to the microsecond.
const at = (n: number) => `2026-11-0${n} 15:00:00.12345${n}+00`;

it("gives an entry the event of the tag saved with it, a removed tag's too, and takes the event's name from its text", async () => {
  expect(statements).toHaveLength(2);
  const rows = await client.begin(async (tx) => {
    await tx.unsafe("create schema influencer_activity_event");
    await tx.unsafe("set local search_path to influencer_activity_event");
    await tx.unsafe("create table event_influencers (event_id uuid not null, influencer_id uuid not null, created_at timestamptz not null, created_by uuid, archived_at timestamptz)");
    await tx.unsafe("create table influencer_activity (n int primary key, influencer_id uuid not null, kind text not null, summary text not null, created_at timestamptz not null, created_by uuid, event_id uuid)");
    for (const [event, influencer, moment, by, removed] of [
      [id(11), sunny, at(1), mara, null],
      [id(12), sunny, at(2), mara, at(9)],
      [id(13), sunny, at(3), null, null],
      // Saved for another influencer or by another person.
      [id(14), river, at(4), mara, null],
      [id(15), sunny, at(5), adam, null],
    ] as const)
      await tx.unsafe("insert into event_influencers values ($1, $2, $3, $4, $5)", [event, influencer, moment, by, removed]);
    for (const [n, kind, summary, by] of [
      [1, "event", "Tagged on Invented gala", mara],
      [2, "event", "Tagged on Invented brunch", mara],
      [3, "event", "Tagged on Invented tasting", null],
      [4, "event", "Tagged on Invented picnic", mara],
      [5, "event", "Tagged on Invented parade", mara],
    ] as const)
      await tx.unsafe("insert into influencer_activity values ($1, $2, $3, $4, $5, $6)", [n, sunny, kind, summary, at(n), by]);
    await tx.unsafe("insert into influencer_activity values (6, $1, 'email', 'Email drafted from Invitation', $2, $3)", [sunny, at(1), mara]);
    for (const statement of statements) await tx.unsafe(statement);
    const read = await tx.unsafe("select event_id, summary from influencer_activity order by n");
    await tx.unsafe("drop schema influencer_activity_event cascade");
    return read;
  });
  expect(rows.map((row) => [row.event_id, row.summary])).toEqual([
    [id(11), "Tagged on an event"],
    [id(12), "Tagged on an event"],
    [id(13), "Tagged on an event"],
    [null, "Tagged on an event"],
    [null, "Tagged on an event"],
    [null, "Email drafted from Invitation"],
  ]);
});
