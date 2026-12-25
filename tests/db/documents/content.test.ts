import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { UploadTicket } from "../../../shared/attachments";
import { CONTENT_REVIEW_ITEMS, eventAlbumId, type ContentAlbum, type ContentItem, type ContentReview, type EventContent } from "../../../shared/content";

// The content library against the real schema and routes: albums,
// uploads with originals and videos, the status, access per role, size limits,
// and an event's Content and Files, which shares its album.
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
  FILES: { head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null) },
};
const signedIn = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }, env);
};
const ids = {
  admin: "b7100000-0000-4000-8000-000000000001",
  sam: "b7100000-0000-4000-8000-000000000002",
  stan: "b7100000-0000-4000-8000-000000000003",
  mia: "b7100000-0000-4000-8000-000000000004",
};
const admin = signedIn(ids.admin, "admin");
const sam = signedIn(ids.sam, "salesperson");
const stan = signedIn(ids.stan, "staff");
const mia = signedIn(ids.mia, "marketing");
type Caller = typeof admin;
const MB = 1024 * 1024;

const ownIds = Object.values(ids);
const ownList = sql.raw(`(${ownIds.map((id) => `'${id}'`).join(", ")})`);
const clearOwn = () => db.execute(sql`delete from attachments where created_by in ${ownList}`);
// The synthetic events, with the shift and slot a test adds and the
// salespeople list its trigger fills in (none of them cascades).
const clearEvents = async () => {
  await db.execute(sql`delete from event_salespeople where event_id in (select id from events where title like 'Synthetic content event%')`);
  await db.execute(sql`delete from event_staff_slots where shift_id in
    (select id from event_shifts where event_id in (select id from events where title like 'Synthetic content event%'))`);
  await db.execute(sql`delete from event_shifts where event_id in (select id from events where title like 'Synthetic content event%')`);
  await db.execute(sql`delete from events where title like 'Synthetic content event%'`);
};

let eventA: string;
let eventB: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  // The callers exist as users: a staffing slot's assignee is a users row.
  await db
    .insert(schema.users)
    .values([
      { id: ids.admin, email: "admin@content-library.example", name: "Synthetic Admin", role: "admin", mobile: "2025557881", status: "active" as const },
      { id: ids.sam, email: "sam@content-library.example", name: "Synthetic Sam", role: "salesperson", mobile: "2025557882", status: "active" as const },
      { id: ids.stan, email: "stan@content-library.example", name: "Synthetic Stan", role: "staff", mobile: "2025557883", status: "active" as const },
      { id: ids.mia, email: "mia@content-library.example", name: "Synthetic Mia", role: "marketing", mobile: "2025557884", status: "active" as const },
    ])
    .onConflictDoNothing();
});
beforeEach(async () => {
  stored.clear();
  await clearOwn();
  await db.execute(sql`delete from photo_folders where name like 'Synthetic content folder%'`);
  await clearEvents();
  [{ id: eventA }, { id: eventB }] = await db
    .insert(schema.events)
    .values([
      { title: "Synthetic content event A", startsAt: new Date("2026-12-05T23:00:00Z"), assignedSalespersonId: ids.sam },
      { title: "Synthetic content event B", startsAt: new Date("2026-12-20T23:00:00Z") },
    ])
    .returning({ id: schema.events.id });
});
afterAll(async () => {
  await clearOwn();
  await db.execute(sql`delete from photo_folders where name like 'Synthetic content folder%'`);
  await clearEvents();
  await db.execute(sql`delete from users where id in ${ownList}`);
  await client.end();
});

// Uploads one item through /api/content/uploads and completes it.
async function upload(
  caller: Caller,
  album: string,
  file: { type?: string; size?: number; name?: string; seconds?: number } = {},
) {
  const type = file.type ?? "image/jpeg";
  const started = await caller("POST", "/api/content/uploads", {
    album,
    fileName: file.name ?? (type.startsWith("video/") ? "clip.mp4" : "photo.jpg"),
    ...(file.seconds !== undefined && { seconds: file.seconds }),
    variants: [
      { name: "thumb", contentType: "image/jpeg", size: 18_000 },
      { name: "display", contentType: "image/jpeg", size: 240_000 },
      { name: "original", contentType: type, size: file.size ?? 3 * MB },
    ],
  });
  if (started.status !== 201) return started.status;
  const ticket = (await started.json()) as UploadTicket;
  expect(ticket.uploads.map((entry) => entry.name).sort()).toEqual(["display", "original", "thumb"]);
  for (const entry of ticket.uploads)
    stored.set(
      decodeURIComponent(new URL(entry.url).pathname.replace("/storage/v1/s3/files/", "")),
      entry.name === "thumb" ? 18_000 : entry.name === "display" ? 240_000 : file.size ?? 3 * MB,
    );
  const done = await caller("POST", `/api/content/uploads/${ticket.attachment.id}/complete`);
  expect(done.status).toBe(200);
  return ((await done.json()) as ContentItem).id;
}
const albums = async (caller: Caller) => {
  const response = await caller("GET", "/api/content/albums");
  expect(response.status).toBe(200);
  return (await response.json()) as ContentAlbum[];
};
const items = async (caller: Caller, album: string, status?: string) => {
  const response = await caller("GET", `/api/content/items?album=${encodeURIComponent(album)}${status ? `&status=${status}` : ""}`);
  expect(response.status).toBe(200);
  return (await response.json()) as ContentItem[];
};

it("lets staff upload to an event album and download the original, but not set the status", async () => {
  // Staff upload to General and to an event they can open; event B is not theirs.
  const general = await upload(stan, "general");
  expect(typeof general).toBe("string");
  expect(await upload(stan, eventAlbumId(eventB))).toBe(404);
  const [shift] = await db.insert(schema.eventShifts).values({ eventId: eventA, kind: "event_day",
    startsAt: new Date("2026-12-05T22:00:00Z"), endsAt: new Date("2026-12-06T02:00:00Z") }).returning();
  await db.insert(schema.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: ids.stan });
  const onEvent = await upload(stan, eventAlbumId(eventA));
  expect(typeof onEvent).toBe("string");

  const listed = await items(stan, eventAlbumId(eventA));
  expect(listed.map((item) => item.id)).toEqual([onEvent]);
  expect(listed[0]).toMatchObject({ kind: "photo", status: "new", album: eventAlbumId(eventA), eventTitle: "Synthetic content event A" });
  expect(listed[0].urls?.original).toMatch(/original\.jpg/);
  expect(listed[0].urls?.original).toMatch(/response-content-disposition=inline/);
  expect(listed[0].urls?.thumb).toMatch(/thumb\.jpg/);

  // Staff can't set the status; marketing.write can, for several at once.
  expect((await stan("POST", "/api/content/status", { ids: [general, onEvent], status: "ready_to_post" })).status).toBe(403);
  const marked = await mia("POST", "/api/content/status", { ids: [general, onEvent], status: "ready_to_post" });
  expect(marked.status).toBe(200);
  const changed = (await marked.json()) as ContentItem[];
  expect(changed.map((item) => item.status)).toEqual(["ready_to_post", "ready_to_post"]);
  expect(changed[0].statusChangedAt).not.toBeNull();
  expect((await items(admin, "general", "ready_to_post")).map((item) => item.id)).toEqual([general]);
  expect(await items(admin, "general", "posted")).toEqual([]);
  // An id the caller can't see fails the whole change.
  expect((await mia("POST", "/api/content/status", { ids: [general, crypto.randomUUID()], status: "posted" })).status).toBe(404);
  expect((await items(admin, "general"))[0].status).toBe("ready_to_post");
});

it("sets approved photos to Ready to post (migration 0187) and leaves the rest New", async () => {
  const approved = await upload(admin, "general");
  const plain = await upload(admin, "general");
  await db.execute(sql`update attachments set approved_for_marketing = true where document_id = ${approved}`);
  await db.execute(sql.raw(readFileSync("drizzle/0187_flow_788_content_status.sql", "utf8")));
  const listed = await items(admin, "general");
  expect(listed.find((item) => item.id === approved)?.status).toBe("ready_to_post");
  expect(listed.find((item) => item.id === plain)?.status).toBe("new");
});

it("lists General first with event albums newest first and the folders after; General can't be deleted", async () => {
  const [folder] = await db.insert(schema.photoFolders).values({ name: "Synthetic content folder" }).returning();
  await upload(admin, "general");
  await upload(admin, eventAlbumId(eventA));
  await upload(admin, eventAlbumId(eventB), { type: "video/mp4", seconds: 24.4 });
  await upload(admin, `folder:${folder.id}`);
  const listed = (await albums(admin)).filter((album) => album.kind === "general" || album.name.startsWith("Synthetic content"));
  expect(listed.map((album) => album.name)).toEqual(["General", "Synthetic content event B", "Synthetic content event A", "Synthetic content folder"]);
  expect(listed[0]).toMatchObject({ id: "general", kind: "general", eventId: null, date: null });
  expect(listed[0].count).toBeGreaterThanOrEqual(1);
  expect(listed[1]).toMatchObject({ kind: "event", eventId: eventB, date: "2026-12-20", count: 1, videoCount: 1, readyCount: 0 });
  expect(listed[1].cover).toMatch(/thumb\.jpg/);
  expect(listed[3]).toMatchObject({ kind: "folder", count: 1 });
  // A salesperson sees their own event's album, not the other's.
  const sams = (await albums(sam)).filter((album) => album.kind === "event" && album.name.startsWith("Synthetic content"));
  expect(sams.map((album) => album.eventId)).toEqual([eventA]);
  // General has no delete or rename: there is no such route.
  expect((await admin("DELETE", "/api/content/albums/general")).status).toBe(404);
  expect((await admin("PATCH", "/api/content/albums/general", { name: "Other" })).status).toBe(404);
  // The video keeps its length and plays from its original.
  const [video] = await items(admin, eventAlbumId(eventB));
  expect(video).toMatchObject({ kind: "video", seconds: 24, fileName: "clip.mp4" });
  expect(video.urls?.original).toMatch(/original\.mp4/);
});

it("accepts a 150 MB video and refuses a 250 MB file or an unsupported type", async () => {
  expect(typeof (await upload(stan, "general", { type: "video/quicktime", size: 150 * MB, name: "clip.mov" }))).toBe("string");
  expect(await upload(stan, "general", { type: "video/mp4", size: 250 * MB })).toBe(400);
  expect(await upload(stan, "general", { type: "application/pdf", size: MB, name: "notes.pdf" })).toBe(400);
  // Two pieces only is the record-attachment shape, not the library's.
  const twoOnly = await stan("POST", "/api/content/uploads", {
    album: "general", fileName: "photo.jpg",
    variants: [{ name: "thumb", contentType: "image/jpeg", size: 18_000 }, { name: "display", contentType: "image/jpeg", size: 240_000 }],
  });
  expect(twoOnly.status).toBe(400);
  // Only the uploader completes their pending upload, and only once the files are in storage.
  const started = await stan("POST", "/api/content/uploads", {
    album: "general", fileName: "photo.jpg",
    variants: [
      { name: "thumb", contentType: "image/jpeg", size: 18_000 },
      { name: "display", contentType: "image/jpeg", size: 240_000 },
      { name: "original", contentType: "image/jpeg", size: MB },
    ],
  });
  const ticket = (await started.json()) as UploadTicket;
  expect((await admin("POST", `/api/content/uploads/${ticket.attachment.id}/complete`)).status).toBe(404);
  expect((await stan("POST", `/api/content/uploads/${ticket.attachment.id}/complete`)).status).toBe(404);
});

it("moves items between albums and deletes with marketing.write only", async () => {
  const id = await upload(stan, "general");
  expect((await stan("POST", "/api/content/move", { ids: [id], album: eventAlbumId(eventA) })).status).toBe(403);
  const moved = await admin("POST", "/api/content/move", { ids: [id], album: eventAlbumId(eventA) });
  expect(moved.status).toBe(200);
  expect(((await moved.json()) as ContentItem[])[0]).toMatchObject({ album: eventAlbumId(eventA), recordType: "event", recordId: eventA });
  expect((await items(admin, "general")).map((item) => item.id)).not.toContain(id);
  // Back to General, then into a folder that doesn't exist.
  expect((await admin("POST", "/api/content/move", { ids: [id], album: "general" })).status).toBe(200);
  expect((await items(admin, "general")).map((item) => item.id)).toContain(id);
  expect((await admin("POST", "/api/content/move", { ids: [id], album: `folder:${crypto.randomUUID()}` })).status).toBe(404);
  // Delete is the photo archive route: staff can't, Marketing can, and Undo restores.
  expect((await stan("POST", `/api/photos/${id}/archive`)).status).toBe(403);
  expect((await mia("POST", `/api/photos/${id}/archive`)).status).toBe(200);
  expect((await items(admin, "general")).map((item) => item.id)).not.toContain(id);
  expect((await mia("POST", `/api/photos/${id}/restore`)).status).toBe(200);
  expect((await items(admin, "general")).map((item) => item.id)).toContain(id);
  // The item is one Document of type Photo in the library, not a copy.
  const documents = (await (await admin("GET", "/api/documents?docType=photo&limit=500")).json()) as { id: string }[];
  expect(documents.map((document) => document.id)).toContain(id);
});

it("a new version of a library item keeps its folder and status", async () => {
  const [folder] = await db.insert(schema.photoFolders).values({ name: "Synthetic content folder" }).returning();
  const id = await upload(admin, `folder:${folder.id}`);
  expect((await mia("POST", "/api/content/status", { ids: [id], status: "ready_to_post" })).status).toBe(200);
  const started = await admin("POST", "/api/documents", { name: "Photo", docType: "photo", recordType: "document", documentId: id,
    fileName: "photo-v2.jpg", contentType: "image/jpeg", size: 300_000 });
  expect(started.status).toBe(201);
  const ticket = (await started.json()) as { id: string; url: string };
  stored.set(decodeURIComponent(new URL(ticket.url).pathname.replace("/storage/v1/s3/files/", "")), 300_000);
  expect((await admin("POST", `/api/documents/${ticket.id}/complete`)).status).toBe(200);
  const listed = await items(admin, `folder:${folder.id}`);
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({ id, fileName: "photo-v2.jpg", status: "ready_to_post", album: `folder:${folder.id}` });
});

// Adds one document to an event through /api/attachments, as its card does.
async function attach(caller: Caller, eventId: string, fileName = "Floor plan.pdf") {
  const started = await caller("POST", "/api/attachments", { recordType: "event", recordId: eventId, fileName,
    variants: [{ name: "original", contentType: "application/pdf", size: 320_000 }] });
  if (started.status !== 201) return started.status;
  const ticket = (await started.json()) as UploadTicket;
  stored.set(decodeURIComponent(new URL(ticket.uploads[0].url).pathname.replace("/storage/v1/s3/files/", "")), 320_000);
  expect((await caller("POST", `/api/attachments/${ticket.attachment.id}/complete`)).status).toBe(200);
  return ticket.attachment.id;
}
const eventContent = async (caller: Caller, eventId: string) => {
  const response = await caller("GET", `/api/content/events/${eventId}`);
  expect(response.status).toBe(200);
  return (await response.json()) as EventContent;
};
const names = (content: EventContent) => content.items.map((item) => item.name).sort();

it("lists an event's files with its album's photos and videos, the photos in both places and the files on the event only", async () => {
  await upload(sam, eventAlbumId(eventA), { name: "Arch.jpg" });
  await upload(sam, eventAlbumId(eventA), { type: "video/mp4", seconds: 24.4, size: 48 * MB, name: "Walkthrough.mp4" });
  const plan = await attach(sam, eventA);
  const content = await eventContent(sam, eventA);
  expect(names(content)).toEqual(["Arch.jpg", "Floor plan.pdf", "Walkthrough.mp4"]);
  expect((await items(sam, eventAlbumId(eventA))).map((item) => item.title).sort()).toEqual(["Arch.jpg", "Walkthrough.mp4"]);
  const of = (name: string) => content.items.find((item) => item.name === name)!;
  expect(of("Arch.jpg")).toMatchObject({ kind: "photo", contentType: "image/jpeg", size: 3 * MB, addedBy: "Synthetic Sam" });
  expect(of("Walkthrough.mp4")).toMatchObject({ kind: "video", size: 48 * MB, seconds: 24 });
  expect(of("Walkthrough.mp4").urls?.thumb).toMatch(/thumb\.jpg/);
  expect(of("Floor plan.pdf")).toMatchObject({ id: plan, kind: "file", contentType: "application/pdf", size: 320_000 });
  expect(of("Floor plan.pdf").urls).toMatchObject({ thumb: null, display: null });
  expect(of("Floor plan.pdf").urls?.download).toMatch(/response-content-disposition=attachment/);
  // Someone else's event answers as if it weren't there.
  expect((await sam("GET", `/api/content/events/${eventB}`)).status).toBe(404);
  expect((await eventContent(admin, eventB)).items).toEqual([]);
});

it("keeps what the event's files and its album had, and leaves out the PDFs Flowbase makes and signed contracts", async () => {
  // Rows as each writer stores them: a photo resized on its record with no
  // original kept, a file sent through Documents in two versions, a BEO area's
  // photo, and the event's own BEO, invoice and contract.
  const by = { createdBy: ids.sam, updatedBy: ids.sam, status: "ready" as const };
  const variant = (name: "thumb" | "display" | "original", contentType: string, size: number) => ({ name, key: `synthetic/${crypto.randomUUID()}/${name}`, contentType, size });
  const resized = [variant("thumb", "image/jpeg", 18_000), variant("display", "image/jpeg", 240_000)];
  const pdf = [variant("original", "application/pdf", 90_000)];
  const [beo] = await db.insert(schema.beos).values({ eventId: eventA }).returning();
  const [area] = await db.insert(schema.beoAreas).values({ beoId: beo.id, eventId: eventA, kind: "setup", name: "Ballroom" }).returning();
  const [photo, seating, setup, menu] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const event = { recordType: "event", recordId: eventA, ...by };
  await db.insert(schema.attachments).values([
    { ...event, id: photo, documentId: photo, displayName: "IMG_1.heic", fileName: "IMG_1.heic", caption: "Head table", docType: "photo", variants: resized },
    { ...event, id: seating, documentId: seating, displayName: "Seating", fileName: "seating.pdf", docType: "other", versionNumber: 1, variants: pdf },
    { ...event, documentId: seating, displayName: "Seating", fileName: "seating-2.pdf", docType: "other", versionNumber: 2, variants: [variant("original", "application/pdf", 95_000)] },
    { ...by, recordType: "beo_area", recordId: area.id, id: setup, documentId: setup, displayName: "stage.jpg", fileName: "stage.jpg", group: "actual", docType: "photo", variants: resized },
    { ...event, documentId: eventA, displayName: "BEO", fileName: "beo.pdf", group: "generated", docType: "beo", protected: true, variants: pdf },
    { ...event, displayName: "INV-1", documentId: crypto.randomUUID(), fileName: "invoice.pdf", group: "invoice", docType: "invoice", protected: true, variants: pdf },
    { ...event, displayName: "Signed contract", documentId: crypto.randomUUID(), fileName: "contract.pdf", group: "contract", docType: "contract", variants: pdf },
    { ...event, id: menu, documentId: menu, displayName: "Old menu", fileName: "menu.pdf", docType: "menu", archivedAt: new Date(), variants: pdf },
  ]);
  const content = await eventContent(sam, eventA);
  expect(names(content)).toEqual(["Head table", "Seating", "stage.jpg"]);
  expect(content.items.find((item) => item.id === photo)).toMatchObject({ kind: "photo", size: 240_000 });
  expect(content.items.find((item) => item.id === seating)).toMatchObject({ kind: "file", fileName: "seating-2.pdf", size: 95_000 });
  // The album has the same two photos.
  expect((await items(sam, eventAlbumId(eventA))).map((item) => item.id).sort()).toEqual([photo, setup].sort());
  await db.delete(schema.attachments).where(sql`record_id in (${eventA}, ${area.id})`);
  await db.delete(schema.beoAreas).where(sql`id = ${area.id}`);
  await db.delete(schema.beos).where(sql`id = ${beo.id}`);
});

it("deletes and renames an item in the event's files and its album at once, by whoever may, and Undo puts it back", async () => {
  const photo = (await upload(sam, eventAlbumId(eventA), { name: "Arch.jpg" })) as string;
  const plan = (await attach(sam, eventA)) as string;
  const path = (id: string, action = "") => `/api/content/events/${eventA}/items/${id}${action}`;
  // Marketing changes the photo as in the library, and none of the event's files.
  const seen = await eventContent(mia, eventA);
  expect(seen).toMatchObject({ mayAddFiles: false, mayAddMedia: true });
  expect(seen.items.map((item) => [item.id, item.mayRename, item.mayDelete])).toEqual(expect.arrayContaining([[photo, true, true], [plan, false, false]]));
  expect((await mia("POST", path(plan, "/archive"))).status).toBe(403);
  expect((await mia("PATCH", path(plan), { name: "Mine" })).status).toBe(403);
  expect((await mia("PATCH", path(photo), { name: "Arch at dusk" })).status).toBe(200);
  expect((await items(sam, eventAlbumId(eventA)))[0].title).toBe("Arch at dusk");

  expect((await sam("POST", path(photo, "/archive"))).status).toBe(200);
  expect(await items(admin, eventAlbumId(eventA))).toEqual([]);
  expect(names(await eventContent(sam, eventA))).toEqual(["Floor plan.pdf"]);
  expect((await sam("POST", path(photo, "/restore"))).status).toBe(200);
  expect((await items(admin, eventAlbumId(eventA))).map((item) => item.id)).toEqual([photo]);
  // Deleted from the album, it leaves the event's files.
  expect((await mia("POST", `/api/photos/${photo}/archive`)).status).toBe(200);
  expect(names(await eventContent(sam, eventA))).toEqual(["Floor plan.pdf"]);

  // Staff who can open the event see its files and add or change none of them.
  const [shift] = await db.insert(schema.eventShifts).values({ eventId: eventA, kind: "event_day",
    startsAt: new Date("2026-12-05T22:00:00Z"), endsAt: new Date("2026-12-06T02:00:00Z") }).returning();
  await db.insert(schema.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: ids.stan });
  const staffView = await eventContent(stan, eventA);
  expect(staffView).toMatchObject({ mayAddFiles: false, mayAddMedia: false });
  expect(staffView.items.map((item) => [item.name, item.mayRename, item.mayDelete])).toEqual([["Floor plan.pdf", false, false]]);
  expect(await attach(stan, eventA)).toBe(403);
  expect((await stan("POST", path(plan, "/archive"))).status).toBe(403);
  // An item of another event isn't found under this one.
  expect((await admin("POST", `/api/content/events/${eventB}/items/${plan}/archive`)).status).toBe(404);
});

it("counts the New items and lists the newest few for Marketing › Overview's Content to review", async () => {
  const review = async () => {
    const response = await stan("GET", "/api/content/review");
    expect(response.status).toBe(200);
    return (await response.json()) as ContentReview;
  };
  const before = await review();
  const first = await upload(mia, "general");
  const second = await upload(mia, "general");
  const ready = await upload(mia, "general");
  expect((await mia("POST", "/api/content/status", { ids: [ready], status: "ready_to_post" })).status).toBe(200);
  const after = await review();
  // Two more New items; the one marked Ready to post isn't one.
  expect(after.count).toBe(before.count + 2);
  expect(after.items.length).toBeLessThanOrEqual(CONTENT_REVIEW_ITEMS);
  expect(after.items.every((item) => item.status === "new")).toBe(true);
  const order = after.items.map((item) => item.id);
  expect(order).not.toContain(ready);
  // Newest first, with its links.
  expect(order.indexOf(second as string)).toBeGreaterThanOrEqual(0);
  expect(order.indexOf(second as string)).toBeLessThan(order.indexOf(first as string));
  expect(after.items.find((item) => item.id === second)?.urls?.thumb).toBeTruthy();
});

it("makes, renames and deletes an album of no event; one name is used once", async () => {
  const name = "Synthetic content folder dinner";
  const created = await stan("POST", "/api/photos/folders", { name });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const own = async () => (await albums(stan)).find((album) => album.id === `folder:${id}`);
  // Listed while empty, with nothing of an event about it.
  expect(await own()).toMatchObject({ kind: "folder", name, eventId: null, date: null, count: 0, cover: null });
  for (const taken of [name, name.toUpperCase(), "general"]) {
    const refused = await mia("POST", "/api/photos/folders", { name: taken });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "DUPLICATE_FOLDER", message: "An album with that name already exists." } });
  }
  const other = (await (await mia("POST", "/api/photos/folders", { name: "Synthetic content folder other" })).json()) as { id: string };
  expect((await mia("PATCH", `/api/photos/folders/${other.id}`, { name: name.toUpperCase() })).status).toBe(409);
  // Its own name in other capitals is a rename like any other.
  expect((await mia("PATCH", `/api/photos/folders/${id}`, { name: "Synthetic content folder Dinner" })).status).toBe(200);
  expect((await own())?.name).toBe("Synthetic content folder Dinner");
  expect((await stan("DELETE", `/api/photos/folders/${id}`)).status).toBe(200);
  expect(await own()).toBeUndefined();
  expect((await stan("DELETE", `/api/photos/folders/${id}`)).status).toBe(404);
});

it("deletes an album only while it is empty; an item deleted from it before restores to General", async () => {
  const { id } = (await (await mia("POST", "/api/photos/folders", { name: "Synthetic content folder" })).json()) as { id: string };
  const item = (await upload(stan, `folder:${id}`)) as string;
  expect((await items(stan, `folder:${id}`)).map((entry) => entry.status)).toEqual(["new"]);
  const refused = await mia("DELETE", `/api/photos/folders/${id}`);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: { code: "FOLDER_NOT_EMPTY" } });
  expect((await mia("POST", `/api/photos/${item}/archive`)).status).toBe(200);
  expect((await mia("DELETE", `/api/photos/folders/${id}`)).status).toBe(200);
  expect((await mia("POST", `/api/photos/${item}/restore`)).status).toBe(200);
  expect((await items(mia, "general")).map((entry) => entry.id)).toContain(item);
});
