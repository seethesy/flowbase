// An in-memory S3 endpoint served through a fetch function:
// HeadObject, GetObject, PutObject, DeleteObjects and ListObjectsV2 for one
// bucket, path-style under an optional base path (Supabase's /storage/v1/s3).
// No network; every request is logged so tests can count them.
export type StoredObject = { body: ArrayBuffer; contentType: string };
export type S3Store = {
  get: (key: string) => StoredObject | undefined;
  set: (key: string, value: StoredObject) => void;
  delete: (key: string) => void;
  keys: () => Iterable<string>;
};
export const mapStore = (map: Map<string, StoredObject>): S3Store => ({
  get: (key) => map.get(key),
  set: (key, value) => void map.set(key, value),
  delete: (key) => void map.delete(key),
  keys: () => map.keys(),
});
export type FakeS3Request = { method: string; key: string | null; query: string; authorization: string | null };
export type FakeS3Options = {
  bucket: string;
  basePath?: string;
  region?: string;
  // ListObjectsV2 page size (S3 allows up to 1000).
  pageSize?: number;
  // Answer this status instead of serving the request.
  fail?: (request: FakeS3Request) => number | undefined;
  // Bytes served by GetObject in place of the stored ones (a corrupted read).
  tamper?: (key: string, body: ArrayBuffer) => ArrayBuffer;
};

const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unescape = (value: string) =>
  value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export function fakeS3(store: S3Store, options: FakeS3Options) {
  const requests: FakeS3Request[] = [];
  const prefix = `${options.basePath ?? ""}/${options.bucket}`;
  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const path = decodeURIComponent(url.pathname);
    const key = path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : null;
    const request = { method, key, query: url.search, authorization: headers.get("authorization") };
    requests.push(request);
    if (path !== prefix && key === null) return new Response("<Error><Code>NoSuchBucket</Code></Error>", { status: 404 });
    const credential = /Credential=[^/]+\/\d{8}\/([^/]+)\/s3\/aws4_request/.exec(request.authorization ?? "");
    if (!credential || (options.region && credential[1] !== options.region))
      return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
    const failed = options.fail?.(request);
    if (failed) return new Response("<Error><Code>InternalError</Code></Error>", { status: failed });
    const body = init?.body === undefined || init.body === null
      ? new ArrayBuffer(0)
      : await new Response(init.body as BodyInit).arrayBuffer();
    if (method === "POST" && url.searchParams.has("delete")) {
      const xml = new TextDecoder().decode(body);
      for (const [, name] of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) store.delete(unescape(name));
      return new Response("<DeleteResult></DeleteResult>", { status: 200 });
    }
    if (method === "GET" && key === null) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const all = [...store.keys()].filter((name) => name.startsWith(prefix)).sort();
      const start = Number(url.searchParams.get("continuation-token") ?? 0);
      const size = options.pageSize ?? 1000;
      const page = all.slice(start, start + size);
      const truncated = start + size < all.length;
      return new Response(
        `<ListBucketResult><IsTruncated>${truncated}</IsTruncated>${page.map((name) =>
          `<Contents><Key>${escape(name)}</Key><Size>${store.get(name)!.body.byteLength}</Size></Contents>`).join("")}${
          truncated ? `<NextContinuationToken>${start + size}</NextContinuationToken>` : ""}</ListBucketResult>`,
        { status: 200 },
      );
    }
    if (key === null) return new Response(null, { status: 400 });
    const object = store.get(key);
    if (method === "PUT") {
      store.set(key, { body, contentType: headers.get("content-type") ?? "" });
      return new Response(null, { status: 200 });
    }
    if (method === "HEAD")
      return object
        ? new Response(null, { status: 200, headers: { "content-length": String(object.body.byteLength), "content-type": object.contentType } })
        : new Response(null, { status: 404 });
    if (method === "GET") {
      if (!object) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      const served = options.tamper ? options.tamper(key, object.body) : object.body;
      return new Response(served, { status: 200, headers: { "content-type": object.contentType } });
    }
    return new Response(null, { status: 405 });
  };
  return { fetch: handler as typeof fetch, requests };
}
