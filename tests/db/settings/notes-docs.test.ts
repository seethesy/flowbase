import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import { emptyLayout, type LayoutDoc, type LayoutDocV6 } from "../../../shared/layout";
import { noteFromText, type NoteDoc, type PlaceNotes } from "../../../shared/notes";
import type { VersionContent, VersionEntry } from "../../../shared/version-history";

// Notes docs through the real API and database: per-note edit
// roles enforced on every write, static notes converted on read, the stale-save
// refusal, live-edit saves keeping docs in step, and at most one pinned doc.
// Synthetic people and text only. (The two spaces and the notes of events and
// leads: tests/db/notes/.)

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const as = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { id: userId, call, send };
};
const admin = as("c3550000-0000-4000-8000-000000000001", "admin");
const marketer = as("c3550000-0000-4000-8000-000000000002", "marketing");
const staff = as("c3550000-0000-4000-8000-000000000003", "staff");
// Two of the roles a new doc is editable by.
const manager = as("c3550000-0000-4000-8000-000000000004", "sales_manager");
const technical = as("c3550000-0000-4000-8000-000000000005", "technical");

const page = "marketing.socials";
// A version 6 page with a loose Note element: PUT and reads convert it to a
// Note organizer that keeps the block id, so its doc stays keyed to note-1.
const withNote = (over: Partial<Extract<LayoutDoc["blocks"][number], { kind: "text" }>> = {}): LayoutDocV6 => ({
  ...emptyLayout(),
  version: 6,
  blocks: [{ kind: "text", id: "note-1", variant: "note", text: "Post on Fridays", x: 0, y: 0, w: 1, h: 1, ...over }],
});
const body = (value: string) => noteFromText(value);
// A Company note from a Notes tab, and the tab's Company list.
const newNote = (who: ReturnType<typeof as>, title: string) =>
  who.send<NoteDoc>("POST", "/api/notes", { title, space: "company", place: { kind: "page", key: "documents" } }, 201);
const listed = async (who: ReturnType<typeof as>) => (await who.send<PlaceNotes>("GET", "/api/notes/places/page/documents")).company.notes;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table notes_docs, ui_layout, audit_log cascade`);
});
afterAll(async () => {
  await db.execute(sql`truncate table notes_docs, ui_layout, audit_log cascade`);
  await client.end();
});

describe("notes docs", () => {
  it("gives a Note placed in live edit its doc, editable by the roles the Admin picked", async () => {
    await admin.send("PUT", `/api/layout/${page}`, withNote({ noteTitle: "Socials plan", editRoles: ["marketing"] }));
    const doc = await marketer.send<NoteDoc>("POST", "/api/notes/source", { pageKey: page, itemId: "note-1" });
    expect(doc).toMatchObject({ title: "Socials plan", editRoles: ["marketing"], canEdit: true, source: `${page}:note-1` });
    const saved = await marketer.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("Post on Thursdays"), updatedAt: doc.updatedAt });
    expect(JSON.stringify(saved.content)).toContain("Post on Thursdays");
    // Staff reads it but may not write it.
    const read = await staff.send<NoteDoc>("GET", `/api/notes/${doc.id}`);
    expect(read.canEdit).toBe(false);
    expect((await staff.call("PUT", `/api/notes/${doc.id}`, { content: body("Mine"), updatedAt: saved.updatedAt })).status).toBe(403);
    expect((await staff.call("PATCH", `/api/notes/${doc.id}`, { title: "Mine" })).status).toBe(403);
    expect((await staff.call("POST", `/api/notes/${doc.id}/archive`)).status).toBe(403);
    // Admin always may.
    expect((await admin.call("PATCH", `/api/notes/${doc.id}`, { title: "Socials" })).status).toBe(200);
  });

  it("converts a static note on read, Admin-only until changed", async () => {
    await db.insert(schema.uiLayout).values({ pageKey: page, layout: withNote() });
    const doc = await staff.send<NoteDoc>("POST", "/api/notes/source", { pageKey: page, itemId: "note-1" });
    expect(doc).toMatchObject({ title: "Note", editRoles: ["admin"], canEdit: false });
    expect(JSON.stringify(doc.content)).toContain("Post on Fridays");
    // A second read returns the same doc.
    expect((await admin.send<NoteDoc>("POST", "/api/notes/source", { pageKey: page, itemId: "note-1" })).id).toBe(doc.id);
    const saved = await admin.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("Post daily"), updatedAt: doc.updatedAt });
    expect(saved.canEdit).toBe(true);
    expect((await admin.call("POST", "/api/notes/source", { pageKey: page, itemId: "missing" })).status).toBe(404);
  });

  it("refuses a stale save unless the person overwrites", async () => {
    const doc = await newNote(admin, "Weekly");
    const first = await manager.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("First"), updatedAt: doc.updatedAt });
    const stale = await technical.call("PUT", `/api/notes/${doc.id}`, { content: body("Second"), updatedAt: doc.updatedAt });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { code: string } }).error.code).toBe("STALE");
    const forced = await technical.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("Second"), updatedAt: doc.updatedAt, force: true });
    expect(JSON.stringify(forced.content)).toContain("Second");
    expect(Date.parse(forced.updatedAt)).toBeGreaterThanOrEqual(Date.parse(first.updatedAt));
  });

  it("keeps the docs in step with live edit: settings, delete and restore", async () => {
    await admin.send("PUT", `/api/layout/${page}`, withNote());
    const [row] = await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.source, `${page}:note-1`));
    expect(row).toMatchObject({ title: "Note", editRoles: ["admin"], archivedAt: null });
    await admin.send("PUT", `/api/layout/${page}`, withNote({ noteTitle: "Plan", editRoles: null }));
    const [renamed] = await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.id, row.id));
    expect(renamed).toMatchObject({ title: "Plan", editRoles: null });
    const deleted = { at: new Date().toISOString(), by: "c3550000-0000-4000-8000-000000000001", name: "Admin" };
    await admin.send("PUT", `/api/layout/${page}`, withNote({ deleted }));
    expect((await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.id, row.id)))[0].archivedAt).not.toBeNull();
    await admin.send("PUT", `/api/layout/${page}`, withNote());
    expect((await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.id, row.id)))[0].archivedAt).toBeNull();
  });

  it("lists every doc pinned first and keeps one pinned", async () => {
    const alpha = await newNote(admin, "Alpha");
    const beta = await newNote(marketer, "Beta");
    // A new doc: Admin, Technical and Sales Manager edit it,
    // so its author in Marketing reads it until an Admin adds Marketing.
    expect(beta).toMatchObject({ editRoles: ["admin", "technical", "sales_manager"], canEdit: false });
    expect((await marketer.call("PUT", `/api/notes/${beta.id}`, { content: body("Mine"), updatedAt: beta.updatedAt, force: true })).status).toBe(403);
    await admin.send("POST", `/api/notes/${beta.id}/pin`);
    expect((await staff.send<NoteDoc>("GET", "/api/notes/pinned")).id).toBe(beta.id);
    await admin.send("POST", `/api/notes/${alpha.id}/pin`);
    const list = await listed(staff);
    expect(list.map((note) => [note.title, note.pinned])).toEqual([["Alpha", true], ["Beta", false]]);
    expect((await staff.send<NoteDoc>("GET", "/api/notes/pinned")).id).toBe(alpha.id);
    // The database refuses a second pinned doc.
    await expect(db.update(schema.notesDocs).set({ pinned: true }).where(eq(schema.notesDocs.id, beta.id))).rejects.toThrow();
    // Deleting unpins; Undo restores.
    await admin.send("POST", `/api/notes/${alpha.id}/archive`);
    expect(await staff.send("GET", "/api/notes/pinned")).toBeNull();
    await admin.send("POST", `/api/notes/${alpha.id}/restore`);
    expect((await listed(staff)).map((note) => note.title)).toEqual(["Alpha", "Beta"]);
  });

  it("lets only the doc's editors pin and unpin it", async () => {
    const doc = await newNote(admin, "Gamma");
    expect((await staff.call("POST", `/api/notes/${doc.id}/pin`)).status).toBe(403);
    expect(await staff.send("GET", "/api/notes/pinned")).toBeNull();
    expect((await manager.send<NoteDoc>("POST", `/api/notes/${doc.id}/pin`)).pinned).toBe(true);
    expect((await staff.call("POST", `/api/notes/${doc.id}/unpin`)).status).toBe(403);
    expect((await staff.send<NoteDoc>("GET", "/api/notes/pinned")).id).toBe(doc.id);
    expect((await manager.send<NoteDoc>("POST", `/api/notes/${doc.id}/unpin`)).pinned).toBe(false);
    expect(await staff.send("GET", "/api/notes/pinned")).toBeNull();
  });
});

// Note History: saved versions grouped into sittings, read from the
// audit rows every save already writes; View and Restore.
describe("note history", () => {
  const history = (who: ReturnType<typeof as>, id: string, cursor?: string) =>
    who.send<VersionEntry[]>("GET", `/api/notes/${id}/history${cursor ? `?cursor=${cursor}` : ""}`);
  const text = (content: unknown) => JSON.stringify(content);

  it("groups one person's autosaves into one entry and another person's into the next", async () => {
    let doc = await newNote(admin, "Weekly");
    for (const value of ["One", "One two", "One two three"])
      doc = await manager.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body(value), updatedAt: doc.updatedAt });
    doc = await technical.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("Four"), updatedAt: doc.updatedAt });
    const entries = await history(staff, doc.id);
    expect(entries.map((entry) => [entry.kind, entry.actorId, entry.saves])).toEqual([
      ["edit", technical.id, 1],
      ["edit", manager.id, 3],
      ["create", admin.id, 1],
    ]);
    // A sitting's version is its final text.
    const version = await staff.send<VersionContent>("GET", `/api/notes/${doc.id}/versions/${entries[1].id}`);
    expect(text(version.content)).toContain("One two three");
    // A rename and a pin change no text, so the history stays as it was and no
    // version is theirs.
    await admin.send("PATCH", `/api/notes/${doc.id}`, { title: "Weekly plan" });
    await admin.send("POST", `/api/notes/${doc.id}/pin`);
    expect(await history(staff, doc.id)).toEqual(entries);
    const saved = new Set(entries.map((entry) => entry.id));
    const audited = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, doc.id));
    const rename = audited.find((row) => "title" in row.changes && row.action === "update")!;
    expect(saved.has(rename.id)).toBe(false);
    expect((await staff.call("GET", `/api/notes/${doc.id}/versions/${rename.id}`)).status).toBe(404);
  });

  it("restores an older version as a new save, which can itself be undone", async () => {
    let doc = await newNote(admin, "Bar");
    doc = await manager.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("Old rules"), updatedAt: doc.updatedAt });
    doc = await technical.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("New rules"), updatedAt: doc.updatedAt });
    const [newer, older] = await history(staff, doc.id);
    const restored = await manager.send<NoteDoc>("POST", `/api/notes/${doc.id}/versions/${older.id}/restore`, { updatedAt: doc.updatedAt });
    expect(text(restored.content)).toContain("Old rules");
    const [entry] = await history(staff, doc.id);
    expect(entry).toMatchObject({ kind: "restore", actorId: manager.id, restoredFrom: older.to });
    // Restoring the newer entry brings its text back.
    const back = await manager.send<NoteDoc>("POST", `/api/notes/${doc.id}/versions/${newer.id}/restore`, { updatedAt: restored.updatedAt });
    expect(text(back.content)).toContain("New rules");
    // A restore from an older version follows the stale-save rule.
    const stale = await technical.call("POST", `/api/notes/${doc.id}/versions/${older.id}/restore`, { updatedAt: restored.updatedAt });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { code: string } }).error.code).toBe("STALE");
    const forced = await technical.send<NoteDoc>("POST", `/api/notes/${doc.id}/versions/${older.id}/restore`, { updatedAt: restored.updatedAt, force: true });
    expect(text(forced.content)).toContain("Old rules");
  });

  it("shows History and View to a reader but refuses their Restore", async () => {
    let doc = await newNote(admin, "Kitchen");
    doc = await admin.send<NoteDoc>("PUT", `/api/notes/${doc.id}`, { content: body("Clean as you go"), updatedAt: doc.updatedAt });
    const [entry] = await history(staff, doc.id);
    expect((await staff.send<VersionContent>("GET", `/api/notes/${doc.id}/versions/${entry.id}`)).id).toBe(entry.id);
    expect((await staff.call("POST", `/api/notes/${doc.id}/versions/${entry.id}/restore`, { updatedAt: doc.updatedAt })).status).toBe(403);
    // A version of another note is not this note's.
    const other = await newNote(admin, "Other");
    expect((await admin.call("GET", `/api/notes/${other.id}/versions/${entry.id}`)).status).toBe(404);
  });

  it("reads versions saved before History existed, 20 entries a page", async () => {
    const doc = await newNote(admin, "Archive");
    // 25 saves an hour apart, as the audit log already holds them.
    const start = Date.parse("2026-11-01T14:00:00.000Z");
    await db.insert(schema.auditLog).values(Array.from({ length: 25 }, (_, index) => ({
      entityType: "notes_doc", entityId: doc.id, action: "update" as const,
      changes: { content: { before: body(`Text ${index}`), after: body(`Text ${index + 1}`) } },
      createdBy: manager.id, createdAt: new Date(start + index * 60 * 60_000),
    })));
    const response = await staff.call("GET", `/api/notes/${doc.id}/history`);
    const first = (await response.json()) as VersionEntry[];
    expect(first).toHaveLength(20);
    expect(response.headers.get("X-Has-More")).toBe("true");
    // The newest is the create (now); then the November saves, newest first.
    expect(first[0].kind).toBe("create");
    expect(text((await staff.send<VersionContent>("GET", `/api/notes/${doc.id}/versions/${first[1].id}`)).content)).toContain("Text 25");
    const rest = await history(staff, doc.id, response.headers.get("X-Next-Cursor")!);
    expect(rest).toHaveLength(6);
    expect(new Set([...first, ...rest].map((entry) => entry.id)).size).toBe(26);
    expect(rest.at(-1)!.from).toBe(new Date(start).toISOString());
    expect((await staff.call("GET", `/api/notes/${doc.id}/history?cursor=not-a-cursor`)).status).toBe(400);
  });
});
