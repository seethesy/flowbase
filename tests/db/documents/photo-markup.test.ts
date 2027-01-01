import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Mark, PhotoMarkup } from "../../../shared/photo-markup";
import type { Photo } from "../../../shared/photos";
import { photoVariants, storePhotos } from "../stored-photos";

// The drawing over a gallery's photo against the real schema and routes, with a
// file store that keeps its bytes and notes every change to them.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);

const files = new Map<string, Buffer>();
const fileChanges: string[] = [];
const env = {
  ASSETS: { fetch },
  FILES: {
    head: async (key: string) => (files.has(key) ? { size: files.get(key)!.length } : null),
    get: async (key: string) => (files.has(key) ? { arrayBuffer: async () => new Uint8Array(files.get(key)!).buffer } : null),
    put: async (key: string, value: ArrayBuffer) => { fileChanges.push(`put ${key}`); files.set(key, Buffer.from(value)); },
    delete: async (keys: string | string[]) => { for (const key of [keys].flat()) { fileChanges.push(`delete ${key}`); files.delete(key); } },
  },
};
const checksums = () => Object.fromEntries([...files].map(([key, bytes]) => [key, createHash("sha256").update(bytes).digest("hex")]));

const ids = { mia: "a7200000-0000-4000-8000-000000000001", oli: "a7200000-0000-4000-8000-000000000002", stan: "a7200000-0000-4000-8000-000000000003" };
const signedIn = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }, env);
  return {
    send,
    markup: async (id: string) => (await (await send("GET", `/api/photos/${id}/markup`)).json()) as PhotoMarkup,
    save: (id: string, marks: unknown[], updatedAt: string | null) => send("PUT", `/api/photos/${id}/markup`, { marks, updatedAt }),
    listed: async (id: string) => ((await (await send("GET", "/api/photos?area=bar")).json()) as Photo[]).find((photo) => photo.id === id),
  };
};
const mia = signedIn(ids.mia, "admin");
const oli = signedIn(ids.oli, "admin");
// Staff read Bar Inventory and don't write it.
const stan = signedIn(ids.stan, "staff");

const clear = async () => {
  await db.delete(schema.attachments).where(inArray(schema.attachments.createdBy, Object.values(ids)));
};
const layers = (id: string) => db.select().from(schema.photoMarkups).where(eq(schema.photoMarkups.attachmentId, id));
const pen: Mark = { id: "pen-1", type: "freedraw", points: [[0, 0], [10.5, 4]], strokeColor: "#e03131" };
const note: Mark = { id: "note-1", type: "text", text: "Restock rail vodka" };

let photo: string;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  files.clear();
  await clear();
  await db.insert(schema.users).values([
    { id: ids.mia, email: "mia@markup.example", name: "Mia Example", role: "admin", status: "active", mobile: "555-0110" },
    { id: ids.oli, email: "oli@markup.example", name: "Oli Example", role: "admin", status: "active", mobile: "555-0111" },
  ]).onConflictDoNothing({ target: schema.users.id });
  [photo] = await storePhotos(db, ids.mia, [{ group: "bar" }]);
  for (const { name, key } of photoVariants(photo)) files.set(key, Buffer.from(`synthetic ${name} of ${photo}`));
  fileChanges.length = 0;
});
afterAll(async () => {
  await clear();
  await db.delete(schema.users).where(inArray(schema.users.id, [ids.mia, ids.oli]));
  await client.end();
});

it("keeps the stored photo byte for byte as it was, and its row too", async () => {
  const row = async () => (await db.select().from(schema.attachments).where(eq(schema.attachments.id, photo)))[0];
  const before = { files: checksums(), row: await row() };
  expect(Object.keys(before.files)).toHaveLength(3);
  const saved = (await (await mia.save(photo, [pen, note], null)).json()) as Photo;
  await mia.save(photo, [note], saved.markedUpAt);
  expect({ files: checksums(), row: await row() }).toEqual(before);
  await mia.save(photo, [], (await mia.markup(photo)).updatedAt);
  expect({ files: checksums(), row: await row() }).toEqual(before);
  expect(fileChanges).toEqual([]);
});

it("saves one layer a photo, which everyone who sees the photo reads and the gallery tells of", async () => {
  expect(await mia.markup(photo)).toEqual({ marks: [], updatedAt: null });
  expect((await mia.listed(photo))?.markedUpAt).toBeNull();
  const answer = await mia.save(photo, [pen, note], null);
  expect(answer.status).toBe(200);
  const saved = (await answer.json()) as Photo;
  expect(saved).toMatchObject({ id: photo, markedUpAt: expect.any(String) as string });
  expect(await stan.markup(photo)).toEqual({ marks: [pen, note], updatedAt: saved.markedUpAt });
  expect((await stan.listed(photo))?.markedUpAt).toBe(saved.markedUpAt);
  expect((await mia.save(photo, [note], saved.markedUpAt)).status).toBe(200);
  expect(await layers(photo)).toMatchObject([{ marks: [note], createdBy: ids.mia, updatedBy: ids.mia }]);
});

it("tells the second person to save about the first and overwrites nothing", async () => {
  // Both opened the photo with no markup on it.
  expect((await mia.save(photo, [pen], null)).status).toBe(200);
  const second = await oli.save(photo, [note], null);
  expect(second.status).toBe(409);
  expect(await second.json()).toMatchObject({ error: { code: "STALE", message: expect.stringContaining("Mia Example changed this photo's markup") as string } });
  const current = await oli.markup(photo);
  expect(current.marks).toEqual([pen]);
  // From the current markup the save goes through, and now the first is behind.
  expect((await oli.save(photo, [...current.marks, note], current.updatedAt)).status).toBe(200);
  const behind = await mia.save(photo, [], current.updatedAt);
  expect(behind.status).toBe(409);
  expect(await behind.json()).toMatchObject({ error: { message: expect.stringContaining("Oli Example") as string } });
  expect((await mia.markup(photo)).marks).toEqual([pen, note]);
});

it("lets only one of two first saves through when they arrive together", async () => {
  const answers = await Promise.all([mia.save(photo, [pen], null), oli.save(photo, [note], null)]);
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(await layers(photo)).toHaveLength(1);
});

it("clears the layer, and tells a person still drawing on it", async () => {
  const saved = (await (await mia.save(photo, [pen], null)).json()) as Photo;
  const cleared = await oli.save(photo, [], saved.markedUpAt);
  expect(((await cleared.json()) as Photo).markedUpAt).toBeNull();
  expect(await layers(photo)).toEqual([]);
  const late = await mia.save(photo, [pen, note], saved.markedUpAt);
  expect(late.status).toBe(409);
  expect(await late.json()).toMatchObject({ error: { message: expect.stringContaining("was cleared") as string } });
  // Saving nothing over nothing leaves no trace.
  expect((await mia.save(photo, [], null)).status).toBe(200);
  expect(await layers(photo)).toEqual([]);
});

it("takes markup from those who may edit the gallery, and for its own photos only", async () => {
  expect((await stan.save(photo, [pen], null)).status).toBe(403);
  const [kitchen] = await storePhotos(db, ids.mia, [{ group: "kitchen" }]);
  expect((await mia.save(kitchen, [pen], null)).status).toBe(400);
  expect((await mia.send("GET", `/api/photos/${crypto.randomUUID()}/markup`)).status).toBe(404);
  expect((await mia.save(photo, [{ id: "box", type: "rectangle" }], null)).status).toBe(400);
  expect(await layers(photo)).toEqual([]);
});

it("closes the markup of Bar Inventory's photos with its gallery", async () => {
  await mia.save(photo, [pen], null);
  const [saved] = await db.select({ hidden: schema.roleNavHidden.hidden }).from(schema.roleNavHidden).where(eq(schema.roleNavHidden.role, "staff"));
  const hide = (hidden: string[]) => db.insert(schema.roleNavHidden).values({ role: "staff", hidden })
    .onConflictDoUpdate({ target: schema.roleNavHidden.role, set: { hidden } });
  await hide([...(saved?.hidden ?? []), "inventory.bar"]);
  try {
    expect((await stan.send("GET", `/api/photos/${photo}/markup`)).status).toBe(404);
  } finally {
    await hide(saved?.hidden ?? []);
  }
  expect((await stan.markup(photo)).marks).toEqual([pen]);
});
