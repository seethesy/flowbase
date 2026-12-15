import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// Migration 0168 moves Time text with no clock time in it into the
// role's new note, and keeps times in Time. Its statement runs against a
// scratch table shaped like event_staff_slots' two columns (invented text
// only), so the real, already-migrated table is untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0168_flow_773_time_text_to_note.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);

describe("Time text → position note migration", () => {
  it("moves notes out of Time and keeps clock times", async () => {
    const texts = ["float", "4PM–8:30PM", "3:30 pm", "10a–2p", "lead server", "1 more bartender needed", "7–10", "", "  set 2 tables  "];
    const rows = await client.begin(async (tx) => {
      await tx.unsafe("create schema flow773_migration");
      await tx.unsafe("set local search_path to flow773_migration");
      await tx.unsafe(`create table event_staff_slots (n int primary key, time_text text not null default '', note text not null default '')`);
      for (const [n, text] of texts.entries()) await tx.unsafe("insert into event_staff_slots (n, time_text) values ($1, $2)", [n, text]);
      // A role that already has a note keeps it, and its Time.
      await tx.unsafe(`insert into event_staff_slots values (100, 'float', 'lead server')`);
      for (const statement of statements) await tx.unsafe(statement);
      const result = await tx.unsafe("select n, time_text, note from event_staff_slots order by n");
      await tx.unsafe("drop schema flow773_migration cascade");
      return result;
    });
    expect(rows.map((row) => [row.time_text, row.note])).toEqual([
      ["", "float"],
      ["4PM–8:30PM", ""],
      ["3:30 pm", ""],
      ["10a–2p", ""],
      ["", "lead server"],
      ["", "1 more bartender needed"],
      ["7–10", ""],
      ["", ""],
      ["", "set 2 tables"],
      ["float", "lead server"],
    ]);
  });
});
