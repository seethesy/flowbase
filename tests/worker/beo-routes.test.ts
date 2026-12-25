// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";
import { roles, type Role } from "../../shared/access";

// The BEO's addresses: which exist, and who may import and restore one. Nothing
// here reaches the database.
const env = { ASSETS: { fetch } };
const event = "8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54";
const REACHED = "The request reached the records.";
const call = async (role: Role, path: string, body: unknown = {}) => {
  const run = vi.fn(async () => { throw new Error(REACHED); });
  const app = createApp({ withDb: run as unknown as RunWithDb, resolveActor: async () => ({ userId: event, role, employmentType: "full_time" }), captureError: () => {} });
  const response = await app.request(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, env);
  return { status: response.status, reached: run.mock.calls.length > 0 };
};
const editors: Role[] = ["admin", "software_engineer", "sales_manager", "salesperson", "technical"];

describe("BEO routes", () => {
  it.each(["request-approval", "approve", "structured/save/complete"])("answers 404 at /beo/%s", async (path) => {
    for (const role of roles) expect(await call(role, `/api/events/${event}/beo/${path}`)).toEqual({ status: 404, reached: false });
  });

  it("lets only people who edit events import a BEO or restore a deleted one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const file = { eventId: event, replace: true, runOfShow: [], setupDetails: "", additionalNotes: "", fileName: "synthetic-beo.docx" };
    for (const role of roles) {
      for (const [path, body] of [["/api/beos/import", file], ["/api/deletions/beo/restore", { ids: [event], swap: true }]] as const) {
        const { status, reached } = await call(role, path, body);
        expect([role, path, reached]).toEqual([role, path, editors.includes(role)]);
        // Whoever doesn't reach it is refused.
        expect([role, path, reached || status === 403]).toEqual([role, path, true]);
      }
    }
  });

  it("refuses an import that says neither an event nor a new one, and an unknown field", async () => {
    expect(await call("admin", "/api/beos/import", { fileName: "synthetic-beo.docx" })).toEqual({ status: 400, reached: false });
    expect(await call("admin", `/api/events/${event}/beo/structured/save`, { fileName: "synthetic.pdf", size: 5000 })).toEqual({ status: 400, reached: false });
  });
});
