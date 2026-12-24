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

// What is written about each person becomes their first Company note, "Staff
// notes", with its author, dates and earlier texts; blank text makes no note, and
// a deleted person's comes back with them. Synthetic people only.
it("moves the notes about staff into the notes store with their history", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `staff_notes_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-staff-notes-"));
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
    const store = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_staff_notes"));
    expect(store).toBeGreaterThan(0);
    const before = journal.entries.slice(0, store);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const [writer, editor] = ["e9930000-0000-4000-8000-0000000000a1", "e9930000-0000-4000-8000-0000000000a2"];
    const ids = {
      driver: "e9930000-0000-4000-8000-000000000001",
      unaudited: "e9930000-0000-4000-8000-000000000002",
      blank: "e9930000-0000-4000-8000-000000000003",
      deleted: "e9930000-0000-4000-8000-000000000004",
    };
    await client`insert into users (id, email, name, role, mobile, status) values
      (${writer}, 'writer@staff-notes.example', 'Wren Writer', 'admin', '555-0101', 'active'),
      (${editor}, 'editor@staff-notes.example', 'Eli Editor', 'admin', '555-0102', 'active')`;
    for (const [id, name, notes, archivedAt] of [
      [ids.driver, "Dana Driver", "Certified forklift driver", null], [ids.unaudited, "Uma Unaudited", "Side door key\nAsk about Fridays", null],
      [ids.blank, "Bo Blank", " \n ", null], [ids.deleted, "Del Deleted", "Kept with them", "2026-10-09T12:00:00Z"],
    ] as const)
      await client`insert into users (id, email, name, role, mobile, status, notes, created_by, updated_by, created_at, updated_at, archived_at)
        values (${id}, ${`${id}@staff-notes.example`}, ${name}, 'staff', '555-0103', 'active', ${notes}, ${writer}, ${editor}, '2026-10-01T12:00:00Z', '2026-10-08T12:00:00Z', ${archivedAt}::timestamptz)`;
    const audit = (id: string, by: string, at: string, changes: unknown) =>
      client!`insert into audit_log (entity_type, entity_id, action, created_by, created_at, changes)
        values ('user', ${id}, 'update', ${by}, ${at}::timestamptz, ${JSON.stringify(changes)}::text::jsonb)`;
    await audit(ids.driver, writer, "2026-10-02T12:00:00Z", { notes: { before: "", after: "Forklift course in May" } });
    await audit(ids.driver, editor, "2026-10-04T12:00:00Z", { notes: { before: "Forklift course in May", after: "Certified forklift driver" } });
    await audit(ids.driver, editor, "2026-10-08T12:00:00Z", { name: { before: "Dana", after: "Dana Driver" } });

    await migrate(db, { migrationsFolder: "drizzle" });

    const notes = await db.select().from(schema.notesDocs);
    expect(notes.map((note) => [note.title, note.staffId, note.space]).sort()).toEqual([
      ["Staff notes", ids.driver, "company"], ["Staff notes", ids.unaudited, "company"], ["Staff notes", ids.deleted, "company"],
    ].sort());
    const of = (id: string) => notes.find((note) => note.staffId === id)!;
    expect(of(ids.driver)).toMatchObject({ content: noteFromText("Certified forklift driver"), createdBy: writer, updatedBy: editor });
    expect([of(ids.driver).createdAt, of(ids.driver).updatedAt].map((date) => date.toISOString())).toEqual(["2026-10-02T12:00:00.000Z", "2026-10-04T12:00:00.000Z"]);
    expect(of(ids.unaudited)).toMatchObject({ content: noteFromText("Side door key\nAsk about Fridays"), createdBy: writer });

    const actor = { userId: writer, role: "admin" as const };
    const { rows } = await noteHistory(db, actor, of(ids.driver).id);
    expect(await Promise.all(rows.map(async (entry) =>
      [entry.kind, entry.actorName, (await noteVersion(db, actor, of(ids.driver).id, entry.id)).content]))).toEqual([
      ["edit", "Eli Editor", noteFromText("Certified forklift driver")], ["create", "Wren Writer", noteFromText("Forklift course in May")],
    ]);
    const listed = await listPlaceNotes(db, actor, { kind: "staff", key: ids.driver });
    expect(listed.company.notes.map((note) => note.title)).toEqual(["Staff notes"]);
    // The old column still holds the text.
    const [old] = await client<{ notes: string }[]>`select notes from users where id = ${ids.deleted}`;
    expect(old.notes).toBe("Kept with them");
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
