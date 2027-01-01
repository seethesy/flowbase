import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { UploadTicket } from "../../../shared/attachments";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import type { Photo } from "../../../shared/photos";
import { everyPage } from "../every-page";
import { storePhotos } from "../stored-photos";

// Photo galleries against the real schema and routes.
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
  admin: "a7100000-0000-4000-8000-000000000001",
  sam: "a7100000-0000-4000-8000-000000000002",
  stan: "a7100000-0000-4000-8000-000000000003",
  kim: "a7100000-0000-4000-8000-000000000004",
  pat: "a7100000-0000-4000-8000-000000000005",
};
const admin = signedIn(ids.admin, "admin");
const sam = signedIn(ids.sam, "salesperson");
const stan = signedIn(ids.stan, "staff");
const kim = signedIn(ids.kim, "kitchen_staff");
const pat = signedIn(ids.pat, "part_time_staff");
type Caller = typeof admin;

// Only this file's uploads: other files keep their attachments (and contracts
// reference them), so each gallery below is read as this file's rows alone.
const ownIds = Object.values(ids);
const clearOwnPhotos = () =>
  db.execute(sql`delete from attachments where created_by in ${sql.raw(`(${ownIds.map((id) => `'${id}'`).join(", ")})`)}`);
const own = <T extends { uploadedBy: string | null }>(rows: T[]) =>
  rows.filter((row) => row.uploadedBy !== null && ownIds.includes(row.uploadedBy));

let eventA: string;
let eventB: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  stored.clear();
  await clearOwnPhotos();
  await db.execute(sql`delete from photo_folders where name like 'Synthetic folder%'`);
  // The salespeople rows reference the event, so they go first.
  await db.execute(sql`delete from event_salespeople where event_id in (select id from events where title like 'Synthetic photo event%')`);
  await db.execute(sql`delete from events where title like 'Synthetic photo event%'`);
  // The tags migration 0070 seeds, in case another file cleared the lists.
  await db
    .insert(schema.listValues)
    .values(["Food", "Team"].map((label, sortOrder) => ({ listKey: "photo_tag" as const, label, sortOrder })))
    .onConflictDoNothing();
  [{ id: eventA }, { id: eventB }] = await db
    .insert(schema.events)
    .values([
      { title: "Synthetic photo event A", startsAt: new Date("2026-12-05T23:00:00Z"), assignedSalespersonId: ids.sam },
      { title: "Synthetic photo event B", startsAt: new Date("2026-12-06T23:00:00Z") },
    ])
    .returning({ id: schema.events.id });
});
afterAll(async () => {
  await clearOwnPhotos();
  await db.execute(sql`delete from photo_folders where name like 'Synthetic folder%'`);
  // The salespeople rows reference the event, so they go first.
  await db.execute(sql`delete from event_salespeople where event_id in (select id from events where title like 'Synthetic photo event%')`);
  await db.execute(sql`delete from events where title like 'Synthetic photo event%'`);
  await client.end();
});

// Uploads one resized photo through /api/attachments and completes it.
async function upload(
  caller: Caller,
  target: { recordType: string; recordId: string; group?: string; caption?: string; photoDate?: string; photoFolderId?: string },
) {
  const started = await caller("POST", "/api/attachments", {
    group: "",
    fileName: "IMG_0042.jpg",
    ...target,
    variants: [
      { name: "thumb", contentType: "image/jpeg", size: 18_000 },
      { name: "display", contentType: "image/jpeg", size: 240_000 },
    ],
  });
  if (started.status !== 201) return started.status;
  const ticket = (await started.json()) as UploadTicket;
  for (const entry of ticket.uploads)
    stored.set(
      decodeURIComponent(new URL(entry.url).pathname.replace("/storage/v1/s3/files/", "")),
      entry.name === "thumb" ? 18_000 : 240_000,
    );
  const done = await caller("POST", `/api/attachments/${ticket.attachment.id}/complete`);
  expect(done.status).toBe(200);
  return ticket.attachment.id;
}
const galleryPages = (caller: Caller, area: string) => everyPage<Photo>((path) => caller("GET", path), `/api/photos?area=${area}`);
const gallery = async (caller: Caller, area: string) => own((await galleryPages(caller, area)).rows);

// Whether the caller may open a photo; a deleted one opens for nobody.
const opens = async (caller: Caller, id: string | number) => (await caller("GET", `/api/documents/${id}`)).status === 200;
const folderOf = async (id: string | number) =>
  (await db.select({ folderId: schema.attachments.photoFolderId }).from(schema.attachments).where(eq(schema.attachments.id, String(id))))[0]?.folderId;

it("creates Marketing folders and keeps old photos in Unsorted", async () => {
  const oldId = await upload(admin, { ...loose(), group: "marketing" });
  expect(typeof oldId).toBe("string");
  // Whoever uploads to the library makes albums in it, staff too.
  const created = await stan("POST", "/api/photos/folders", { name: "Synthetic folder" });
  expect(created.status).toBe(201);
  const folder = await created.json() as { id: string; name: string };
  expect((await (await stan("GET", "/api/photos/folders")).json()) as unknown[]).toHaveLength(1);
  const newId = await upload(admin, { ...loose(), group: "marketing", photoFolderId: folder.id });
  expect(typeof newId).toBe("string");
  expect(await folderOf(oldId)).toBeNull();
  expect(await folderOf(newId)).toBe(folder.id);
  expect((await stan("PATCH", `/api/photos/${oldId}`, { folderId: folder.id })).status).toBe(403);
  expect((await admin("PATCH", `/api/photos/${oldId}`, { folderId: folder.id })).status).toBe(200);
  expect((await admin("PATCH", `/api/photos/${oldId}`, { folderId: crypto.randomUUID() })).status).toBe(404);
  expect((await admin("PATCH", `/api/photos/folders/${folder.id}`, { name: "Synthetic folder renamed" })).status).toBe(200);
});
const loose = () => ({ recordType: "document", recordId: crypto.randomUUID() });

it("opens the photos the viewer may see, with tags that persist", async () => {
  const photoA = await upload(admin, { recordType: "event", recordId: eventA });
  const photoB = await upload(admin, { recordType: "event", recordId: eventB });
  const loosePhoto = await upload(sam, { ...loose(), group: "marketing" });
  expect(typeof loosePhoto).toBe("string");
  // Staff read Marketing photos; the record-attachment route still needs
  // marketing.write to upload (the content library's own route is open to all).
  expect(await upload(stan, { ...loose(), group: "marketing" })).toBe(403);

  const opened = (caller: Caller) => Promise.all([photoA, photoB, loosePhoto].map((id) => opens(caller, id)));
  expect(await opened(admin)).toEqual([true, true, true]);
  // A salesperson sees their own event's photos only; staff see neither event.
  expect(await opened(sam)).toEqual([true, false, true]);
  expect(await opened(stan)).toEqual([false, false, true]);

  // Staff can't change a photo they see, and an event photo they can't see is hidden.
  expect((await stan("PATCH", `/api/photos/${loosePhoto}`, { tags: ["Food"] })).status).toBe(403);
  expect((await stan("PATCH", `/api/photos/${photoA}`, { tags: ["Food"] })).status).toBe(404);
  // "Approved for marketing" is gone; the content library's status replaced it.
  expect((await sam("PATCH", `/api/photos/${photoA}`, { approvedForMarketing: true })).status).toBe(400);
  const tagged = await sam("PATCH", `/api/photos/${photoA}`, { tags: ["Food", "Food", "Team"] });
  expect(tagged.status).toBe(200);
  const { urls, ...saved } = (await tagged.json()) as Photo;
  expect(saved).toMatchObject({ id: photoA, eventTitle: "Synthetic photo event A", tags: ["Food", "Team"] });
  expect(urls?.thumb).toMatch(/thumb\.jpg/);
  expect((await sam("PATCH", `/api/photos/${photoA}`, { tags: ["Not a tag"] })).status).toBe(400);
  // Another change leaves the tags as they are.
  expect(await (await sam("PATCH", `/api/photos/${photoA}`, { label: "First course" })).json()).toMatchObject({ label: "First course", tags: ["Food", "Team"] });
  // A photo is one Document of type Photo, not a copy.
  const documents = (await (await admin("GET", "/api/documents?docType=photo&limit=500")).json()) as { id: string }[];
  expect(documents.map((document) => document.id)).toEqual(expect.arrayContaining([photoA, photoB, loosePhoto]));
});

it("deletes with Undo and checks who may delete", async () => {
  const id = await upload(sam, { ...loose(), group: "marketing" });
  expect((await stan("POST", `/api/photos/${id}/archive`)).status).toBe(403);
  expect(await (await sam("POST", `/api/photos/${id}/archive`)).json()).toEqual({ id, restored: false });
  expect(await opens(sam, id)).toBe(false);
  expect((await sam("POST", `/api/photos/${id}/archive`)).status).toBe(404);
  expect(await (await sam("POST", `/api/photos/${id}/restore`)).json()).toEqual({ id, restored: true });
  expect(await opens(sam, id)).toBe(true);
});

it("keeps Kitchen and Inventory photos in their own gallery, with label and date", async () => {
  // Kitchen staff write the Kitchen area; part-time staff only read it.
  await upload(kim, { ...loose(), group: "kitchen", caption: "Walk-in", photoDate: "2026-11-01" });
  expect(await upload(pat, { ...loose(), group: "kitchen" })).toBe(403);
  // Staff read Inventory but don't write it.
  expect(await upload(stan, { ...loose(), group: "inventory" })).toBe(403);
  await upload(admin, { ...loose(), group: "inventory" });

  const kitchen = await gallery(pat, "kitchen");
  expect(kitchen).toHaveLength(1);
  expect(kitchen[0]).toMatchObject({ area: "kitchen", label: "Walk-in", title: "Walk-in", date: "2026-11-01" });
  const inventory = await gallery(stan, "inventory");
  expect(inventory.map((photo) => photo.area)).toEqual(["inventory"]);
  expect(inventory[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  const id = kitchen[0].id;
  expect((await pat("PATCH", `/api/photos/${id}`, { label: "Mine" })).status).toBe(403);
  expect((await kim("PATCH", `/api/photos/${id}`, { date: "2026-02-31" })).status).toBe(400);
  const edited = await kim("PATCH", `/api/photos/${id}`, { label: "Prep line", date: "2026-11-02" });
  expect(await edited.json()).toMatchObject({ label: "Prep line", date: "2026-11-02" });
  expect((await gallery(kim, "kitchen"))[0]).toMatchObject({ label: "Prep line", date: "2026-11-02" });

  expect((await pat("POST", `/api/photos/${id}/archive`)).status).toBe(403);
  expect((await kim("POST", `/api/photos/${id}/archive`)).status).toBe(200);
  expect(await gallery(kim, "kitchen")).toEqual([]);
});

it("keeps Inventory's and Bar Inventory's photos apart, each counted on its own", async () => {
  const count = async (area: string) => Number((await stan("GET", `/api/photos?area=${area}&limit=1`)).headers.get("X-Total-Count"));
  await upload(admin, { ...loose(), group: "inventory", caption: "Dry storage" });
  const before = { inventory: await count("inventory"), bar: await count("bar") };
  for (const caption of ["Back shelf", "Well", "Glassware"]) expect(typeof await upload(admin, { ...loose(), group: "bar", caption })).toBe("string");
  expect((await gallery(stan, "bar")).map((photo) => [photo.area, photo.label])).toEqual([["bar", "Glassware"], ["bar", "Well"], ["bar", "Back shelf"]]);
  expect((await gallery(stan, "inventory")).map((photo) => photo.label)).toEqual(["Dry storage"]);
  expect({ inventory: await count("inventory"), bar: await count("bar") }).toEqual({ inventory: before.inventory, bar: before.bar + 3 });
  // Adding, editing and deleting follow Bar Inventory's rights: staff only read it.
  expect(await upload(stan, { ...loose(), group: "bar" })).toBe(403);
  const [{ id }] = await gallery(stan, "bar");
  expect((await stan("PATCH", `/api/photos/${id}`, { label: "Mine" })).status).toBe(403);
  expect((await stan("POST", `/api/photos/${id}/archive`)).status).toBe(403);
  expect((await admin("POST", `/api/photos/${id}/archive`)).status).toBe(200);
  expect(await count("bar")).toBe(before.bar + 2);
});

it("closes Bar Inventory's gallery to a role that sees Inventory but not Bar Inventory", async () => {
  const id = await upload(admin, { ...loose(), group: "bar" });
  await upload(admin, { ...loose(), group: "inventory" });
  const [saved] = await db.select({ hidden: schema.roleNavHidden.hidden }).from(schema.roleNavHidden).where(eq(schema.roleNavHidden.role, "staff"));
  const hide = (hidden: string[]) => db.insert(schema.roleNavHidden).values({ role: "staff", hidden })
    .onConflictDoUpdate({ target: schema.roleNavHidden.role, set: { hidden } });
  await hide([...(saved?.hidden ?? []), "inventory.bar"]);
  try {
    expect((await stan("GET", "/api/photos?area=bar")).status).toBe(403);
    expect(await gallery(stan, "inventory")).toHaveLength(1);
    // Its photos have no other way in: not their record, not their links.
    expect(await opens(stan, id)).toBe(false);
    expect((await stan("GET", `/api/attachments/${id}`)).status).toBe(404);
    expect((await stan("PATCH", `/api/photos/${id}`, { label: "Mine" })).status).toBe(404);
    expect(await gallery(pat, "bar")).toHaveLength(1);
    expect(await gallery(admin, "bar")).toHaveLength(1);
  } finally {
    await hide(saved?.hidden ?? []);
  }
  expect((await stan("GET", "/api/photos?area=bar")).status).toBe(200);
});

it("a new version of a Kitchen photo shows in the gallery with its label and date", async () => {
  const id = await upload(kim, { ...loose(), group: "kitchen", caption: "Walk-in", photoDate: "2026-11-01" });
  const started = await admin("POST", "/api/documents", { name: "Walk-in", docType: "photo", recordType: "document", documentId: id,
    fileName: "walk-in-v2.jpg", contentType: "image/jpeg", size: 300_000 });
  expect(started.status).toBe(201);
  const ticket = (await started.json()) as { id: string; url: string };
  stored.set(decodeURIComponent(new URL(ticket.url).pathname.replace("/storage/v1/s3/files/", "")), 300_000);
  expect((await admin("POST", `/api/documents/${ticket.id}/complete`)).status).toBe(200);
  const kitchen = await gallery(pat, "kitchen");
  expect(kitchen).toHaveLength(1);
  expect(kitchen[0]).toMatchObject({ id, area: "kitchen", label: "Walk-in", date: "2026-11-01", fileName: "walk-in-v2.jpg" });
});

it("rejects an unknown gallery", async () => {
  for (const area of ["?area=garage", "?area=marketing", ""]) expect((await admin("GET", `/api/photos${area}`)).status).toBe(400);
});

for (const area of ["kitchen", "inventory"] as const)
  it(`answers the ${area} photos 100 at a time, each once and in order`, async () => {
    // The same date for two uploaded at one moment; one without a date of its own
    // stands at its day of upload.
    const made = await storePhotos(db, ids.admin, Array.from({ length: 250 }, (_, index) => ({
      group: area,
      createdAt: new Date(Date.UTC(2026, 10, 1, 12, index === 249 ? 248 : index)),
      photoDate: index === 100 ? null : index === 20 ? "2026-11-05" : "2026-10-20",
    })));
    const [versioned] = await db.select().from(schema.attachments).where(eq(schema.attachments.id, made[10]));
    await db.insert(schema.attachments).values({ ...versioned, id: crypto.randomUUID(), versionNumber: 2, fileName: "photo-10-v2.jpg" });
    const { pages, rows } = await galleryPages(admin, area);
    expect(Math.max(...pages.map((page) => page.length))).toBe(100);
    expect(new Set(rows.map((photo) => photo.id)).size).toBe(rows.length);
    const rest = made.slice(0, 248).filter((_, index) => index !== 100 && index !== 20).reverse();
    expect(own(rows).map((photo) => photo.id)).toEqual([made[20], made[100], ...[made[248], made[249]].sort().reverse(), ...rest]);
    expect(rows.find((photo) => photo.id === made[100])?.date).toBe("2026-11-01");
    expect(rows.find((photo) => photo.id === made[10])?.fileName).toBe("photo-10-v2.jpg");
    expect(await (await admin("GET", `/api/photos?area=${area}&limit=500`)).json()).toHaveLength(100);
  });

it("refuses a gallery to a person who may not read its area", async () => {
  setPolicyMatrix({ ...defaultMatrix, staff: { ...defaultMatrix.staff, recipes_menus: "none", inventory_bar: "none" } });
  try {
    for (const area of ["kitchen", "inventory", "bar"]) expect((await stan("GET", `/api/photos?area=${area}`)).status).toBe(403);
  } finally {
    setPolicyMatrix(null);
  }
});
