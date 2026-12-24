import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { listPlaceNotes, noteHistory, noteVersion } from "../../../worker/records/notes/notes-docs";
import { noteFromText } from "../../../shared/notes";

// The plain notes of tasks, influencers, clients, vendors, rentals and the
// Marketing tabs become each one's first Company note, signed and dated by
// whoever wrote the text; blank ones make no note, a deleted record's come
// with it, and the old columns keep what they held. Synthetic rows only.
it("moves the plain notes of tasks, influencers, clients, vendors, items and Marketing tabs into the notes store", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `record_notes_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-record-notes-"));
  let client: ReturnType<typeof postgres> | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1 });
    const db = drizzle(client, { schema });
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const store = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_record_notes_text"));
    expect(store).toBeGreaterThan(0);
    const before = journal.entries.slice(0, store);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const [writer, editor] = ["e1073000-0000-4000-8000-0000000000a1", "e1073000-0000-4000-8000-0000000000a2"];
    const ids = {
      task: "e1073000-0000-4000-8000-000000000001",
      unaudited: "e1073000-0000-4000-8000-000000000002",
      blank: "e1073000-0000-4000-8000-000000000003",
      deleted: "e1073000-0000-4000-8000-000000000004",
      influencer: "e1073000-0000-4000-8000-000000000011",
      quiet: "e1073000-0000-4000-8000-000000000012",
      client: "e1073000-0000-4000-8000-000000000021",
      vendor: "e1073000-0000-4000-8000-000000000031",
      item: "e1073000-0000-4000-8000-000000000041",
    };
    const made = "2026-10-01T12:00:00Z";
    await client`insert into users (id, email, name, role, mobile, status) values
      (${writer}, 'writer@record-notes.example', 'Wren Writer', 'admin', '555-0101', 'active'),
      (${editor}, 'editor@record-notes.example', 'Eli Editor', 'admin', '555-0102', 'active')`;
    for (const [id, notes, archivedAt] of [
      [ids.task, "Call the venue Friday\n\nAsk for Dana", null], [ids.unaudited, "Side door", null], [ids.blank, " \n ", null],
      [ids.deleted, "Kept with it", "2026-10-09T12:00:00Z"],
    ] as const)
      await client`insert into tasks (id, title, notes, created_by, updated_by, created_at, updated_at, archived_at)
        values (${id}, 'Synthetic task', ${notes}, ${writer}, ${editor}, ${made}::timestamptz, '2026-10-08T12:00:00Z', ${archivedAt}::timestamptz)`;
    await client`insert into influencers (id, name, notes, created_by, created_at) values
      (${ids.influencer}, 'Synthetic Sunny Eats', 'Met at the market', ${writer}, ${made}::timestamptz),
      (${ids.quiet}, 'Synthetic Quiet Creator', '', ${writer}, ${made}::timestamptz)`;
    await client`insert into clients (id, name, kind, notes, created_by, created_at)
      values (${ids.client}, 'Juniper & Co.', 'organization', 'Prefers email', ${writer}, ${made}::timestamptz)`;
    await client`insert into vendors (id, name, type, notes, created_by, created_at)
      values (${ids.vendor}, 'Synthetic Produce Co', 'food_distributor', 'Ask for the cold truck', ${writer}, ${made}::timestamptz)`;
    await client`insert into master_inventory_items (id, kind, name) values (${ids.item}, 'rental', 'Synthetic sash')`;
    await client`insert into inventory_rental_details (item_id, notes, created_by, created_at)
      values (${ids.item}, 'Stack in tens', ${writer}, ${made}::timestamptz)`;
    await client`insert into area_notes (key, body, created_by, updated_by, created_at, updated_at) values
      ('marketing.events', 'Popcorn at every movie night', ${writer}, ${editor}, ${made}::timestamptz, '2026-10-06T12:00:00Z'),
      ('marketing.seo', '   ', ${writer}, ${writer}, ${made}::timestamptz, ${made}::timestamptz)`;
    const audit = (entity: string, id: string, by: string, at: string, action: string, changes: unknown) =>
      client!`insert into audit_log (entity_type, entity_id, action, created_by, created_at, changes)
        values (${entity}, ${id}, ${action}, ${by}, ${at}::timestamptz, ${JSON.stringify(changes)}::text::jsonb)`;
    // The task's notes were written at its creation and rewritten later; a later save changed something else.
    await audit("task", ids.task, writer, made, "create", { title: { before: null, after: "Synthetic task" }, notes: { before: null, after: "Call the venue" } });
    await audit("task", ids.task, editor, "2026-10-04T12:00:00Z", "update", { notes: { before: "Call the venue", after: "Call the venue Friday\n\nAsk for Dana" } });
    await audit("task", ids.task, writer, "2026-10-08T12:00:00Z", "update", { title: { before: "Synthetic", after: "Synthetic task" } });
    // A rental's notes are audited inside its rental details.
    await audit("inventory_item", ids.item, editor, "2026-10-05T12:00:00Z", "update", { rental: { before: { notes: "" }, after: { notes: "Stack in tens" } } });

    await migrate(db, { migrationsFolder: "drizzle" });

    const notes = await db.select().from(schema.notesDocs);
    const placed = (note: (typeof notes)[number]) =>
      note.taskId ?? note.influencerId ?? note.clientId ?? note.vendorId ?? note.itemId ?? note.tab;
    expect(notes.map((note) => [note.title, placed(note), note.space, note.source]).sort()).toEqual([
      ["Task notes", ids.task, "company", `task:${ids.task}`],
      ["Task notes", ids.unaudited, "company", `task:${ids.unaudited}`],
      ["Task notes", ids.deleted, "company", `task:${ids.deleted}`],
      ["Influencer notes", ids.influencer, "company", `influencer:${ids.influencer}`],
      ["Client notes", ids.client, "company", `client:${ids.client}`],
      ["Vendor notes", ids.vendor, "company", `vendor:${ids.vendor}`],
      ["Item notes", ids.item, "company", `item:${ids.item}`],
      ["Tab notes", "marketing.events", "company", "tab:marketing.events"],
    ].sort());
    // Each note sits in one place only.
    for (const note of notes)
      expect([note.taskId, note.influencerId, note.clientId, note.vendorId, note.itemId, note.tab, note.eventId, note.leadId, note.proposalId, note.page].filter((value) => value !== null)).toHaveLength(1);
    const of = (source: string) => notes.find((note) => note.source === source)!;
    const signed = (source: string) => {
      const note = of(source);
      return [note.createdBy, note.updatedBy, note.createdAt.toISOString(), note.updatedAt.toISOString()];
    };
    // Signed and dated by the save that wrote the text, else by the record's creation; a tab's by its last save.
    expect(of(`task:${ids.task}`).content).toEqual(noteFromText("Call the venue Friday\n\nAsk for Dana"));
    expect(signed(`task:${ids.task}`)).toEqual([editor, editor, "2026-10-04T12:00:00.000Z", "2026-10-04T12:00:00.000Z"]);
    expect(of(`task:${ids.unaudited}`).content).toEqual(noteFromText("Side door"));
    expect(signed(`task:${ids.unaudited}`)).toEqual([writer, writer, "2026-10-01T12:00:00.000Z", "2026-10-01T12:00:00.000Z"]);
    expect(of(`influencer:${ids.influencer}`).content).toEqual(noteFromText("Met at the market"));
    expect(of(`client:${ids.client}`).content).toEqual(noteFromText("Prefers email"));
    expect(of(`vendor:${ids.vendor}`).content).toEqual(noteFromText("Ask for the cold truck"));
    expect(of(`item:${ids.item}`).content).toEqual(noteFromText("Stack in tens"));
    expect(signed(`item:${ids.item}`)).toEqual([editor, editor, "2026-10-05T12:00:00.000Z", "2026-10-05T12:00:00.000Z"]);
    expect(of("tab:marketing.events").content).toEqual(noteFromText("Popcorn at every movie night"));
    expect(signed("tab:marketing.events")).toEqual([editor, editor, "2026-10-06T12:00:00.000Z", "2026-10-06T12:00:00.000Z"]);

    // Each has the History entry that made it, and shows in its place's card.
    const actor = { userId: writer, role: "admin" as const };
    const task = of(`task:${ids.task}`);
    const { rows } = await noteHistory(db, actor, task.id);
    expect(await Promise.all(rows.map(async (entry) => [entry.kind, entry.actorName, (await noteVersion(db, actor, task.id, entry.id)).content]))).toEqual([
      ["create", "Eli Editor", noteFromText("Call the venue Friday\n\nAsk for Dana")],
    ]);
    for (const place of [
      { kind: "task", key: ids.task }, { kind: "influencer", key: ids.influencer }, { kind: "client", key: ids.client },
      { kind: "vendor", key: ids.vendor }, { kind: "item", key: ids.item }, { kind: "tab", key: "marketing.events" },
    ] as const) {
      const listed = await listPlaceNotes(db, actor, place);
      expect([place.kind, listed.company.count, listed.personal.count, listed.canAdd]).toEqual([place.kind, 1, 0, true]);
    }
    for (const place of [{ kind: "influencer", key: ids.quiet }, { kind: "tab", key: "marketing.seo" }] as const)
      expect((await listPlaceNotes(db, actor, place)).company.count).toBe(0);

    // The old columns still hold the text.
    const [old] = await client<{ notes: string }[]>`select notes from tasks where id = ${ids.deleted}`;
    expect(old.notes).toBe("Kept with it");
    expect((await client<{ body: string }[]>`select body from area_notes where key = 'marketing.events'`)[0].body).toBe("Popcorn at every movie night");
    expect((await client<{ notes: string }[]>`select notes from inventory_rental_details where item_id = ${ids.item}`)[0].notes).toBe("Stack in tens");
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
