// @vitest-environment node
import { expect, it } from "vitest";
import { createApp } from "../../worker/app";

const env = {
  ASSETS: { fetch: async () => new Response("asset", { headers: { "Content-Type": "text/javascript" } }) },
  SUPABASE_URL: "https://auth.example.test",
  SUPABASE_S3_ENDPOINT: "https://storage.example.test/storage/v1/s3",
  SENTRY_DSN: "https://public-key@ingest.example.test/123",
};
const app = createApp({ resolveActor: async () => ({ userId: "3f0b8d2c-7a41-4c69-8e1f-5d2a9b6c0e17", role: "admin" }) });

it.each(["/", "/index.html", "/assets/app-abc123.js", "/api/health", "/api/demo/clients", "/api/missing"])("secures %s", async (path) => {
  const response = await app.request(`https://acecrm.cloud${path}`, {}, env);
  expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  expect(response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=(), payment=()");
  expect(response.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
  const csp = response.headers.get("Content-Security-Policy")!;
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("wss://auth.example.test");
  expect(csp).toContain("https://storage.example.test");
  expect(csp).toContain("https://ingest.example.test");
  expect(csp).not.toContain("unsafe-eval");
  expect(csp).not.toContain("public-key");
});
it.each(["/inquiry.html", "/inquiry"])("allows only the inquiry page (%s) to be embedded and load Turnstile", async (path) => {
  const response = await app.request(`https://acecrm.cloud${path}`, {}, env);
  expect(response.headers.has("X-Frame-Options")).toBe(false);
  expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors *");
  expect(response.headers.get("Content-Security-Policy")).toContain("https://challenges.cloudflare.com");
});
it("sets HSTS on the www address too", async () => {
  expect((await app.request("https://www.acecrm.cloud/", {}, env)).headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
});
it.each(["localhost", "dev.acecrm.cloud", "flowbase.sybertechlabs.workers.dev"])("does not set HSTS on %s", async (host) => {
  expect((await app.request(`https://${host}/api/health`, {}, env)).headers.has("Strict-Transport-Security")).toBe(false);
});
it("keeps page/service-worker revalidation and immutable build caching", async () => {
  for (const path of ["/", "/index.html", "/sw.js"])
    expect((await app.request(path, {}, env)).headers.get("Cache-Control")).toBe("no-cache");
  expect((await app.request("/assets/app-abc123.js", {}, env)).headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
});
it("secures unauthenticated and malformed API responses too", async () => {
  const denied = await createApp().request("/api/demo/clients", {}, env);
  expect(denied.status).toBe(401);
  expect(denied.headers.get("X-Frame-Options")).toBe("DENY");
});
