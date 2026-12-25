// AWS Signature V4 query-string presigning (S3-compatible), used for Supabase
// Storage's short-lived upload and download links (ADR-28). The Worker never
// handles file bytes: it signs URLs and the browser talks to storage directly.
const encoder = new TextEncoder();

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
const sha256 = async (value: string) =>
  hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const hmacKey = (key: ArrayBuffer | Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const hmac = (key: CryptoKey, value: string) => crypto.subtle.sign("HMAC", key, encoder.encode(value));

// RFC 3986 encoding, as SigV4 requires.
const encode = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
export const encodePath = (path: string) =>
  path.split("/").map(encode).join("/");

export type PresignInput = {
  method: "GET" | "PUT";
  host: string;
  // Already-encoded absolute path, e.g. "/bucket/key".
  path: string;
  region: string;
  service?: string;
  accessKeyId: string;
  secretAccessKey: string;
  expiresIn: number;
  now: Date;
  // Extra headers the request must send exactly (signed), e.g. content-length.
  headers?: Record<string, string>;
  // Extra query parameters, signed with the rest (the
  // response-content-disposition and response-content-type overrides).
  query?: Record<string, string>;
};

export async function presignUrl(input: PresignInput) {
  const service = input.service ?? "s3";
  const amzDate = input.now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${input.region}/${service}/aws4_request`;
  const headers = Object.fromEntries(
    Object.entries({ host: input.host, ...input.headers }).map(
      ([name, value]) => [name.toLowerCase(), value.trim()],
    ),
  );
  const headerNames = Object.keys(headers).sort();
  const signedHeaders = headerNames.join(";");
  const query = Object.entries({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${input.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(input.expiresIn),
    "X-Amz-SignedHeaders": signedHeaders,
    ...input.query,
  })
    .map(([key, value]) => `${encode(key)}=${encode(value)}`)
    .sort()
    .join("&");
  const canonicalRequest = [
    input.method,
    input.path,
    query,
    headerNames.map((name) => `${name}:${headers[name]}\n`).join(""),
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256(canonicalRequest),
  ].join("\n");
  const signature = await sign(input.secretAccessKey, date, input.region, service, stringToSign);
  return `https://${input.host}${input.path}?${query}&X-Amz-Signature=${signature}`;
}

async function makeSigningKey(secretAccessKey: string, date: string, region: string, service: string) {
  // Copied into a plain ArrayBuffer-backed array for both DOM and Workers types.
  let key = await hmacKey(new Uint8Array(encoder.encode(`AWS4${secretAccessKey}`)));
  for (const part of [date, region, service, "aws4_request"])
    key = await hmacKey(await hmac(key, part));
  return key;
}

// The day's key, made once and kept with what it was made from. The promise is
// kept, not the finished key, so links signed at the same time share it.
let keyCache: { madeFrom: string; key: Promise<CryptoKey> } | null = null;
function signingKey(...from: Parameters<typeof makeSigningKey>) {
  const madeFrom = JSON.stringify(from);
  if (keyCache?.madeFrom !== madeFrom) {
    const made = { madeFrom, key: makeSigningKey(...from) };
    keyCache = made;
    // A key that couldn't be made is made again by the next link.
    made.key.catch(() => { if (keyCache === made) keyCache = null; });
  }
  return keyCache.key;
}

async function sign(secretAccessKey: string, date: string, region: string, service: string, stringToSign: string) {
  return hex(await hmac(await signingKey(secretAccessKey, date, region, service), stringToSign));
}

export const sha256Hex = async (body: ArrayBuffer | Uint8Array<ArrayBuffer>) =>
  hex(await crypto.subtle.digest("SHA-256", body));

export type SignedRequestInput = {
  method: "GET" | "HEAD" | "PUT" | "POST" | "DELETE";
  host: string;
  // Already-encoded absolute path, e.g. "/storage/v1/s3/bucket/key".
  path: string;
  region: string;
  service?: string;
  accessKeyId: string;
  secretAccessKey: string;
  now: Date;
  // Unencoded query parameters (e.g. { delete: "" } or list-type=2).
  query?: Record<string, string>;
  // Extra headers to send and sign, e.g. content-type.
  headers?: Record<string, string>;
  // Hex SHA-256 of the body ("" body when absent).
  payloadHash: string;
};

// AWS Signature V4 with the Authorization header, for the Worker's and the copy
// script's own requests to an S3 endpoint. Returns the URL
// and every header the request must send.
export async function signRequest(input: SignedRequestInput) {
  const service = input.service ?? "s3";
  const amzDate = input.now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${input.region}/${service}/aws4_request`;
  const headers = Object.fromEntries(
    Object.entries({
      host: input.host,
      "x-amz-content-sha256": input.payloadHash,
      "x-amz-date": amzDate,
      ...input.headers,
    }).map(([name, value]) => [name.toLowerCase(), value.trim()]),
  );
  const headerNames = Object.keys(headers).sort();
  const signedHeaders = headerNames.join(";");
  const query = Object.entries(input.query ?? {})
    .map(([key, value]) => `${encode(key)}=${encode(value)}`)
    .sort()
    .join("&");
  const canonicalRequest = [
    input.method,
    input.path,
    query,
    headerNames.map((name) => `${name}:${headers[name]}\n`).join(""),
    signedHeaders,
    input.payloadHash,
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(canonicalRequest)].join("\n");
  const signature = await sign(input.secretAccessKey, date, input.region, service, stringToSign);
  // fetch sets Host itself.
  const sent = Object.fromEntries(Object.entries(headers).filter(([name]) => name !== "host"));
  return {
    url: `https://${input.host}${input.path}${query ? `?${query}` : ""}`,
    headers: {
      ...sent,
      authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}
