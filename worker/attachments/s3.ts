import type { Bindings, FileStore } from "../bindings";
// Imports name the .ts file: the nightly file backup (scripts/backup-files.mjs)
// runs this module directly under Node.
import { encodePath, sha256Hex, signRequest } from "./presign.ts";
import { ServiceError } from "../errors.ts";

// A minimal S3 client over fetch: the object operations Flowbase
// needs, signed with SigV4. Used for Supabase Storage's S3 endpoint by the
// Worker and for the nightly file backup's off-site copy.
export type S3Target = {
  // Endpoint URL including any base path, e.g.
  // https://<ref>.storage.supabase.co/storage/v1/s3
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export type S3Object = { bytes: ArrayBuffer; contentType?: string };
// etag: the object's ETag without quotes, when the listing has one.
export type S3ListEntry = { key: string; size: number; etag?: string };

// S3's limit for one DeleteObjects request.
export const S3_DELETE_BATCH = 1000;

export class S3Error extends ServiceError {
  readonly operation: string;
  readonly status: number;
  // Plain fields, not constructor parameter properties, which Node can't strip.
  constructor(operation: string, status: number) {
    // Status and operation only: never the URL's signature or the secret.
    super(`File storage ${operation} failed (${status}).`);
    this.name = "S3Error";
    this.operation = operation;
    this.status = status;
  }
}

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const encoder = new TextEncoder();
const xmlEscape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const xmlUnescape = (value: string) =>
  value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tagValues = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((match) => xmlUnescape(match[1]));
const base64 = (bytes: ArrayBuffer) => {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

export function s3Client(target: S3Target, fetcher: typeof fetch = (input, init) => fetch(input, init)) {
  const endpoint = new URL(target.endpoint);
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  const objectPath = (key?: string) =>
    encodePath(`${basePath}/${target.bucket}${key === undefined ? "" : `/${key}`}`);
  async function send(
    operation: string,
    method: "GET" | "HEAD" | "PUT" | "POST" | "DELETE",
    path: string,
    options: { query?: Record<string, string>; headers?: Record<string, string>; body?: Uint8Array<ArrayBuffer> } = {},
  ) {
    const signed = await signRequest({
      method,
      host: endpoint.host,
      path,
      region: target.region,
      accessKeyId: target.accessKeyId,
      secretAccessKey: target.secretAccessKey,
      now: new Date(),
      query: options.query,
      headers: options.headers,
      payloadHash: options.body ? await sha256Hex(options.body) : EMPTY_SHA256,
    });
    const url = `${endpoint.protocol}//${signed.url.slice("https://".length)}`;
    let response: Response;
    try {
      response = await fetcher(url, { method, headers: signed.headers, body: options.body });
    } catch {
      throw new S3Error(operation, 0);
    }
    return response;
  }
  return {
    async head(key: string): Promise<{ size: number; contentType?: string } | null> {
      const response = await send("head", "HEAD", objectPath(key));
      if (response.status === 404) return null;
      if (!response.ok) throw new S3Error("head", response.status);
      return {
        size: Number(response.headers.get("content-length") ?? 0),
        contentType: response.headers.get("content-type") ?? undefined,
      };
    },
    async get(key: string): Promise<S3Object | null> {
      const response = await send("get", "GET", objectPath(key));
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok) throw new S3Error("get", response.status);
      return {
        bytes: await response.arrayBuffer(),
        contentType: response.headers.get("content-type") ?? undefined,
      };
    },
    async put(key: string, bytes: ArrayBuffer, contentType?: string) {
      const body = new Uint8Array(bytes);
      const response = await send("put", "PUT", objectPath(key), {
        body,
        headers: contentType ? { "content-type": contentType } : undefined,
      });
      await response.body?.cancel();
      if (!response.ok) throw new S3Error("put", response.status);
    },
    // DeleteObjects: one request per 1000 keys, so a cleanup batch stays far
    // inside the Worker's subrequest limit.
    async deleteMany(keys: string[]) {
      for (let at = 0; at < keys.length; at += S3_DELETE_BATCH) {
        const batch = keys.slice(at, at + S3_DELETE_BATCH);
        const xml = `<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${
          batch.map((key) => `<Object><Key>${xmlEscape(key)}</Key></Object>`).join("")}</Delete>`;
        const body = new Uint8Array(encoder.encode(xml));
        const response = await send("delete", "POST", objectPath(), {
          query: { delete: "" },
          body,
          headers: {
            "content-type": "application/xml",
            "x-amz-checksum-sha256": base64(await crypto.subtle.digest("SHA-256", body)),
          },
        });
        const text = await response.text();
        if (!response.ok || /<Error>/.test(text)) throw new S3Error("delete", response.ok ? 500 : response.status);
      }
    },
    // ListObjectsV2, one page at a time (copy script and file backup only),
    // optionally only the keys under a prefix.
    async list(continuationToken?: string, prefix?: string): Promise<{ objects: S3ListEntry[]; next?: string }> {
      const response = await send("list", "GET", objectPath(), {
        query: {
          "list-type": "2",
          ...(continuationToken ? { "continuation-token": continuationToken } : {}),
          ...(prefix ? { prefix } : {}),
        },
      });
      const text = await response.text();
      if (!response.ok) throw new S3Error("list", response.status);
      const objects = [...text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, entry]) => ({
        key: tagValues(entry, "Key")[0] ?? "",
        size: Number(tagValues(entry, "Size")[0] ?? 0),
        etag: tagValues(entry, "ETag")[0]?.replace(/"/g, "") || undefined,
      }));
      const truncated = tagValues(text, "IsTruncated")[0] === "true";
      return { objects, next: truncated ? tagValues(text, "NextContinuationToken")[0] : undefined };
    },
  };
}
export type S3Client = ReturnType<typeof s3Client>;

// The Supabase bucket settings, or null when any is missing (dev without the
// secrets, CI, local): callers then behave as "storage not configured".
export function supabaseStorageTarget(env: Partial<Bindings>): S3Target | null {
  const {
    SUPABASE_S3_ENDPOINT: endpoint,
    SUPABASE_S3_REGION: region,
    STORAGE_BUCKET: bucket,
    SUPABASE_S3_ACCESS_KEY_ID: accessKeyId,
    SUPABASE_S3_SECRET_ACCESS_KEY: secretAccessKey,
  } = env;
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, region, bucket, accessKeyId, secretAccessKey };
}

// The Worker's file store (FileStore, worker/bindings.ts) on Supabase Storage.
export function supabaseFiles(target: S3Target, fetcher?: typeof fetch): FileStore {
  const client = s3Client(target, fetcher);
  return {
    head: (key) => client.head(key).then((object) => (object ? { size: object.size } : null)),
    delete: (keys) => client.deleteMany(Array.isArray(keys) ? keys : [keys]),
    get: async (key) => {
      const object = await client.get(key);
      return object
        ? { arrayBuffer: async () => object.bytes, httpMetadata: { contentType: object.contentType } }
        : null;
    },
    put: (key, value, options) => client.put(key, value, options?.httpMetadata?.contentType),
  };
}

// Applied to the Worker's env on every request and cron run: FILES is the
// Supabase Storage file store, or absent when it isn't configured.
export function withFileStorage<Env extends Partial<Bindings>>(env: Env, fetcher?: typeof fetch): Env {
  const target = supabaseStorageTarget(env);
  return { ...env, FILES: target ? supabaseFiles(target, fetcher) : undefined };
}
