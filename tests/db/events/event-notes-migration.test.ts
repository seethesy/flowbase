import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Each event's Internal notes, Transportation and Guest allergies are
// copied into its one rich-text Notes; BEOs made before keep the transportation
// text; saved layouts and field settings lose the dropped fields. Synthetic rows only.
it("fills event notes from the three old fields and strips them from saved layouts", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `notes_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-notes-"));
  let client: ReturnType<typeof postgres> | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1 });
    const db = drizzle(client);
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const fill = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_flow_678_fill_event_notes"));
    expect(fill).toBeGreaterThan(0);
    const before = journal.entries.slice(0, fill);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const ids = {
      all: "d6780000-0000-4000-8000-000000000001",
      some: "d6780000-0000-4000-8000-000000000002",
      empty: "d6780000-0000-4000-8000-000000000003",
    };
    await client`insert into events (id, title, starts_at, internal_notes, transportation_notes, guest_restrictions) values
      (${ids.all}, 'All three', now(), ${"Gate code 4411\n\nCall on arrival"}, 'Two vans', 'Nut allergy'),
      (${ids.some}, 'Guests only', now(), '', '  ', 'Vegan x4'),
      (${ids.empty}, 'Nothing', now(), '', '', '')`;
    await client`insert into beos (event_id) values (${ids.all})`;
    await client`insert into ui_layout (page_key, layout) values ('events.detail', ${JSON.stringify({
      blocks: [{ id: "details", fields: ["title", "internalNotes", "guestCount"], sort: { field: "transportationNotes", dir: "asc" },
        columns: [{ key: "guestRestrictions" }, { key: "title" }], filters: [{ field: "internalNotes", op: "contains", value: "x" }] }],
    })}::jsonb)`;
    await client`insert into field_availability (record_type, unavailable) values ('event', ${JSON.stringify(["guestRestrictions", "dressCode"])}::jsonb)`;

    // The rest of the range these rows belong to: up to the migration that
    // splits the single record into leads and events, which has its own test.
    const split = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_lead_event_split"));
    expect(split).toBeGreaterThan(fill);
    const until = journal.entries.slice(0, split);
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: until }));
    for (const entry of until.slice(fill)) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const bold = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, marks: [{ type: "bold" }] }] });
    const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const notes = Object.fromEntries((await client<{ id: string; event_notes: unknown }[]>`select id, event_notes from events`)
      .map((row) => [row.id, row.event_notes]));
    expect(notes[ids.all]).toEqual({ type: "doc", content: [
      line("Gate code 4411"), { type: "paragraph" }, line("Call on arrival"),
      bold("Transportation"), line("Two vans"),
      bold("Guest allergies & dietary restrictions"), line("Nut allergy"),
    ] });
    // Blank fields add nothing, not even their heading.
    expect(notes[ids.some]).toEqual({ type: "doc", content: [bold("Guest allergies & dietary restrictions"), line("Vegan x4")] });
    expect(notes[ids.empty]).toBeNull();

    expect(await client`select transportation_notes from beos`).toEqual([{ transportation_notes: "Two vans" }]);
    const [layout] = await client<{ layout: { blocks: Record<string, unknown>[] } }[]>`select layout from ui_layout`;
    expect(layout.layout.blocks[0]).toEqual({ id: "details", fields: ["title", "guestCount"], columns: [{ key: "title" }], filters: [] });
    expect(await client`select unavailable from field_availability`).toEqual([{ unavailable: ["dressCode"] }]);
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
