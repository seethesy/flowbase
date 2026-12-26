import { afterAll, beforeAll, expect, it, vi } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import { eventAlbumId, type EventContent } from "../../../shared/content";
import { storePhotos } from "../stored-photos";

// No request of the photo pages signs more than 300 file links, however long the
// album, the list of albums, the gallery or the event's files are.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = {
  STORAGE_BUCKET: "files", SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3", SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key", SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
};
const me = "c7100000-0000-4000-8000-000000000001";
const captureError = vi.fn();
const app = createApp({ withDb, captureError, resolveActor: async () => ({ userId: me, role: "admin" }) });

const clear = async () => {
  await db.execute(sql`delete from attachments where created_by = ${me}`);
  await db.execute(sql`delete from events where title like 'Synthetic links event%'`);
};
let events: { id: string }[];
let photos: string[];
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await clear();
  events = await db.insert(schema.events).values(Array.from({ length: 150 }, (_, index) =>
    ({ title: `Synthetic links event ${index}`, startsAt: new Date(Date.UTC(2027, 0, 1 + index, 20)) }))).returning({ id: schema.events.id });
  const many = <Row,>(make: (index: number) => Row) => Array.from({ length: 150 }, (_, index) => make(index));
  photos = await storePhotos(db, me, many(() => ({ recordType: "event", recordId: events[0].id, group: "" })));
  await storePhotos(db, me, many(() => ({ recordType: "event", recordId: events[0].id, group: "", docType: "other" as const,
    variants: [{ name: "original" as const, key: "synthetic/plan.pdf", contentType: "application/pdf", size: 90_000 }] })));
  await storePhotos(db, me, events.slice(1).map((event) => ({ recordType: "event", recordId: event.id })));
  await storePhotos(db, me, many(() => ({ group: "kitchen" })));
});
afterAll(async () => {
  await clear();
  await client.end();
});

// The links in one answer.
async function ask(path: string, body?: unknown) {
  const response = await app.request(path, body ? { method: "POST", body: JSON.stringify(body) } : {}, env);
  expect(response.status).toBe(200);
  const text = await response.text();
  return { links: text.match(/X-Amz-Signature=/g)?.length ?? 0, text, next: response.headers.get("X-Next-Cursor") };
}

it("keeps every page of the photo lists to 300 links and reports none of them", async () => {
  const album = encodeURIComponent(eventAlbumId(events[0].id));
  for (const path of [`/api/content/items?album=${album}&limit=500`, "/api/content/albums?limit=500", "/api/photos?area=kitchen&limit=500"]) {
    let cursor: string | null = null, links = 0;
    do {
      const page = await ask(cursor ? `${path}&cursor=${encodeURIComponent(cursor)}` : path);
      expect(page.links, path).toBeLessThanOrEqual(300);
      links += page.links;
      cursor = page.next;
    } while (cursor);
    // The whole list was walked: 150 rows at the least, each with a link.
    expect(links, path).toBeGreaterThanOrEqual(150);
  }
  let cursor: string | null = null, items = 0;
  do {
    const page = await ask(`/api/content/events/${events[0].id}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(page.links).toBeLessThanOrEqual(300);
    const content = JSON.parse(page.text) as EventContent;
    items += content.items.length;
    cursor = content.next;
  } while (cursor);
  expect(items).toBe(300);
  // A change of many items answers how many, with no link.
  expect(await ask("/api/content/status", { ids: photos, status: "posted" })).toMatchObject({ links: 0, text: JSON.stringify({ changed: 150 }) });
  expect(captureError).not.toHaveBeenCalled();
});
