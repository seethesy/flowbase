import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { FileStore } from "../../../worker/bindings";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { PictureSaved, ProfilePictures } from "../../../shared/profile-pictures";
import { MAX_PICTURE_BYTES, PICTURE_PX, pictureMessages } from "../../../shared/picture-file";
import { purgeRows } from "../../../worker/records/settings/purge";
import { jpegOf, pngOf } from "../../fixtures/pictures";

// Profile pictures through the real API and database, with files in memory:
// what may be stored, who may set and remove a picture, who may see one, and
// each person's own Show Profile Pictures. Synthetic people only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);

const stored = new Map<string, ArrayBuffer>();
const FILES: FileStore = {
  head: async (key) => (stored.has(key) ? { size: stored.get(key)!.byteLength } : null),
  get: async (key) => (stored.has(key) ? { arrayBuffer: async () => stored.get(key)! } : null),
  put: async (key, value) => { stored.set(key, value); },
  delete: async (keys) => { for (const key of [keys].flat()) stored.delete(key); },
};
const env = { ASSETS: { fetch }, FILES };

const people = {
  admin: { id: "c5140000-0000-4000-8000-000000000001", role: "admin" },
  sam: { id: "c5140000-0000-4000-8000-000000000002", role: "staff" },
  riley: { id: "c5140000-0000-4000-8000-000000000003", role: "sales_manager" },
} as const;
const ids = Object.values(people).map((person) => person.id);
const as = (who: keyof typeof people | null) => {
  const actor: Actor | null = who && { userId: people[who].id, role: people[who].role as Role, employmentType: "part_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: BodyInit, headers?: Record<string, string>) => app.request(path, { method, body, headers }, env);
  return {
    call,
    pictures: async () => (await (await call("GET", "/api/auth/profile-pictures")).json()) as ProfilePictures,
    show: (show: boolean) => call("PUT", "/api/auth/profile-pictures", JSON.stringify({ show }), { "Content-Type": "application/json" }),
    upload: (id: string, bytes: Uint8Array<ArrayBuffer>, type = "image/jpeg") => call("PUT", `/api/staff/${id}/picture`, bytes, { "Content-Type": type }),
    remove: (id: string) => call("DELETE", `/api/staff/${id}/picture`),
    file: (pictureId: string, headers?: Record<string, string>) => call("GET", `/api/staff/pictures/${pictureId}`, undefined, headers),
  };
};
const [admin, sam, riley, nobody] = [as("admin"), as("sam"), as("riley"), as(null)];
const given = async (who: ReturnType<typeof as>, id: string, side = 200) => {
  const response = await who.upload(id, jpegOf(side, side));
  expect(response.status, await response.clone().text()).toBe(200);
  return ((await response.json()) as PictureSaved).pictureId!;
};
const message = async (response: Response) => ((await response.json()) as { error: { message: string } }).error.message;

const cleanUp = async () => {
  stored.clear();
  await db.delete(schema.auditLog).where(inArray(schema.auditLog.createdBy, ids));
  await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, ids));
  await db.delete(schema.users).where(inArray(schema.users.id, ids));
};
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await cleanUp();
  await db.insert(schema.users).values(Object.entries(people).map(([name, person], index) => ({
    id: person.id, role: person.role, email: `${name}@pictures.example`, name: `Synthetic ${name}`, status: "active" as const, mobile: `555020${index}`,
  })));
});
afterAll(async () => {
  await cleanUp();
  await client.end();
});

describe("profile pictures", () => {
  it("shows a person's picture to everyone signed in, and only them", async () => {
    const pictureId = await given(sam, people.sam.id);
    expect((await riley.pictures()).pictures).toMatchObject({ [people.sam.id]: pictureId });
    const file = await riley.file(pictureId);
    expect(file.status).toBe(200);
    expect(file.headers.get("Content-Type")).toBe("image/jpeg");
    expect(file.headers.get("Cache-Control")).toContain("private");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(jpegOf(200, 200));
    // A browser that has it isn't sent it again.
    expect((await riley.file(pictureId, { "If-None-Match": file.headers.get("ETag")! })).status).toBe(304);
    // Without a session: neither the file nor the list.
    expect((await nobody.file(pictureId)).status).toBe(401);
    expect((await nobody.call("GET", "/api/auth/profile-pictures")).status).toBe(401);
    expect((await nobody.upload(people.sam.id, jpegOf(200, 200))).status).toBe(401);
    expect((await nobody.remove(people.sam.id)).status).toBe(401);
  });

  it("replaces a picture under a new address, and the old one stops answering", async () => {
    const first = await given(sam, people.sam.id);
    const second = await given(sam, people.sam.id, 240);
    expect(second).not.toBe(first);
    expect((await sam.file(first)).status).toBe(404);
    expect((await sam.file(second)).status).toBe(200);
    expect(stored.size).toBe(1);
  });

  it("refuses a file that is too big or isn't a cropped picture, and keeps the picture they had", async () => {
    const before = await given(sam, people.sam.id);
    const big = new Uint8Array(MAX_PICTURE_BYTES + 1);
    big.set(jpegOf(200, 200));
    const cases: [Uint8Array<ArrayBuffer>, number, string][] = [
      [big, 413, pictureMessages.tooLarge],
      [new TextEncoder().encode("%PDF-1.7 a synthetic document"), 415, pictureMessages.notAPicture],
      // Whatever the request says it is.
      [new Uint8Array(pngOf(100, 100)), 400, pictureMessages.notCropped],
      [jpegOf(200, 100), 400, pictureMessages.notCropped],
      [jpegOf(PICTURE_PX + 1, PICTURE_PX + 1), 400, pictureMessages.notCropped],
    ];
    for (const [bytes, status, text] of cases) {
      const response = await sam.upload(people.sam.id, bytes);
      expect(response.status).toBe(status);
      expect(await message(response)).toBe(text);
    }
    expect((await sam.pictures()).pictures[people.sam.id]).toBe(before);
    expect(stored.size).toBe(1);
  });

  it("lets a person set and remove only their own; an Admin may remove anyone's but set nobody else's", async () => {
    const pictureId = await given(sam, people.sam.id);
    for (const other of [riley, admin]) expect((await other.upload(people.sam.id, jpegOf(200, 200))).status).toBe(403);
    expect((await riley.remove(people.sam.id)).status).toBe(403);
    expect((await riley.pictures()).pictures[people.sam.id]).toBe(pictureId);
    expect((await admin.remove(people.sam.id)).status).toBe(200);
    expect((await sam.pictures()).pictures).not.toHaveProperty(people.sam.id);
    expect((await sam.file(pictureId)).status).toBe(404);
    expect(stored.size).toBe(0);
    // Removing none is no error.
    expect((await sam.remove(people.sam.id)).status).toBe(200);
  });

  it("leaves an open staff edit alone and records the change", async () => {
    const [before] = await db.select().from(schema.users).where(eq(schema.users.id, people.sam.id));
    const pictureId = await given(sam, people.sam.id);
    const [after] = await db.select().from(schema.users).where(eq(schema.users.id, people.sam.id));
    expect(after.updatedAt).toEqual(before.updatedAt);
    const [entry] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, people.sam.id));
    expect(entry).toMatchObject({ entityType: "user", action: "update", createdBy: people.sam.id, changes: { picture: { before: null, after: pictureId } } });
  });

  it("keeps Show Profile Pictures per person, on to start, with the list whole either way", async () => {
    const pictureId = await given(sam, people.sam.id);
    expect((await sam.pictures()).show).toBe(true);
    const off = await sam.show(false);
    expect(await off.json()).toMatchObject({ show: false, pictures: { [people.sam.id]: pictureId } });
    // Another browser signed in as the same person reads the same; nobody else does.
    expect((await as("sam").pictures()).show).toBe(false);
    expect((await riley.pictures()).show).toBe(true);
    await sam.show(true);
    expect((await sam.pictures()).show).toBe(true);
  });

  it("hides a deleted person's picture and lets its file go with them", async () => {
    const pictureId = await given(sam, people.sam.id);
    await db.update(schema.users).set({ archivedAt: new Date() }).where(eq(schema.users.id, people.sam.id));
    expect((await riley.pictures()).pictures).not.toHaveProperty(people.sam.id);
    expect((await riley.file(pictureId)).status).toBe(404);
    await db.delete(schema.auditLog).where(eq(schema.auditLog.createdBy, people.sam.id));
    const keys = await db.transaction((tx) => purgeRows(tx, "users", people.sam.id));
    expect(keys).toEqual([...stored.keys()]);
  });
});
