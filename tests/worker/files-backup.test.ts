// @vitest-environment node
import { describe, expect, it } from "vitest";
import { s3Client } from "../../worker/attachments/s3";
import { backupFiles, formatFilesReport, unchanged } from "../../worker/attachments/files-backup";
import { fakeS3, mapStore, type StoredObject } from "./fake-s3";

// The nightly file backup against two in-memory S3 endpoints, the
// production files bucket (Supabase) and the off-site bucket (R2). Keys and bytes
// are synthetic (ADR-27).
const text = (value: string, contentType = "image/jpeg"): StoredObject => ({
  body: new TextEncoder().encode(value).buffer as ArrayBuffer,
  contentType,
});
const read = (object: StoredObject | undefined) => object && new TextDecoder().decode(object.body);
const credentials = { accessKeyId: "id", secretAccessKey: "secret" };

function world(options: { failGet?: string } = {}) {
  const files = new Map<string, StoredObject>([
    ["venue/v1/a1/thumb.jpg", text("thumb-1")],
    ["venue/v1/a1/display.jpg", text("display-1")],
    ["beo/e1/ap1/beo.pdf", text("%PDF-1", "application/pdf")],
  ]);
  // The off-site bucket also holds the encrypted dumps, which the file backup
  // must neither copy nor count.
  const offsite = new Map<string, StoredObject>([
    ["production/flowbase-2026-12-07T071503Z.dump.age", text("age-encrypted", "application/octet-stream")],
  ]);
  const sbFake = fakeS3(mapStore(files), {
    bucket: "files", basePath: "/storage/v1/s3", region: "us-east-1", pageSize: 2,
    fail: (request) => request.method === "GET" && request.key === options.failGet ? 500 : undefined,
  });
  const r2Fake = fakeS3(mapStore(offsite), { bucket: "flowbase-backups", region: "auto", pageSize: 2 });
  const source = s3Client(
    { endpoint: "https://ref.storage.supabase.co/storage/v1/s3", region: "us-east-1", bucket: "files", ...credentials },
    sbFake.fetch,
  );
  const target = s3Client(
    { endpoint: "https://acct.r2.cloudflarestorage.com", region: "auto", bucket: "flowbase-backups", ...credentials },
    r2Fake.fetch,
  );
  return { files, offsite, sbFake, r2Fake, run: () => backupFiles({ source, target }) };
}
const deletes = (requests: { method: string; query: string }[]) =>
  requests.filter((request) => request.method === "DELETE" || request.query.includes("delete"));

describe("nightly file backup", () => {
  it("copies every object under files/ on the first run, and none on an unchanged second run", async () => {
    const w = world();
    expect(await w.run()).toEqual({ seen: 3, copied: 3, skipped: 0, failed: [] });
    expect(read(w.offsite.get("files/venue/v1/a1/display.jpg"))).toBe("display-1");
    expect(w.offsite.get("files/beo/e1/ap1/beo.pdf")?.contentType).toBe("application/pdf");
    expect(w.offsite.has("production/flowbase-2026-12-07T071503Z.dump.age")).toBe(true);
    expect(await w.run()).toEqual({ seen: 3, copied: 0, skipped: 3, failed: [] });
    // Only the production bucket is read; nothing is written there.
    expect(w.sbFake.requests.filter((request) => request.method !== "GET")).toEqual([]);
  });

  it("copies a new or changed file on the next run, and keeps a deleted one", async () => {
    const w = world();
    await w.run();
    w.files.set("venue/v2/a9/new.jpg", text("new-upload"));
    w.files.set("venue/v1/a1/thumb.jpg", text("thumb-1-larger"));
    w.files.delete("beo/e1/ap1/beo.pdf");
    expect(await w.run()).toEqual({ seen: 3, copied: 2, skipped: 1, failed: [] });
    expect(read(w.offsite.get("files/venue/v2/a9/new.jpg"))).toBe("new-upload");
    expect(read(w.offsite.get("files/venue/v1/a1/thumb.jpg"))).toBe("thumb-1-larger");
    expect(read(w.offsite.get("files/beo/e1/ap1/beo.pdf"))).toBe("%PDF-1");
    expect(deletes(w.r2Fake.requests)).toEqual([]);
  });

  it("lists a failed copy by key and copies the rest", async () => {
    const w = world({ failGet: "venue/v1/a1/display.jpg" });
    const report = await w.run();
    expect(report).toMatchObject({ seen: 3, copied: 2, skipped: 0 });
    expect(report.failed).toEqual([{ key: "venue/v1/a1/display.jpg", reason: "File storage get failed (500)." }]);
    expect(formatFilesReport(report)).toBe(
      "Files: 3 seen, 2 copied, 0 unchanged, 1 failed.\n  failed: venue/v1/a1/display.jpg (File storage get failed (500).)",
    );
  });

  it("compares plain MD5 ETags when both sides have one, otherwise the size", () => {
    const md5 = "0123456789abcdef0123456789abcdef";
    expect(unchanged({ key: "a", size: 4, etag: md5 }, { key: "files/a", size: 4, etag: md5.toUpperCase() })).toBe(true);
    expect(unchanged({ key: "a", size: 4, etag: md5 }, { key: "files/a", size: 4, etag: "fedcba9876543210fedcba9876543210" })).toBe(false);
    // A multipart ETag can't be compared across providers: same size counts as unchanged.
    expect(unchanged({ key: "a", size: 4, etag: `${md5}-2` }, { key: "files/a", size: 4, etag: md5 })).toBe(true);
    expect(unchanged({ key: "a", size: 4 }, { key: "files/a", size: 5 })).toBe(false);
    expect(unchanged({ key: "a", size: 4 }, undefined)).toBe(false);
  });
});
