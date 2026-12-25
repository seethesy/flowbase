import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Document, DocumentRow, MadeDocuments } from "../../../shared/documents";

// The Documents library through its routes: one page at a time, the latest
// change first, one row per document. Invented people and files.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
// Several connections, so two uploads can start at the same moment.
const client = postgres(url, { max: 4 });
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
  FILES: { head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null) },
};
const ids = { admin: "f1450000-0000-4000-8000-000000000001", sam: "f1450000-0000-4000-8000-000000000002", sue: "f1450000-0000-4000-8000-000000000003" };
const signedIn = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }, env);
};
const admin = signedIn(ids.admin, "admin");
const sam = signedIn(ids.sam, "salesperson");
type Caller = typeof admin;

const clear = () => db.execute(sql`truncate table beos, leads, events, clients, attachments, jobs, audit_log cascade`);
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  await clear();
  await db.insert(schema.users).values([
    { id: ids.admin, email: "admin@library.example", name: "Ada Example", role: "admin", status: "active", mobile: "555-0140" },
    { id: ids.sam, email: "sam@library.example", name: "Sam Example", role: "salesperson", status: "active", mobile: "555-0141" },
    { id: ids.sue, email: "sue@library.example", name: "Sue Example", role: "salesperson", status: "active", mobile: "555-0142" },
  ]).onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await clear();
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(ids)));
  await client.end();
});

type NewFile = Partial<typeof schema.attachments.$inferInsert>;
const start = Date.parse("2026-01-01T12:00:00Z");
const minute = (count: number) => new Date(start + count * 60_000);
// A ready file, a document of its own unless `file` says otherwise.
const newFile = (file: NewFile = {}): typeof schema.attachments.$inferInsert => {
  const id = crypto.randomUUID();
  return { id, documentId: id, recordType: "document", recordId: id, fileName: "file.pdf", displayName: "File", docType: "other", status: "ready", createdBy: ids.admin,
    variants: [{ name: "original", key: `test/${id}.pdf`, contentType: "application/pdf", size: 10 }], ...file };
};
const addFiles = async (files: ReturnType<typeof newFile>[]) => {
  for (let from = 0; from < files.length; from += 400) await db.insert(schema.attachments).values(files.slice(from, from + 400));
};
async function everyPage(caller: Caller, query = "limit=500") {
  const pages: DocumentRow[][] = [];
  let cursor: string | null = null;
  do {
    const response: Response = await caller("GET", `/api/documents?${query}${cursor ? `&cursor=${cursor}` : ""}`);
    expect(response.status).toBe(200);
    pages.push((await response.json()) as DocumentRow[]);
    cursor = response.headers.get("X-Has-More") === "true" ? response.headers.get("X-Next-Cursor") : null;
  } while (cursor);
  return pages;
}

it("gives each of 1,200 files once, only those that open, the latest change first", async () => {
  const [mine, theirs] = await db.insert(schema.clients).values([
    { name: "Mine", kind: "person" as const, assignedSalespersonId: ids.sam }, { name: "Theirs", kind: "person" as const, assignedSalespersonId: ids.sue },
  ]).returning();
  const files = Array.from({ length: 1_200 }, (_, index) => newFile({ displayName: `File ${index}`,
    // Three files share each time, so a page can end between them.
    updatedAt: minute(Math.floor(index / 3)), ...(index % 4 === 0 && { recordType: "client", recordId: mine.id }) }));
  const hidden = Array.from({ length: 30 }, (_, index) => newFile({ recordType: "client", recordId: theirs.id, updatedAt: minute(index) }));
  // Two versions given the same number: the later upload is the document's newest.
  const twice = crypto.randomUUID();
  const versions = ["first.pdf", "second.pdf"].map((fileName, index) =>
    newFile({ documentId: twice, displayName: "Twice", fileName, versionNumber: 2, createdAt: minute(index), updatedAt: minute(1_000) }));
  await addFiles([...files, ...hidden, ...versions]);

  const pages = await everyPage(sam);
  expect(pages.map((page) => page.length)).toEqual([500, 500, 201]);
  const rows = pages.flat();
  expect(rows.map((row) => row.id).sort()).toEqual([...files.map((file) => file.documentId!), twice].sort());
  const times = rows.map((row) => Date.parse(row.updatedAt));
  expect(times).toEqual([...times].sort((a, b) => b - a));
  expect(rows[0]).toMatchObject({ id: twice, file: { number: 2, fileName: "second.pdf" } });
  const opened = (await (await sam("GET", `/api/documents/${twice}`)).json()) as Document;
  expect(opened.versions.map((version) => version.fileName)).toEqual(["second.pdf", "first.pdf"]);
  // A list makes no links to its files.
  expect(rows.every((row) => row.url === null && row.urlsExpireAt === null)).toBe(true);
  expect(JSON.stringify(rows[0])).not.toContain("https://");
});

it("a list of the menus says how to open each and until when", async () => {
  await addFiles([newFile({ docType: "menu", displayName: "Spring" }), newFile({ docType: "contract" })]);
  const [menus] = await everyPage(admin, "docType=menu");
  expect(menus.map((row) => row.name)).toEqual(["Spring"]);
  expect(menus[0].url).toMatch(/^https:/);
  expect(Date.parse(menus[0].urlsExpireAt!)).toBeGreaterThan(Date.now());
});

it("a card finds a file by its fields, also beyond the newest 500", async () => {
  await addFiles([
    newFile({ docType: "contract", displayName: "The oldest contract", updatedAt: minute(0) }),
    ...Array.from({ length: 520 }, (_, index) => newFile({ displayName: `File ${index}`, updatedAt: minute(index + 1) })),
  ]);
  const card = async (filter: { field: string; op: string; value: unknown }) =>
    (await admin("GET", `/api/documents?fields=name,docType&take=10&where=${encodeURIComponent(JSON.stringify([filter]))}`)).json();
  const found = [expect.objectContaining({ name: "The oldest contract" })];
  expect(await card({ field: "docType", op: "is", value: "contract" })).toEqual(found);
  expect(await card({ field: "name", op: "contains", value: "oldest" })).toEqual(found);
  expect(await card({ field: "updatedAt", op: "before", value: minute(1).toISOString() })).toEqual(found);
});

it("two uploads that start at the same moment get two numbers", async () => {
  const file = newFile({ displayName: "Menu" });
  await addFiles([file]);
  const input = { name: "Menu", docType: "other", recordType: "document", fileName: "menu.pdf", contentType: "application/pdf", size: 500, documentId: file.documentId };
  const started = await Promise.all([1, 2, 3].map(async () => admin("POST", "/api/documents", input)));
  expect(started.map((response) => response.status)).toEqual([201, 201, 201]);
  const numbers = await db.select({ number: schema.attachments.versionNumber }).from(schema.attachments).where(eq(schema.attachments.documentId, file.documentId!));
  expect(numbers.map((row) => row.number).sort()).toEqual([1, 2, 3, 4]);
});

it("counts the proposals and BEOs a person may open, and says which BEO files are one of them", async () => {
  const [mine, bare, theirs] = await db.insert(schema.events).values([ids.sam, ids.sam, ids.sue].map((assignedSalespersonId, index) =>
    ({ title: `Event ${index}`, startsAt: minute(0), assignedSalespersonId }))).returning();
  await db.insert(schema.beos).values([{ eventId: mine.id }, { eventId: theirs.id }]);
  const [lead, otherLead] = await db.insert(schema.leads).values([ids.sam, ids.sue].map((assignedSalespersonId) => ({ name: "Lead", assignedSalespersonId }))).returning();
  await db.insert(schema.proposals).values([
    { leadId: lead.id, title: "One" }, { leadId: lead.id, title: "Gone", archivedAt: minute(0) }, { leadId: otherLead.id, title: "Theirs" },
  ]);
  await addFiles([mine, bare].map((event) => newFile({ docType: "beo", recordType: "event", recordId: event.id, displayName: event.title })));

  expect((await (await sam("GET", "/api/documents/made")).json()) as MadeDocuments).toEqual({ proposals: 1, beos: 1 });
  expect((await (await admin("GET", "/api/documents/made")).json()) as MadeDocuments).toEqual({ proposals: 2, beos: 2 });
  const [rows] = await everyPage(sam);
  expect(Object.fromEntries(rows.map((row) => [row.name, row.madeBeo]))).toEqual({ "Event 0": true, "Event 1": false });
});
