// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { Actor, Role } from "../../shared/access";
import type { RunWithDb } from "../../worker/hono";
import { can } from "../../worker/policy";
import { isSoftwareEngineer, roleSchema } from "../../shared/access";

const env = { ASSETS: { fetch } };
// A Mock loses RunWithDb's generic signature, so it is cast where it is wired in.
const asDb = (mock: unknown) => mock as RunWithDb;
const actor = (role: Role): Actor => ({
  userId: "8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54",
  role,
  employmentType: "full_time",
});
const paths = [
  ["GET", "/api/admin/jobs"],
  ["POST", "/api/admin/jobs/8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54/retry"],
  ["GET", "/api/admin/ingest-receipts"],
  [
    "POST",
    "/api/admin/ingest-receipts/8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54/replay",
  ],
  ["GET", "/api/admin/usage"],
  ["GET", "/api/admin/sms-outbox"],
  ["GET", "/api/admin/connections"],
  ["GET", "/api/admin/system-status"],
  ["GET", "/api/admin/backup-runs"],
  ["GET", "/api/admin/collector-health"],
  ["PUT", "/api/admin/collector-health/bark"],
] as const;

it.each(paths)("%s %s answers 401 without a signed-in user", async (method, path) => {
  const withDb = vi.fn<RunWithDb>();
  const response = await createApp({ withDb: asDb(withDb) }).request(path, { method }, env);
  expect(response.status).toBe(401);
  expect((await response.json()).error.code).toBe("UNAUTHENTICATED");
  expect(withDb).not.toHaveBeenCalled();
});
// Everything behind Developer › Connections, Admin's too left out.
it.each(roleSchema.options.filter((role) => !isSoftwareEngineer(role)))(
  "refuses the %s role on every admin route",
  async (role) => {
    const withDb = vi.fn<RunWithDb>().mockResolvedValue([]);
    const app = createApp({ withDb: asDb(withDb), resolveActor: async () => actor(role) });
    for (const [method, path] of paths) {
      const response = await app.request(path, { method }, env);
      expect(response.status, `${method} ${path}`).toBe(403);
    }
    expect(withDb).not.toHaveBeenCalled();
    expect(can(actor(role), "developer.read")).toBe(false);
  },
);
it("lets a Software Engineer list failed jobs", async () => {
  const withDb = vi.fn<RunWithDb>().mockResolvedValue([]);
  const app = createApp({ withDb: asDb(withDb), resolveActor: async () => actor("software_engineer") });
  const response = await app.request("/api/admin/jobs", {}, env);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([]);
});
it("rejects an unknown job status filter", async () => {
  const app = createApp({ resolveActor: async () => actor("software_engineer") });
  const response = await app.request("/api/admin/jobs?status=lost", {}, env);
  expect(response.status).toBe(400);
});
it("answers 404 for a malformed job id without touching the database", async () => {
  const withDb = vi.fn<RunWithDb>();
  const app = createApp({ withDb: asDb(withDb), resolveActor: async () => actor("software_engineer") });
  const response = await app.request(
    "/api/admin/jobs/not-a-uuid/retry",
    { method: "POST" },
    env,
  );
  expect(response.status).toBe(404);
  expect(withDb).not.toHaveBeenCalled();
});
it("reports an unwired database as 503", async () => {
  const app = createApp({ resolveActor: async () => actor("software_engineer") });
  const response = await app.request("/api/admin/jobs", {}, env);
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body.error.code).toBe("DATABASE_NOT_CONFIGURED");
  expect(body.error.requestId).toBe(response.headers.get("X-Request-ID"));
});
