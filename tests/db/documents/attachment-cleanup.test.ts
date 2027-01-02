import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { attachments } from "../../../worker/db/schema";
import {
  ATTACHMENT_CLEANUP_BATCH,
  cleanupAttachments,
} from "../../../worker/attachments/cleanup";
import { supabaseFiles } from "../../../worker/attachments/s3";
import { fakeS3, mapStore, type StoredObject } from "../../worker/fake-s3";

// Abandoned uploads and long-archived files leave storage.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
// Cleared before each test and again when the file ends, so no
// rows it wrote reach the next file on this database.
const clearTables = sql`truncate table photo_markups, contracts, attachments`;
beforeEach(async () => {
  await db.execute(clearTables);
});
afterAll(async () => {
  await db.execute(clearTables);
  await client.end();
});

const NOW = new Date("2026-11-08T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60_000);
const daysAgo = (days: number) => hoursAgo(days * 24);

const files = () => {
  const deleted: string[] = [];
  return {
    deleted,
    FILES: {
      head: async () => null,
      delete: vi.fn(async (keys: string | string[]) => {
        deleted.push(...(Array.isArray(keys) ? keys : [keys]));
      }),
    },
  };
};

const add = async (
  name: string,
  values: Partial<typeof attachments.$inferInsert> = {},
) => {
  const [row] = await db
    .insert(attachments)
    .values({
      recordType: "venue",
      recordId: crypto.randomUUID(),
      fileName: `${name}.jpg`,
      variants: [
        { name: "thumb", key: `venue/x/${name}/thumb.jpg`, contentType: "image/jpeg", size: 1 },
        { name: "display", key: `venue/x/${name}/display.jpg`, contentType: "image/jpeg", size: 2 },
      ],
      ...values,
    })
    .returning();
  return row;
};
const names = async () =>
  (await db.select().from(attachments)).map((row) => row.fileName.replace(".jpg", "")).sort();

it("removes a pending upload older than 24 hours with its objects, and keeps a newer one", async () => {
  await add("abandoned", { status: "pending", createdAt: hoursAgo(25) });
  await add("in-flight", { status: "pending", createdAt: hoursAgo(23) });
  await add("ready-old", { status: "ready", createdAt: daysAgo(400) });
  const env = files();

  expect(await cleanupAttachments(db, env, NOW)).toEqual({
    abandonedUploadsRemoved: 1,
    archivedAttachmentsRemoved: 0,
  });

  expect(env.deleted.sort()).toEqual([
    "venue/x/abandoned/display.jpg",
    "venue/x/abandoned/thumb.jpg",
  ]);
  expect(await names()).toEqual(["in-flight", "ready-old"]);
});

it("removes an attachment archived more than 365 days ago, and keeps a more recent one", async () => {
  await add("archived-long", { status: "ready", archivedAt: daysAgo(366) });
  await add("archived-recent", { status: "ready", archivedAt: daysAgo(364) });
  const env = files();

  expect(await cleanupAttachments(db, env, NOW)).toEqual({
    abandonedUploadsRemoved: 0,
    archivedAttachmentsRemoved: 1,
  });

  expect(env.deleted).toContain("venue/x/archived-long/thumb.jpg");
  expect(env.deleted).not.toContain("venue/x/archived-recent/thumb.jpg");
  expect(await names()).toEqual(["archived-recent"]);
});

it("keeps the row when the objects can't be deleted, so the next run retries", async () => {
  await add("abandoned", { status: "pending", createdAt: hoursAgo(30) });
  const env = { FILES: { head: async () => null, delete: async () => { throw new Error("storage down"); } } };
  await expect(cleanupAttachments(db, env, NOW)).rejects.toThrow("storage down");
  expect(await names()).toEqual(["abandoned"]);
});

it("does nothing without the file store", async () => {
  await add("abandoned", { status: "pending", createdAt: hoursAgo(30) });
  expect(await cleanupAttachments(db, {}, NOW)).toEqual({
    abandonedUploadsRemoved: 0,
    archivedAttachmentsRemoved: 0,
  });
  expect(await names()).toEqual(["abandoned"]);
});

it("works through a backlog one batch per run", async () => {
  for (let index = 0; index < ATTACHMENT_CLEANUP_BATCH + 5; index += 1)
    await add(`orphan-${index}`, { status: "pending", createdAt: hoursAgo(48) });
  const env = files();
  const first = await cleanupAttachments(db, env, NOW);
  expect(first.abandonedUploadsRemoved).toBe(ATTACHMENT_CLEANUP_BATCH);
  const second = await cleanupAttachments(db, env, NOW);
  expect(second.abandonedUploadsRemoved).toBe(5);
  expect(await names()).toEqual([]);
});

// On Supabase Storage a full batch (25 attachments, two objects
// each) costs one DeleteObjects request, far inside the Worker's 50 subrequests.
it("removes a full batch from Supabase Storage in no more than 3 storage requests", async () => {
  const objects = new Map<string, StoredObject>();
  for (let index = 0; index < ATTACHMENT_CLEANUP_BATCH; index += 1) {
    const row = await add(`orphan-${index}`, { status: "pending", createdAt: hoursAgo(48) });
    for (const variant of row.variants) objects.set(variant.key, { body: new ArrayBuffer(1), contentType: "image/jpeg" });
  }
  const s3 = fakeS3(mapStore(objects), { bucket: "files", basePath: "/storage/v1/s3" });
  const FILES = supabaseFiles({ endpoint: "https://project.storage.supabase.co/storage/v1/s3", region: "us-east-1",
    bucket: "files", accessKeyId: "id", secretAccessKey: "secret" }, s3.fetch);
  const summary = await cleanupAttachments(db, { FILES }, NOW);
  expect(summary.abandonedUploadsRemoved).toBe(ATTACHMENT_CLEANUP_BATCH);
  expect(objects.size).toBe(0);
  expect(s3.requests.length).toBeLessThanOrEqual(3);
  expect(await names()).toEqual([]);
});
