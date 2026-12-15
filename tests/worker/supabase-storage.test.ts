// @vitest-environment node
import { describe, expect, it } from "vitest";
import { signRequest } from "../../worker/attachments/presign";
import {
  S3Error,
  s3Client,
  supabaseFiles,
  supabaseStorageTarget,
  withFileStorage,
} from "../../worker/attachments/s3";
import type { Bindings } from "../../worker/bindings";
import { fakeS3, mapStore, type StoredObject } from "./fake-s3";

// server-side file operations against Supabase Storage's S3 endpoint.
const SECRET = "supabase-secret-access-key-value";
const settings = {
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://project.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key-id",
  SUPABASE_S3_SECRET_ACCESS_KEY: SECRET,
};
const target = supabaseStorageTarget(settings)!;
const setup = (options: Partial<Parameters<typeof fakeS3>[1]> = {}) => {
  const objects = new Map<string, StoredObject>();
  const s3 = fakeS3(mapStore(objects), { bucket: "files", basePath: "/storage/v1/s3", region: "us-east-1", ...options });
  return { objects, s3, files: supabaseFiles(target, s3.fetch) };
};
const bytes = (...values: number[]) => new Uint8Array(values).buffer;

it("signs a request the way AWS's published header-auth example does", async () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html (GET Object)
  const signed = await signRequest({
    method: "GET",
    host: "examplebucket.s3.amazonaws.com",
    path: "/test.txt",
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    now: new Date("2013-05-24T00:00:00Z"),
    headers: { range: "bytes=0-9" },
    payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  });
  expect(signed.headers.authorization).toBe(
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
      "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
      "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
});

describe("the Worker's file store", () => {
  it("is always Supabase Storage, and absent when a setting is missing", () => {
    const env: Partial<Bindings> = settings;
    expect(withFileStorage(env).FILES).toBeDefined();
    for (const name of Object.keys(settings))
      expect(withFileStorage({ ...env, [name]: undefined }).FILES).toBeUndefined();
  });
});

describe("Supabase backend", () => {
  it("heads an object's size and answers null for a missing one", async () => {
    const { objects, files, s3 } = setup();
    objects.set("venue/v1/a1/display.jpg", { body: bytes(1, 2, 3, 4), contentType: "image/jpeg" });
    expect(await files.head("venue/v1/a1/display.jpg")).toEqual({ size: 4 });
    expect(await files.head("venue/v1/a1/missing.jpg")).toBeNull();
    expect(s3.requests.map((request) => [request.method, request.key])).toEqual([
      ["HEAD", "venue/v1/a1/display.jpg"],
      ["HEAD", "venue/v1/a1/missing.jpg"],
    ]);
  });

  it("puts then gets the same bytes and content type, under the unchanged key", async () => {
    const { objects, files } = setup();
    const key = "beo/e1/ap1/beo.pdf";
    await files.put!(key, bytes(37, 80, 68, 70), { httpMetadata: { contentType: "application/pdf" } });
    expect(objects.get(key)?.contentType).toBe("application/pdf");
    const object = await files.get!(key);
    expect(new Uint8Array(await object!.arrayBuffer())).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(object!.httpMetadata?.contentType).toBe("application/pdf");
    expect(await files.get!("beo/e1/ap1/other.pdf")).toBeNull();
  });

  it("deletes several keys, including one with characters XML must escape, in one request", async () => {
    const { objects, files, s3 } = setup();
    const keys = ["a/1/x/original.pdf", "a/1/y/thumb.jpg", "a/1/z/it's & <ok>.pdf"];
    for (const key of keys) objects.set(key, { body: bytes(1), contentType: "" });
    objects.set("a/1/keep.pdf", { body: bytes(1), contentType: "" });
    await files.delete(keys);
    expect([...objects.keys()]).toEqual(["a/1/keep.pdf"]);
    await files.delete("a/1/keep.pdf");
    expect(objects.size).toBe(0);
    expect(s3.requests.filter((request) => request.method === "POST")).toHaveLength(2);
  });

  it("deletes a cleanup batch of 25 attachments (several objects each) in one request", async () => {
    const { objects, files, s3 } = setup();
    const keys = Array.from({ length: 25 }, (_, i) =>
      ["thumb.jpg", "display.jpg", "original.pdf"].map((name) => `venue/v/${i}/${name}`)).flat();
    for (const key of keys) objects.set(key, { body: bytes(1), contentType: "" });
    await files.delete(keys);
    expect(objects.size).toBe(0);
    expect(s3.requests.length).toBeLessThanOrEqual(3);
  });

  it("splits more than 1000 keys into DeleteObjects batches", async () => {
    const { files, s3 } = setup();
    await files.delete(Array.from({ length: 1001 }, (_, i) => `k/${i}`));
    expect(s3.requests).toHaveLength(2);
  });

  it("turns a Supabase error into a storage error that never carries the secret", async () => {
    const { files } = setup({ fail: () => 500 });
    const failure = await files.head("a/b.jpg").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(S3Error);
    expect(String((failure as Error).message)).toBe("File storage head failed (500).");
    expect(JSON.stringify(failure)).not.toContain(SECRET);
    await expect(files.delete(["a/b.jpg"])).rejects.toThrow("File storage delete failed (500).");
    const offline = supabaseFiles(target, async () => { throw new TypeError(`fetch failed for ${SECRET}`); });
    const error: unknown = await offline.get!("a/b.jpg").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(S3Error);
    expect((error as Error).message).not.toContain(SECRET);
  });

  it("sends the secret nowhere: not in the URL and not in any header", async () => {
    const seen: string[] = [];
    const client = s3Client(target, async (input, init) => {
      seen.push(String(input), JSON.stringify(init?.headers));
      return new Response(null, { status: 404 });
    });
    await client.head("a/b.jpg");
    expect(seen.join(" ")).not.toContain(SECRET);
    expect(seen[0]).toBe("https://project.storage.supabase.co/storage/v1/s3/files/a/b.jpg");
  });

  it("lists every object across pages", async () => {
    const { objects, s3 } = setup({ pageSize: 2 });
    for (const key of ["a", "b", "c", "d", "e"]) objects.set(key, { body: bytes(1, 2), contentType: "" });
    const client = s3Client(target, s3.fetch);
    const seen: string[] = [];
    let token: string | undefined;
    do {
      const page = await client.list(token);
      seen.push(...page.objects.map((object) => object.key));
      token = page.next;
    } while (token);
    expect(seen).toEqual(["a", "b", "c", "d", "e"]);
  });
});
