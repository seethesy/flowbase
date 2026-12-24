import { verifyTurnstile } from "../../ingest/turnstile";
import { Hono } from "hono";
import {
  fail,
  runDb,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import { deliveryReportOf, verifyEmailEvent } from "../../ingest/email-events";
import { storeReceipt } from "../../ingest/receipts";
import { applyDeliveryReport } from "../../records/sales/client-emails";
import { unchanged } from "../../realtime";
import {
  INGEST_MAX_BYTES,
  ingestSources,
  webhookSources,
  type IngestSource,
} from "../../ingest/sources";

// A short hash of the sender's IP: enough to count one client's submissions
// without keeping the address.
async function clientKeyOf(headers: Headers) {
  const ip = headers.get("CF-Connecting-IP") ?? "unknown";
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`flowbase:${ip}`)),
  );
  return Array.from(digest.slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The request's body, or null when it is over the size limit.
async function readBody(c: AppContext): Promise<Uint8Array | null> {
  const reader = c.req.raw.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > INGEST_MAX_BYTES) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const rawBody = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    rawBody.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return rawBody;
}

// Takes one message from an outside system. Nothing is stored unless the sender
// authenticates, the payload fits the size limit, and it names its record.
const receiver = (withDb: RunWithDb | undefined, sources: Map<string, IngestSource>) =>
  async (c: AppContext) => {
    const name = c.req.param("source") ?? "";
    const source = sources.get(name);
    if (!source) return fail(c, 404, "NOT_FOUND", "API route not found.");
    const tooLarge = () =>
      fail(c, 413, "PAYLOAD_TOO_LARGE", "The payload is too large.");
    if (Number(c.req.header("Content-Length") ?? 0) > INGEST_MAX_BYTES)
      return tooLarge();
    const credentials = {
      body: "",
      rawBody: new Uint8Array(),
      url: c.req.url,
      headers: c.req.raw.headers,
      pathToken: c.req.param("token"),
    };
    if (source.authenticateBeforeBody && !(await source.authenticate(credentials, c.env ?? {})))
      return fail(c, 401, "UNAUTHENTICATED", "Invalid credentials.");
    const rawBody = await readBody(c);
    if (!rawBody) return tooLarge();
    const request = {
      ...credentials,
      body: new TextDecoder().decode(rawBody),
      rawBody,
    };
    if (!source.authenticateBeforeBody && !(await source.authenticate(request, c.env ?? {})))
      return fail(c, 401, "UNAUTHENTICATED", "Invalid credentials.");
    let json: unknown;
    try {
      json = JSON.parse(request.body);
    } catch {
      return fail(c, 400, "INVALID_REQUEST", "Invalid request.");
    }
    const sourceRecordId = source.recordId(request, json);
    if (!sourceRecordId || sourceRecordId.length > 200)
      return fail(c, 400, "INVALID_REQUEST", "The record id is missing.");
    let body = request.body;
    const limit = source.rateLimit;
    const checked = source.schema?.safeParse(json);
    if (checked && !checked.success)
      return fail(
        c,
        400,
        "INVALID_REQUEST",
        checked.error.issues[0]?.message ?? "Invalid request.",
      );
    // A bot that fills the hidden field gets the normal answer and nothing is stored.
    const honeypot = source.honeypot
      ? (json as Record<string, unknown>)[source.honeypot]
      : undefined;
    if (typeof honeypot === "string" && honeypot.trim() !== "")
      return c.json({ receiptId: null, duplicate: false }, 202);
    if (name === "website" && !(await verifyTurnstile(json, c.env ?? {}, c.req.raw.headers)))
      return fail(c, 400, "INVALID_REQUEST", "Please complete the check above.");
    // Verification tokens are single-use credentials, never stored in receipts.
    if (name === "website") {
      const { turnstileToken: _token, ...payload } = json as Record<string, unknown>;
      void _token;
      json = payload;
      body = JSON.stringify(payload);
    }
    let clientKey = "";
    if (limit) {
      clientKey = await clientKeyOf(c.req.raw.headers);
      body = JSON.stringify({ ...(json as object), clientKey });
    }
    const stored = await runDb(withDb, c, (db) =>
      storeReceipt(db, { source: name, sourceRecordId, body }, limit ? { ...limit, clientKey } : undefined));
    if (!stored)
      return fail(c, 429, "RATE_LIMITED", "Too many submissions. Try again later.");
    return c.json(stored, stored.duplicate ? 200 : 202);
  };

// POST /api/ingest/<source>.
export function ingestRoutes(options: {
  withDb?: RunWithDb;
  sources?: Map<string, IngestSource>;
}) {
  const ingest = new Hono<AppEnv>();
  ingest.get("/website/config", (c) => c.json({
    enabled: Boolean(c.env?.TURNSTILE_SECRET_KEY),
    siteKey: c.env?.TURNSTILE_SECRET_KEY ? c.env.TURNSTILE_SITE_KEY ?? null : null,
  }));
  // Resend's delivery reports for the emails the app sent to clients. An
  // unsigned or wrongly signed call is refused; a report about an email the
  // app doesn't hold, or one that changes nothing, is answered and ignored.
  ingest.post("/email-events", async (c) => {
    if (Number(c.req.header("Content-Length") ?? 0) > INGEST_MAX_BYTES)
      return fail(c, 413, "PAYLOAD_TOO_LARGE", "The payload is too large.");
    const rawBody = await readBody(c);
    if (!rawBody) return fail(c, 413, "PAYLOAD_TOO_LARGE", "The payload is too large.");
    const body = new TextDecoder().decode(rawBody);
    if (!(await verifyEmailEvent(c.env?.EMAIL_WEBHOOK_SECRET, c.req.raw.headers, body)))
      return fail(c, 401, "UNAUTHENTICATED", "Invalid credentials.");
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return fail(c, 400, "INVALID_REQUEST", "Invalid request.");
    }
    const report = deliveryReportOf(json);
    const changed = report ? await runDb(options.withDb, c, (db) => applyDeliveryReport(db, report)) : false;
    if (!changed) unchanged(c);
    return c.json({ received: true, changed });
  });
  const handle = receiver(options.withDb, options.sources ?? ingestSources);
  ingest.post("/:source", handle);
  // POST /api/ingest/<source>/<token> carries the token in the path, for senders
  // that can't set headers; only sources that accept it (Thumbtack) do.
  ingest.post("/:source/:token", handle);
  return ingest;
}

// POST /api/webhooks/<source>, for the services Flowbase itself calls.
export function webhookRoutes(options: { withDb?: RunWithDb }) {
  const webhooks = new Hono<AppEnv>();
  webhooks.post("/:source", receiver(options.withDb, webhookSources));
  return webhooks;
}
