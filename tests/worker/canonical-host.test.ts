// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import { RETIRED_SERVICE_WORKER } from "../../worker/canonical-host";
import { checkHealth, DEFAULT_URL } from "../../scripts/check-health.mjs";

// Custom domain: pages on the old hosts 301 to APP_URL's host, /api/*
// never moves, and the old address's offline copy retires itself.
const OLD = "https://flowbase.sybertechlabs.workers.dev";
const WWW = "https://www.acecrm.cloud";
const NEW = "https://acecrm.cloud";

const app = createApp();
const assets = vi.fn(
  async (request: Request) =>
    new Response(`asset ${new URL(request.url).pathname}`, {
      headers: { "Content-Type": new URL(request.url).pathname.endsWith(".js") ? "text/javascript" : "text/html" },
    }),
);
const env = (APP_URL?: string) => ({ ASSETS: { fetch: assets }, APP_URL });
const get = (url: string, APP_URL: string | undefined, init?: RequestInit) =>
  app.request(url, init, env(APP_URL));

describe("page requests on the old hosts", () => {
  it.each([
    [`${OLD}/`, `${NEW}/`],
    [`${WWW}/settings?x=1`, `${NEW}/settings?x=1`],
    [`${OLD}/settings?x=1&y=two`, `${NEW}/settings?x=1&y=two`],
    [`${OLD}/inquiry.html`, `${NEW}/inquiry.html`],
    [`${OLD}/index.html`, `${NEW}/index.html`],
  ])("%s answers 301 to %s", async (from, to) => {
    const response = await get(from, NEW);
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe(to);
  });

  it("redirects a POST to a page too, but never an /api path", async () => {
    expect((await get(`${OLD}/settings`, NEW, { method: "POST" })).status).toBe(301);
  });

  it("follows APP_URL, so the cutover and its rollback need no deploy", async () => {
    // Before the cutover (APP_URL still the old address) the new hosts send pages there.
    const before = await get(`${NEW}/events?id=1`, OLD);
    expect(before.status).toBe(301);
    expect(before.headers.get("Location")).toBe(`${OLD}/events?id=1`);
    const www = await get(`${WWW}/`, `${OLD}/`);
    expect(www.headers.get("Location")).toBe(`${OLD}/`);
    // A trailing slash on APP_URL changes nothing.
    expect((await get(`${OLD}/`, `${NEW}/`)).headers.get("Location")).toBe(`${NEW}/`);
  });

  it("never redirects acecrm.cloud itself (no loop)", async () => {
    for (const path of ["/", "/settings?x=1", "/index.html", "/inquiry.html", "/sw.js"]) {
      const response = await get(`${NEW}${path}`, NEW);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(`asset ${path.split("?")[0]}`);
    }
  });

  it("redirects nothing when APP_URL is unset, invalid, not https or not a production host", async () => {
    for (const APP_URL of [undefined, "", "not a url", "http://acecrm.cloud", "https://example.com"]) {
      for (const url of [`${OLD}/`, `${WWW}/settings`, `${NEW}/`]) {
        expect((await get(url, APP_URL)).status).toBe(200);
      }
    }
  });

  it("leaves other hosts alone (dev, local, tests)", async () => {
    for (const url of ["http://localhost:8787/", "https://flowbase-dev.sybertechlabs.workers.dev/settings", "/"]) {
      expect((await get(url, NEW)).status).toBe(200);
    }
  });
});

describe("/api/* on every host", () => {
  it.each([OLD, WWW, NEW])("GET %s/api/health is answered, not redirected", async (host) => {
    const response = await get(`${host}/api/health`, NEW);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  it.each([OLD, WWW, NEW])("POST %s/api/ingest/<source> is handled as before", async (host) => {
    const init = { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } };
    const response = await get(`${host}/api/ingest/website`, NEW, init);
    const local = await get("/api/ingest/website", undefined, init);
    expect(response.status).not.toBe(301);
    expect(response.headers.get("Location")).toBeNull();
    expect(response.status).toBe(local.status);
  });

  it("answers any other API path on the old host as the API does", async () => {
    const response = await get(`${OLD}/api/nope`, NEW);
    expect(response.status).toBe((await get("/api/nope", undefined)).status);
    expect(response.headers.get("Content-Type")).toContain("application/json");
  });
});

describe("page caching now that the Worker serves pages", () => {
  it("revalidates /, /index.html, /sw.js and HTML, and leaves other files as served", async () => {
    for (const path of ["/", "/index.html", "/sw.js", "/inquiry.html"]) {
      expect((await get(`${NEW}${path}`, NEW)).headers.get("Cache-Control")).toBe("no-cache");
    }
    expect((await get(`${NEW}/workbox-1.js`, NEW)).headers.get("Cache-Control")).toBeNull();
  });
});

describe("the old address's service worker", () => {
  it("is replaced on the old hosts by one that retires the offline copy", async () => {
    for (const host of [OLD, WWW]) {
      const response = await get(`${host}/sw.js`, NEW);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toContain("javascript");
      expect(response.headers.get("Cache-Control")).toBe("no-cache");
      expect(await response.text()).toBe(RETIRED_SERVICE_WORKER);
    }
  });

  it("waits for the app's SKIP_WAITING, then empties the caches and unregisters", async () => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const deleted: string[] = [];
    const self = {
      addEventListener: (type: string, handler: (event: unknown) => void) => (handlers[type] = handler),
      skipWaiting: vi.fn(),
      registration: { unregister: vi.fn(async () => true) },
    };
    const caches = {
      keys: async () => ["workbox-precache-v2", "other"],
      delete: async (key: string) => deleted.push(key) > 0,
    };
    new Function("self", "caches", RETIRED_SERVICE_WORKER)(self, caches);
    // No skipWaiting on install: the open app decides when (never over unsaved edits).
    expect(handlers.install).toBeUndefined();
    handlers.message({ data: { type: "OTHER" } });
    expect(self.skipWaiting).not.toHaveBeenCalled();
    handlers.message({ data: { type: "SKIP_WAITING" } });
    expect(self.skipWaiting).toHaveBeenCalledOnce();
    let done: Promise<unknown> = Promise.resolve();
    handlers.activate({ waitUntil: (promise: Promise<unknown>) => (done = promise) });
    await done;
    expect(deleted).toEqual(["workbox-precache-v2", "other"]);
    expect(self.registration.unregister).toHaveBeenCalledOnce();
    // It answers no requests, so the reload goes to the Worker and its redirect.
    expect(handlers.fetch).toBeUndefined();
  });
});

describe("deploy health check default", () => {
  it("checks https://acecrm.cloud/api/health when HEALTH_URL is unset", async () => {
    expect(DEFAULT_URL).toBe(NEW);
    const seen: string[] = [];
    const result = await checkHealth({
      attempts: 1,
      fetchImpl: async (url: string) => {
        seen.push(String(url));
        return new Response(JSON.stringify({ status: "ok", database: "reachable" }), { status: 200 });
      },
    });
    expect(result.ok).toBe(true);
    expect(seen).toEqual([`${NEW}/api/health`]);
  });
});
