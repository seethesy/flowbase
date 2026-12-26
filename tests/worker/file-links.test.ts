// @vitest-environment node
import { drizzle } from "drizzle-orm/pg-proxy";
import { expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import { ManyFileLinksError } from "../../worker/attachments/link-count";
import { fileStorage } from "../../worker/attachments/storage";
import type { Db } from "../../worker/db/client";
import type { RunWithDb } from "../../worker/hono";

// A request signs a link to a stored file with its own CPU time, so one that signs
// more than 300 is reported, by its route alone.
const env = {
  STORAGE_BUCKET: "files", SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3", SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key", SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
};
const id = "36000000-0000-4000-8000-0000000000aa";

// Every request signs this many links on its way to the database.
function app(links: number, { fails = false } = {}) {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const captureError = vi.fn<(error: Error, requestId: string) => void>();
  const withDb: RunWithDb = async (_env, run) => {
    const storage = fileStorage(env);
    await Promise.all(Array.from({ length: links }, (_, index) => storage.downloadUrl(`clients/Synthetic Client/${index}.jpg`, 300, new Date())));
    if (fails) throw new Error("the database went away");
    return run(drizzle(async () => ({ rows: [] })) as unknown as Db);
  };
  const made = createApp({ withDb, captureError, isolateCaches: false,
    resolveActor: async () => ({ userId: "36000000-0000-4000-8000-000000000003", role: "admin", employmentType: "full_time" }) });
  const reports = () => captureError.mock.calls.filter(([error]) => error instanceof ManyFileLinksError);
  return { reports, ask: (path: string, method = "GET") => made.request(path, { method }, env) };
}

it("reports a request at its 301st link, once per route, and answers as before", async () => {
  const { reports, ask } = app(301);
  const plain = app(0);
  const response = await ask(`/api/roles?of=${id}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(await (await plain.ask("/api/roles")).json());
  await ask("/api/roles");
  expect(reports()).toHaveLength(1);
  const [error, requestId] = reports()[0];
  expect(error.message).toBe("GET /api/roles signed more than 300 file links");
  expect(requestId).toBe(response.headers.get("X-Request-ID"));

  // A write is reported too, by the pattern of its address.
  await ask(`/api/photos/${id}/archive`, "POST");
  expect(reports()[1][0].message).toBe("POST /api/photos/:id/archive signed more than 300 file links");
  // Nothing of a file or a record is in what is sent.
  expect(JSON.stringify(reports().map(([each]) => ({ ...each, message: each.message })))).not.toMatch(/Synthetic|\.jpg|36000000/);
});

it("reports a request that fails after its links", async () => {
  const { reports, ask } = app(301, { fails: true });
  expect((await ask("/api/roles")).status).toBe(500);
  expect(reports()).toHaveLength(1);
});

it("doesn't report 300 links, and counts each request by itself", async () => {
  const { reports, ask } = app(300);
  await Promise.all([ask("/api/roles"), ask("/api/roles")]);
  await ask("/api/roles");
  expect(reports()).toEqual([]);
});
