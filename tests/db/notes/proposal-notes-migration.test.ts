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

// Each proposal's written notes become its first Company note, "Proposal
// notes", with their author, dates and earlier texts; blank ones make no note,
// and a deleted proposal's come back with it. Synthetic rows only.
it("moves proposal notes into the notes store with their history", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `proposal_notes_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-proposal-notes-"));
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
    const store = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_proposal_notes_text"));
    expect(store).toBeGreaterThan(0);
    const before = journal.entries.slice(0, store);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const [writer, editor] = ["e9920000-0000-4000-8000-0000000000a1", "e9920000-0000-4000-8000-0000000000a2"];
    const leadId = "e9920000-0000-4000-8000-0000000000b1";
    const ids = {
      saved: "e9920000-0000-4000-8000-000000000001",
      unaudited: "e9920000-0000-4000-8000-000000000002",
      blank: "e9920000-0000-4000-8000-000000000003",
      deleted: "e9920000-0000-4000-8000-000000000004",
    };
    await client`insert into users (id, email, name, role, mobile, status) values
      (${writer}, 'writer@proposal-notes.example', 'Wren Writer', 'admin', '555-0101', 'active'),
      (${editor}, 'editor@proposal-notes.example', 'Eli Editor', 'admin', '555-0102', 'active')`;
    await client`insert into leads (id, name, source, channel) values (${leadId}, 'Synthetic caller', 'Phone', 'manual')`;
    for (const [id, notes, archivedAt] of [
      [ids.saved, "Swap the soup\n\nAsk about chairs", null], [ids.unaudited, "Side door", null], [ids.blank, " \n ", null],
      [ids.deleted, "Kept with it", "2026-10-09T12:00:00Z"],
    ] as const)
      await client`insert into proposals (id, lead_id, title, notes, created_by, updated_by, created_at, updated_at, archived_at)
        values (${id}, ${leadId}, 'Synthetic dinner', ${notes}, ${writer}, ${editor}, '2026-10-01T12:00:00Z', '2026-10-08T12:00:00Z', ${archivedAt}::timestamptz)`;
    const audit = (id: string, by: string, at: string, action: string, changes: unknown) =>
      client!`insert into audit_log (entity_type, entity_id, action, created_by, created_at, changes)
        values ('proposal', ${id}, ${action}, ${by}, ${at}::timestamptz, ${JSON.stringify(changes)}::text::jsonb)`;
    await audit(ids.saved, writer, "2026-10-01T12:00:00Z", "create", { title: { before: null, after: "Synthetic dinner" }, notes: { before: null, after: "Swap the soup" } });
    await audit(ids.saved, editor, "2026-10-04T12:00:00Z", "update", { notes: { before: "Swap the soup", after: "Swap the soup\n\nAsk about chairs" } });
    await audit(ids.saved, editor, "2026-10-08T12:00:00Z", "update", { title: { before: "Synthetic", after: "Synthetic dinner" } });

    await migrate(db, { migrationsFolder: "drizzle" });

    const notes = await db.select().from(schema.notesDocs);
    expect(notes.map((note) => [note.title, note.proposalId, note.space]).sort()).toEqual([
      ["Proposal notes", ids.saved, "company"], ["Proposal notes", ids.unaudited, "company"], ["Proposal notes", ids.deleted, "company"],
    ].sort());
    const of = (id: string) => notes.find((note) => note.proposalId === id)!;
    expect(of(ids.saved)).toMatchObject({ content: noteFromText("Swap the soup\n\nAsk about chairs"), createdBy: writer, updatedBy: editor });
    expect([of(ids.saved).createdAt, of(ids.saved).updatedAt].map((date) => date.toISOString())).toEqual(["2026-10-01T12:00:00.000Z", "2026-10-04T12:00:00.000Z"]);
    expect(of(ids.unaudited)).toMatchObject({ content: noteFromText("Side door"), createdBy: writer });

    const actor = { userId: writer, role: "admin" as const };
    const { rows } = await noteHistory(db, actor, of(ids.saved).id);
    expect(await Promise.all(rows.map(async (entry) =>
      [entry.kind, entry.actorName, (await noteVersion(db, actor, of(ids.saved).id, entry.id)).content]))).toEqual([
      ["edit", "Eli Editor", noteFromText("Swap the soup\n\nAsk about chairs")], ["create", "Wren Writer", noteFromText("Swap the soup")],
    ]);
    const listed = await listPlaceNotes(db, actor, { kind: "proposal", key: ids.saved });
    expect(listed.company.notes.map((note) => note.title)).toEqual(["Proposal notes"]);
    // The old column still holds the text.
    const [old] = await client<{ notes: string }[]>`select notes from proposals where id = ${ids.deleted}`;
    expect(old.notes).toBe("Kept with it");
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
