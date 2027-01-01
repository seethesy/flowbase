import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { HistoryEntry } from "../../../shared/audit";
import type { UploadTicket } from "../../../shared/attachments";
import { ANNOTATED_GROUP } from "../../../shared/beo";
import { eventAlbumId, GENERAL_ALBUM } from "../../../shared/content";
import type { EventActivity } from "../../../shared/event-activity";
import type { FileEntry } from "../../../shared/file-history";
import { recentChangeLines, type RecentChange } from "../../../shared/recent-changes";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { writeFileHistory } from "../../../worker/attachments/file-history";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";
import { recentChanges } from "../../../worker/records/settings/recent-changes";

// Files in History: on their event or lead, else in Recent changes, through the
// real routes and schema.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const stored = new Map<string, number>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: { head: async (key: string) => (stored.has(key) ? { size: stored.get(key) } : null) },
} as unknown as Bindings;

const people = {
  avery: { id: "11400000-0000-4000-8000-000000000001", role: "admin" as const, name: "Avery Admin" },
  sam: { id: "11400000-0000-4000-8000-000000000002", role: "salesperson" as const, name: "Sam Seller" },
  kit: { id: "11400000-0000-4000-8000-000000000003", role: "sales_manager" as const, name: "Kit Keeper" },
  eli: { id: "11400000-0000-4000-8000-000000000004", role: "software_engineer" as const, name: "Eli Engineer" },
};
type Person = (typeof people)[keyof typeof people];
const actorOf = (person: Person): Actor => ({ userId: person.id, role: person.role });
const call = async <T>(who: Person, method: string, path: string, body?: unknown): Promise<T> => {
  const response = await createApp({ withDb, resolveActor: async () => actorOf(who), loadPolicy: true, isolateCaches: false })
    .request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  expect(response.status, `${method} ${path}: ${await response.clone().text()}`).toBeLessThan(300);
  return (await response.json()) as T;
};
const { avery, sam, kit, eli } = people;

const clear = sql`truncate table role_permissions, audit_log, deletions, attachments, event_salespeople, events, lead_salespeople, leads, clients, settings, users cascade`;
let gala: string;
let ball: string;
let lead: string;
let juniper: string;
beforeAll(() => migrate(db, { migrationsFolder: "drizzle" }));
beforeEach(async () => {
  stored.clear();
  await db.execute(clear);
  invalidatePolicy();
  setPolicyMatrix(null);
  await db.insert(schema.users).values(Object.values(people).map((person, i) =>
    ({ ...person, email: `${person.name.split(" ")[0].toLowerCase()}@files.example`, mobile: `202555114${i}`, status: "active" as const })));
  const startsAt = new Date("2026-12-05T23:00:00Z");
  [{ id: gala }, { id: ball }] = await db.insert(schema.events)
    .values([{ title: "Synthetic Gala", startsAt, assignedSalespersonId: sam.id }, { title: "Synthetic Ball", startsAt }]).returning();
  [{ id: lead }] = await db.insert(schema.leads).values({ name: "Dana Reyes", eventName: "Reyes Wedding", source: "Phone", channel: "manual" }).returning();
  [{ id: juniper }] = await db.insert(schema.clients).values({ name: "Juniper & Co.", kind: "organization" }).returning();
});
afterAll(async () => {
  await db.execute(clear);
  invalidatePolicy();
  setPolicyMatrix(null);
  await client.end();
});

const arrive = (url: string, size: number) =>
  stored.set(decodeURIComponent(new URL(url).pathname.replace("/storage/v1/s3/files/", "")), size);
// A document, or a new version of one, as the Documents upload sends it.
async function addDocument(who: Person, record: { recordType: string; recordId?: string }, name: string, documentId?: string) {
  const { id, url } = await call<{ id: string; url: string }>(who, "POST", "/api/documents",
    { ...record, documentId, name, fileName: `${name}.pdf`, docType: "other", contentType: "application/pdf", size: 1000 });
  arrive(url, 1000);
  return (await call<{ id: string }>(who, "POST", `/api/documents/${id}/complete`)).id;
}
async function addPhoto(who: Person, album: string, name: string) {
  const ticket = await call<UploadTicket>(who, "POST", "/api/content/uploads", { album, fileName: name, variants: [
    { name: "thumb", contentType: "image/jpeg", size: 100 }, { name: "display", contentType: "image/jpeg", size: 100 }, { name: "original", contentType: "image/jpeg", size: 100 },
  ] });
  for (const upload of ticket.uploads) arrive(upload.url, 100);
  return (await call<{ id: string }>(who, "POST", `/api/content/uploads/${ticket.attachment.id}/complete`)).id;
}
const eventFiles = async (who: Person, event: string, filter = "files") =>
  (await call<EventActivity[]>(who, "GET", `/api/events/${event}/activity?filter=${filter}`));
const leadFiles = async (who: Person) =>
  (await call<HistoryEntry[]>(who, "GET", `/api/leads/${lead}/history`)).filter((entry) => entry.file);
const said = (entries: { actorName?: string | null; file?: FileEntry }[]) =>
  entries.map(({ actorName, file }) => [file!.change, file!.names.join(", "), actorName]);
const audited = () => db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "attachment"));
const recent = async (who: Person = avery) => (await recentChanges(db, actorOf(who), { kind: "files" })).rows;

it.each(["event", "lead"] as const)("shows a document added, renamed, replaced, deleted and restored on its %s, with who did it", async (recordType) => {
  const recordId = recordType === "event" ? gala : lead;
  const id = await addDocument(avery, { recordType, recordId }, "Floor plan");
  await call(kit, "PATCH", `/api/documents/${id}`, { name: "Final floor plan" });
  await addDocument(avery, { recordType, recordId }, "Final floor plan", id);
  await call(kit, "POST", `/api/documents/${id}/archive`, {});
  await call(avery, "POST", `/api/documents/${id}/restore`, {});
  const entries = recordType === "event" ? await eventFiles(avery, gala) : await leadFiles(avery);
  expect(said(entries)).toEqual([
    ["restored", "Final floor plan", "Avery Admin"],
    ["deleted", "Final floor plan", "Kit Keeper"],
    ["replaced", "Final floor plan", "Avery Admin"],
    ["renamed", "Final floor plan", "Kit Keeper"],
    ["added", "Floor plan", "Avery Admin"],
  ]);
  expect(entries[3].file!.renamed).toEqual({ before: "Floor plan", after: "Final floor plan" });
  expect(entries.every((entry) => entry.file!.kind === "document")).toBe(true);
  // Its own History says so, so Recent changes doesn't.
  expect(await recent()).toEqual([]);
});

it("renames and deletes a file on the event's Content and Files, once each", async () => {
  const id = await addPhoto(avery, eventAlbumId(gala), "IMG_1.jpg");
  await call(avery, "PATCH", `/api/photos/${id}`, { label: "Head table" });
  await call(avery, "PATCH", `/api/content/events/${gala}/items/${id}`, { name: "The head table" });
  await call(avery, "POST", `/api/content/events/${gala}/items/${id}/archive`, {});
  const entries = await eventFiles(avery, gala);
  expect(entries.map(({ file }) => [file!.change, file!.kind, file!.renamed])).toEqual([
    ["deleted", "photo", null],
    ["renamed", "photo", { before: "Head table", after: "The head table" }],
    ["captioned", "photo", { before: "", after: "Head table" }],
    ["added", "photo", null],
  ]);
});

it("shows a file moved between events on both, naming the other only to someone who may open it", async () => {
  const id = await addPhoto(avery, eventAlbumId(gala), "IMG_1.jpg");
  await call(avery, "POST", "/api/content/move", { ids: [id], album: eventAlbumId(ball) });
  for (const event of [gala, ball])
    expect((await eventFiles(avery, event))[0].file).toMatchObject({ change: "moved", moved: { from: "Synthetic Gala", to: "Synthetic Ball" } });
  expect((await eventFiles(sam, gala))[0].file).toMatchObject({ change: "moved", moved: { from: "Synthetic Gala", to: null } });
  expect(JSON.stringify(await eventFiles(sam, gala, "all"))).not.toContain("Synthetic Ball");

  await call(avery, "POST", "/api/content/move", { ids: [id], album: GENERAL_ALBUM });
  expect((await eventFiles(avery, ball))[0].file!.moved).toEqual({ from: "Synthetic Ball", to: "Content" });
});

it("lists only files under Files, and no file under another filter", async () => {
  await addDocument(avery, { recordType: "event", recordId: gala }, "Permit");
  const { title, date, startTime, updatedAt } = await call<FlowEvent>(avery, "GET", `/api/events/${gala}`);
  await call(avery, "PUT", `/api/events/${gala}`, { title, date, startTime, clientId: null, guestCount: 120, updatedAt });
  expect((await eventFiles(avery, gala)).map((entry) => entry.kind)).toEqual(["files"]);
  expect((await eventFiles(avery, gala, "all")).map((entry) => entry.kind)).toEqual(["details", "files"]);
  expect((await eventFiles(avery, gala, "details")).map((entry) => entry.kind)).toEqual(["details"]);
});

it("lists files one person adds one after another as one line, and one added an hour later as its own", async () => {
  const names = Array.from({ length: 20 }, (_, i) => `IMG_${i + 1}.jpg`);
  for (const name of names) await addPhoto(avery, eventAlbumId(gala), name);
  // Someone else's, in between, is a line of its own.
  await addPhoto(sam, eventAlbumId(gala), "sam.jpg");
  // Each nine minutes after the one before: the first is hours old by now.
  await db.execute(sql`update audit_log set created_at = created_at - interval '61 minutes' - (20 - n) * interval '9 minutes'
    from (select id as row, row_number() over (order by created_at, id) as n from audit_log where entity_type = 'attachment' and created_by = ${avery.id}) as each
    where each.row = audit_log.id`);
  await addPhoto(avery, eventAlbumId(gala), "late.jpg");
  const entries = await eventFiles(avery, gala);
  expect(entries.map((entry) => entry.file!.names.length)).toEqual([1, 1, 20]);
  expect(entries[2].file).toMatchObject({ change: "added", kind: "photo", names });
  expect(new Set((await audited()).map((entry) => entry.changes.batch.after)).size).toBe(3);
});

it("shows a deleted client's file in Recent changes under Files, to whoever may see the file", async () => {
  const id = await addDocument(avery, { recordType: "client", recordId: juniper }, "Tax form");
  expect(await recent()).toEqual([]);
  await call(avery, "POST", `/api/documents/${id}/archive`, {});
  const [entry, ...rest] = await recent();
  expect(rest).toEqual([]);
  expect(entry).toMatchObject({ kind: "files", action: "deleted", subject: "File: Tax form", actorName: "Avery Admin" });
  expect(recentChangeLines(entry)).toEqual(["Document on Client: Juniper & Co."]);

  // Settings and Users, but no Documents.
  const level = (levels: Record<string, string>) =>
    call(eli, "PUT", "/api/permissions", { matrix: { ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, settings_users: "write", ...levels } } });
  const history = () => call<RecentChange[]>(kit, "GET", "/api/settings/history?kind=files");
  await level({});
  expect(await history()).toHaveLength(1);
  await level({ documents: "none" });
  expect(await history()).toEqual([]);
  await level({ clients: "none" });
  expect(await history()).toEqual([]);

  // The client is gone for good: whoever reads clients still sees it.
  await level({});
  await db.delete(schema.clients).where(eq(schema.clients.id, juniper));
  expect((await history()).map(recentChangeLines)).toEqual([["Document on Client: Juniper & Co."]]);
  await level({ clients: "none" });
  expect(await history()).toEqual([]);
});

it("leaves a document out of an event's and a lead's History for someone without Documents, but not a photo", async () => {
  await addDocument(avery, { recordType: "event", recordId: gala }, "Permit");
  await addPhoto(avery, eventAlbumId(gala), "IMG_1.jpg");
  await addDocument(avery, { recordType: "lead", recordId: lead }, "Brief");
  expect((await eventFiles(kit, gala))[0].file!.names).toEqual(["Permit", "IMG_1.jpg"]);
  expect(await leadFiles(kit)).toHaveLength(1);
  await call(eli, "PUT", "/api/permissions", { matrix: { ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, documents: "none" } } });
  expect((await eventFiles(kit, gala)).map((entry) => entry.file!.names)).toEqual([["IMG_1.jpg"]]);
  expect(await leadFiles(kit)).toEqual([]);
});

it("writes nothing for the files the app makes", async () => {
  const file = { variants: [{ name: "original" as const, key: "k", contentType: "application/pdf", size: 1 }], status: "ready" as const, fileName: "made.pdf" };
  const made = await db.insert(schema.attachments).values([
    { ...file, recordType: "event", recordId: gala, group: "generated", docType: "beo", protected: true },
    { ...file, recordType: "event", recordId: gala, group: "invoice", docType: "invoice", protected: true },
    { ...file, recordType: "lead", recordId: lead, group: "generated", docType: "proposal" },
    { ...file, recordType: "beo_area", recordId: crypto.randomUUID(), group: ANNOTATED_GROUP, docType: "photo" },
  ]).returning();
  await db.transaction(async (tx) => {
    for (const row of made) {
      await writeFileHistory(tx, actorOf(avery), null, row);
      await writeFileHistory(tx, actorOf(avery), row, { ...row, archivedAt: new Date() });
    }
  });
  expect(await audited()).toEqual([]);
});

it("records nothing for a change that fails, and one entry for a photo deleted from the content library", async () => {
  const id = await addDocument(avery, { recordType: "client", recordId: juniper }, "Tax form");
  await expect(db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.attachments).where(eq(schema.attachments.documentId, id));
    await writeFileHistory(tx, actorOf(avery), row, { ...row, archivedAt: new Date() });
    throw new Error("the change failed");
  })).rejects.toThrow("the change failed");
  await call(avery, "POST", `/api/photos/${await addPhoto(avery, GENERAL_ALBUM, "IMG_1.jpg")}/archive`, {});
  const deletes = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "attachment"), eq(schema.auditLog.action, "archive")));
  expect(deletes).toHaveLength(1);
  // Deleted from the content library, on no record.
  expect((await recent()).map(recentChangeLines)).toEqual([["Photo in Content"]]);
});
