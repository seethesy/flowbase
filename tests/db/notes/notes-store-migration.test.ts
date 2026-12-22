import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { noteHistory, noteVersion } from "../../../worker/records/notes/notes-docs";
import { getKitchenEventMenu } from "../../../worker/records/kitchen/kitchen-overview";
import { noteFromText } from "../../../shared/notes";

// Each event's notes become its first Company note, "Event notes", with their
// author and saved versions; each lead's become its "Lead notes"; what held no
// text makes no note, and the old columns keep theirs. Synthetic rows only.
it("moves event and lead notes into the notes store with their history", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `notes_store_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-notes-store-"));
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
    const store = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_notes_store"));
    expect(store).toBeGreaterThan(0);
    const before = journal.entries.slice(0, store);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const [writer, editor] = ["d9340000-0000-4000-8000-0000000000a1", "d9340000-0000-4000-8000-0000000000a2"];
    const events = {
      saved: "d9340000-0000-4000-8000-000000000001",
      older: "d9340000-0000-4000-8000-000000000002",
      unaudited: "d9340000-0000-4000-8000-000000000003",
      blank: "d9340000-0000-4000-8000-000000000004",
      none: "d9340000-0000-4000-8000-000000000005",
    };
    const leads = { noted: "d9340000-0000-4000-8000-0000000000b1", bare: "d9340000-0000-4000-8000-0000000000b2" };
    const text = (value: string) => JSON.stringify(noteFromText(value));
    await client`insert into users (id, email, name, role, mobile, status) values
      (${writer}, 'writer@notes-store.example', 'Wren Writer', 'admin', '555-0101', 'active'),
      (${editor}, 'editor@notes-store.example', 'Eli Editor', 'admin', '555-0102', 'active')`;
    for (const [id, notes] of [
      [events.saved, text("Gate code 4412")], [events.older, text("Two vans")], [events.unaudited, text("Side door")],
      [events.blank, JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })], [events.none, null],
    ] as const)
      await client`insert into events (id, title, starts_at, created_at, created_by, event_notes)
        values (${id}, 'Synthetic event', now(), '2026-10-01T12:00:00Z', ${writer}, ${notes}::text::jsonb)`;
    const audit = (id: string, by: string, at: string, changes: unknown) =>
      client!`insert into audit_log (entity_type, entity_id, action, created_by, created_at, changes)
        values ('event', ${id}, 'update', ${by}, ${at}::timestamptz, ${JSON.stringify(changes)}::text::jsonb)`;
    await audit(events.saved, writer, "2026-10-02T12:00:00Z", { eventNotes: { before: null, after: noteFromText("Gate code 4411") } });
    await audit(events.saved, editor, "2026-10-03T12:00:00Z", { guestCount: { before: 10, after: 20 } });
    await audit(events.saved, editor, "2026-10-04T12:00:00Z", {
      eventNotes: { before: noteFromText("Gate code 4411"), after: noteFromText("Gate code 4412") },
      notesRestoredFrom: { before: null, after: "2026-10-01T09:00:00.000Z" },
    });
    // Its text is older than its first audited change.
    await audit(events.older, editor, "2026-10-05T12:00:00Z", { eventNotes: { before: noteFromText("One van"), after: noteFromText("Two vans") } });
    await client`insert into leads (id, name, source, channel, created_by, created_at, notes) values
      (${leads.noted}, 'Synthetic caller', 'Phone', 'manual', ${writer}, '2026-10-01T12:00:00Z', ${text("Wants a taco bar")}::text::jsonb),
      (${leads.bare}, 'Synthetic caller', 'Phone', 'manual', ${writer}, '2026-10-01T12:00:00Z', null)`;

    await migrate(db, { migrationsFolder: "drizzle" });

    const notes = await db.select().from(schema.notesDocs);
    expect(notes.map((note) => [note.title, note.eventId ?? note.leadId, note.space]).sort()).toEqual([
      ["Event notes", events.saved, "company"], ["Event notes", events.older, "company"], ["Event notes", events.unaudited, "company"],
      ["Lead notes", leads.noted, "company"],
    ].sort());
    const of = (id: string) => notes.find((note) => note.eventId === id || note.leadId === id)!;
    expect(of(events.saved)).toMatchObject({ content: noteFromText("Gate code 4412"), createdBy: writer, updatedBy: editor });
    expect(of(events.saved).updatedAt.toISOString()).toBe("2026-10-04T12:00:00.000Z");
    expect(of(leads.noted)).toMatchObject({ content: noteFromText("Wants a taco bar"), createdBy: writer });

    const actor = { userId: writer, role: "admin" as const };
    const history = async (id: string) => {
      const { rows } = await noteHistory(db, actor, of(id).id);
      return Promise.all(rows.map(async (entry) => [entry.kind, entry.actorName, (await noteVersion(db, actor, of(id).id, entry.id)).content]));
    };
    expect(await history(events.saved)).toEqual([
      ["restore", "Eli Editor", noteFromText("Gate code 4412")], ["create", "Wren Writer", noteFromText("Gate code 4411")],
    ]);
    expect(await history(events.older)).toEqual([
      ["edit", "Eli Editor", noteFromText("Two vans")], ["create", "Wren Writer", noteFromText("One van")],
    ]);
    expect(await history(events.unaudited)).toEqual([["create", "Wren Writer", noteFromText("Side door")]]);
    expect(await history(leads.noted)).toEqual([["create", "Wren Writer", noteFromText("Wants a taco bar")]]);

    // The kitchen event menu shows the same text; the old column still holds it.
    expect((await getKitchenEventMenu(db, actor, events.saved)).eventNotes).toEqual(noteFromText("Gate code 4412"));
    expect((await getKitchenEventMenu(db, actor, events.none)).eventNotes).toBeNull();
    const [old] = await client<{ event_notes: unknown }[]>`select event_notes from events where id = ${events.saved}`;
    expect(old.event_notes).toEqual(noteFromText("Gate code 4412"));
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
