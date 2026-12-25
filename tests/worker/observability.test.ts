import { expect, it, vi } from "vitest";
import { z } from "zod";
import { createApp } from "../../worker/app";
import { apiErrorSchema, healthSchema } from "../../shared/api";

it("formats malformed records, unknown routes and unsupported methods consistently", async () => {
  const app = createApp();
  for (const [path, init] of [
    ["/api/unknown", undefined],
    ["/api/clients", { method: "POST", body: "{" }],
    ["/api/health", { method: "POST" }],
  ] as const) {
    const response = await app.request(path, init);
    expect(response.status).toBeGreaterThanOrEqual(400);
    const parsed = apiErrorSchema.parse(await response.json());
    expect(response.headers.get("X-Request-ID")).toBe(parsed.error.requestId);
  }
});
it("captures an unhandled error with the response request ID without exposing internals", async () => {
  const captureError = vi.fn();
  const failure = new Error("private database credential");
  const app = createApp({
    captureError,
    checkDatabase: async () => {
      throw failure;
    },
  });
  const response = await app.request("/api/health");
  expect(response.status).toBe(500);
  const parsed = apiErrorSchema.parse(await response.json());
  expect(parsed.error.code).toBe("INTERNAL_ERROR");
  expect(parsed.error.message).not.toContain("credential");
  expect(captureError).toHaveBeenCalledWith(failure, parsed.error.requestId);
});
it("logs the route's pattern, never the address, and says what kind of error it was and where", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const app = createApp({
      resolveActor: async () => ({ userId: "36000000-0000-4000-8000-000000000003", role: "admin", employmentType: "full_time" }),
      withDb: async () => (undefined as unknown as { answer: never }).answer,
    });
    const id = "36000000-0000-4000-8000-000000000009";
    const response = await app.request(`/api/leads/${id}?name=Marlow`, {}, { ASSETS: { fetch } });
    expect(response.status).toBe(500);
    const requestId = response.headers.get("X-Request-ID");
    const [line, ...others] = errors.mock.calls.map(([text]) => JSON.parse(String(text)));
    expect(others).toEqual([]);
    expect(line).toMatchObject({ event: "api_error", requestId, status: 500, method: "GET", route: "/api/leads/:id", source: "app",
      error: expect.stringMatching(/^TypeError: Cannot read properties of undefined/), at: expect.stringContaining("observability.test.ts") });
    // A request nobody signed in for never reaches its route; one for no route has none.
    await createApp().request(`/api/leads/${id}`, {}, { ASSETS: { fetch } });
    await app.request(`/api/unknown/${id}`, {}, { ASSETS: { fetch } });
    const requests = log.mock.calls.map(([text]) => JSON.parse(String(text)));
    expect(requests.map((request) => request.route)).toEqual(["/api/leads/:id", "/api/leads/:id", "/api/*"]);
    expect([...errors.mock.calls, ...log.mock.calls].flat().join()).not.toContain(id);
  } finally {
    errors.mockRestore();
    log.mockRestore();
  }
});
it("returns an internal Zod validation failure as 400 without capturing it", async () => {
  const captureError = vi.fn();
  const app = createApp({ captureError, checkDatabase: async () => {
    z.string().min(2).parse("x");
    return "reachable";
  } });
  const response = await app.request("/api/health");
  expect(response.status).toBe(400);
  const parsed = apiErrorSchema.parse(await response.json());
  expect(parsed.error).toMatchObject({ code: "INVALID_REQUEST" });
  expect(parsed.error.message).toContain("2");
  expect(captureError).not.toHaveBeenCalled();
});
it("returns independent request IDs and structured request logs", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const app = createApp();
    const first = await app.request("/api/health");
    const second = await app.request("/api/health");
    expect(first.headers.get("X-Request-ID")).not.toBe(
      second.headers.get("X-Request-ID"),
    );
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      event: "api_request",
      status: 200,
      requestId: first.headers.get("X-Request-ID"),
    });
  } finally {
    log.mockRestore();
  }
});
it.each(["reachable", "unreachable", "not_configured"] as const)(
  "reports version and database status: %s",
  async (database) => {
    const app = createApp({ checkDatabase: async () => database });
    const response = await app.request(
      "/api/health",
      {},
      { APP_VERSION: "test-release", ASSETS: { fetch } },
    );
    expect(healthSchema.parse(await response.json())).toEqual({
      ok: true,
      version: "test-release",
      database,
      jobs: "stalled",
    });
  },
);
it("names the field a refused form request is about, so the form can mark it", async () => {
  const app = createApp({ resolveActor: async () => ({ userId: "36000000-0000-4000-8000-000000000003", role: "admin", employmentType: "full_time" }) });
  const response = await app.request("/api/staff/36000000-0000-4000-8000-000000000003", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secondaryEmail: "not an email" }),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: "INVALID_REQUEST" }, field: "secondaryEmail" });
});
