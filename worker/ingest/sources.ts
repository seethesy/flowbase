import type { Bindings } from "../bindings";
import type { ZodType } from "zod";
import { websiteHoneypotField, websiteInquirySchema } from "../../shared/website-inquiry";
import { thumbtackRecordId } from "./thumbtack";
import { backupRunSchema } from "../../shared/backup-runs";
import { connectRecordId } from "../../shared/signatures";

// Machine ingestion: how each outside system proves who it is and names
// its records. Secrets are Worker secrets; a comma-separated value accepts several,
// so a secret rotates by adding the new one, switching the sender, then removing the
// old one.
export const INGEST_MAX_BYTES = 256 * 1024;

// pathToken: the last path segment of POST /api/ingest/<source>/<token>, for senders
// that can't set headers (Thumbtack).
export type IngestRequest = {
  body: string;
  rawBody: Uint8Array;
  // The address it was posted to, which some senders sign along with the body.
  url: string;
  headers: Headers;
  pathToken?: string;
};
export type IngestSource = {
  authenticate: (
    request: IngestRequest,
    env: Partial<Bindings>,
  ) => Promise<boolean>;
  authenticateBeforeBody?: boolean;
  // The sender's own id for the record; undefined when it is missing.
  recordId: (request: IngestRequest, json: unknown) => string | undefined;
  // Public form sources have no credentials, so they screen what they
  // accept instead: a payload that fails the schema is refused (400), one that
  // fills the honeypot field is dropped without being stored, and a client that
  // submits too often in the window is refused (429). The limit counts stored
  // receipts, per client (a hash of the sender's IP) and across all clients.
  schema?: ZodType;
  honeypot?: string;
  rateLimit?: { windowSeconds: number; perClient: number; total: number };
};

const encode = (value: string) => new TextEncoder().encode(value);
const secretsOf = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((secret) => secret.trim())
    .filter(Boolean);

// Compares fixed-length digests so the comparison time doesn't depend on the token.
async function sameSecret(given: string, expected: string) {
  const [a, b] = await Promise.all(
    [given, expected].map(
      async (value) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", encode(value))),
    ),
  );
  let difference = 0;
  for (let index = 0; index < a.length; index += 1)
    difference |= a[index] ^ b[index];
  return difference === 0;
}

async function matchesSecret(token: string | undefined, secret: string | undefined) {
  if (!token) return false;
  let accepted = false;
  for (const expected of secretsOf(secret))
    accepted = (await sameSecret(token, expected)) || accepted;
  return accepted;
}

const bearerOf = (headers: Headers) =>
  /^Bearer (\S+)$/.exec(headers.get("Authorization") ?? "")?.[1];

export const bearerToken =
  (secret: (env: Partial<Bindings>) => string | undefined) =>
  async ({ headers, pathToken }: IngestRequest, env: Partial<Bindings>) =>
    !pathToken && matchesSecret(bearerOf(headers), secret(env));

// A long random token sent as a bearer token, in an X-Flowbase-Token header, or as
// the last path segment, for webhooks whose sender can't set headers.
export const tokenAnywhere =
  (secret: (env: Partial<Bindings>) => string | undefined) =>
  async ({ headers, pathToken }: IngestRequest, env: Partial<Bindings>) =>
    matchesSecret(
      pathToken ?? headers.get("X-Flowbase-Token") ?? bearerOf(headers),
      secret(env),
    );

// DocuSign Connect signs the raw body with each of the account's Connect keys
// (HMAC-SHA256, base64), one X-DocuSign-Signature-<n> header per key; any
// signature by a key set here is enough. The comparison is of digests, by the
// Worker's own secret check.
const hmacSignature = async (signed: Uint8Array, secret: string) => {
  const key = await crypto.subtle.importKey("raw", encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, Uint8Array.from(signed)))));
};
export const connectSignature = hmacSignature;
async function signedByConnect({ rawBody, headers, pathToken }: IngestRequest, env: Partial<Bindings>) {
  if (pathToken) return false;
  const expected = await Promise.all(secretsOf(env.DOCUSIGN_CONNECT_HMAC_KEY).map((secret) => connectSignature(rawBody, secret)));
  let accepted = false;
  // An account has at most 100 Connect keys; its headers are numbered from 1.
  for (let index = 1; index <= 100; index += 1) {
    const given = headers.get(`X-DocuSign-Signature-${index}`);
    if (!given) break;
    for (const signature of expected) accepted = (await sameSecret(given, signature)) || accepted;
  }
  return accepted;
}

const stringField = (json: unknown, field: string) => {
  if (typeof json !== "object" || json === null) return undefined;
  const value = (json as Record<string, unknown>)[field];
  return typeof value === "string" && value ? value : undefined;
};

export const ingestSources = new Map<string, IngestSource>([
  // Lead collector: one lead per request, named by its site's lead id.
  [
    "leads",
    {
      authenticate: bearerToken((env) => env.INGEST_TOKEN_LEADS),
      authenticateBeforeBody: true,
      recordId: (_request, json) => stringField(json, "sourceRecordId"),
    },
  ],
  // Lead collector run results: one per site per run.
  [
    "collector-runs",
    {
      authenticate: bearerToken((env) => env.INGEST_TOKEN_COLLECTOR || env.INGEST_TOKEN_LEADS),
      authenticateBeforeBody: true,
      recordId: (_request, json) => stringField(json, "sourceRecordId"),
    },
  ],
  [
    "actions-usage",
    {
      authenticate: bearerToken((env) => env.INGEST_TOKEN_USAGE || env.INGEST_TOKEN_LEADS),
      authenticateBeforeBody: true,
      recordId: (_request, json) => stringField(json, "sourceRecordId"),
    },
  ],
  // Nightly backup results: one per run, from the ops backup job, with
  // its own token (never INGEST_TOKEN_LEADS). The strict schema refuses unknown
  // fields with 400 before anything is stored.
  [
    "backup-runs",
    {
      authenticate: bearerToken((env) => env.INGEST_TOKEN_BACKUP),
      authenticateBeforeBody: true,
      recordId: (_request, json) => stringField(json, "runId"),
      schema: backupRunSchema,
    },
  ],
  // Thumbtack lead webhooks: one receipt per lead + event.
  [
    "thumbtack",
    {
      authenticate: tokenAnywhere((env) => env.INGEST_TOKEN_THUMBTACK),
      authenticateBeforeBody: true,
      recordId: (_request, json) => thumbtackRecordId(json),
    },
  ],
  // DocuSign Connect: one receipt per envelope and event.
  [
    "docusign",
    {
      authenticate: signedByConnect,
      recordId: (_request, json) => connectRecordId(json),
    },
  ],
  // Website inquiry form: public; each submission names itself.
  [
    "website",
    {
      authenticate: async () => true,
      authenticateBeforeBody: true,
      recordId: (_request, json) => stringField(json, "submissionId"),
      schema: websiteInquirySchema,
      honeypot: websiteHoneypotField,
      rateLimit: { windowSeconds: 600, perClient: 5, total: 100 },
    },
  ],
]);

// Square signs the webhook's address as it is set up there, followed by the raw
// body (HMAC-SHA256, base64). The address is this request's own, or the same
// path on APP_URL when a proxy changed the host on the way.
async function signedBySquare({ rawBody, headers, url, pathToken }: IngestRequest, env: Partial<Bindings>) {
  const given = headers.get("x-square-hmacsha256-signature");
  if (!given || pathToken) return false;
  const addresses = new Set([url]);
  if (env.APP_URL) addresses.add(`${env.APP_URL.replace(/\/$/, "")}${new URL(url).pathname}`);
  let accepted = false;
  for (const address of addresses)
    for (const secret of secretsOf(env.SQUARE_WEBHOOK_SIGNATURE_KEY))
      accepted = (await sameSecret(given, await hmacSignature(Uint8Array.from([...encode(address), ...rawBody]), secret))) || accepted;
  return accepted;
}

// Webhooks of services Flowbase calls itself, at POST /api/webhooks/<source>.
export const webhookSources = new Map<string, IngestSource>([
  // Square: one receipt per event, which it may send more than once.
  ["square", { authenticate: signedBySquare, recordId: (_request, json) => stringField(json, "event_id") }],
]);
