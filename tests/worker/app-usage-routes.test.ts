// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";
import type { Actor } from "../../shared/access";
import { CHANGED_AREAS_HEADER } from "../../shared/realtime";
import { resetUsageCaches } from "../../worker/records/settings/app-usage";
import { fakeDb } from "./fake-db";

// The usage endpoint's plumbing without a database: who may call it, what it
// answers, that it pings no one and that a failing store harms nothing else.
// Invented values only.
const env = { ASSETS: { fetch }, USAGE_CODE_SECRET: "route-test-secret" };
const actor = (userId: string): Actor => ({ userId, role: "salesperson" });
const session = "0a1b2c3d4e5f6a7b";
const click = () => ({ kind: "click", at: new Date().toISOString(), screen: "/leads/:id", name: "lead.open-event" });

let logged: string[];
beforeEach(() => {
  resetUsageCaches();
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
    });
});
afterEach(() => vi.restoreAllMocks());

const setup = (withDb: RunWithDb, userId = "71000000-0000-4000-8000-000000000001", signedIn = true) => {
  const publish = vi.fn(async () => {});
  const app = createApp({ withDb, publishChanged: publish, resolveActor: async () => (signedIn ? actor(userId) : null) });
  const send = (body: unknown) =>
    app.request("/api/app-usage/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, env);
  return { app, publish, send };
};

it("stores a batch, answers 202 and sends no ping", async () => {
  const fake = fakeDb();
  const { send, publish } = setup(fake.withDb);
  const response = await send({ session, events: [click(), click()] });
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ accepted: 2 });
  expect(response.headers.get(CHANGED_AREAS_HEADER)).toBe("");
  expect(publish).not.toHaveBeenCalled();
  expect(fake.writes.find((write) => write.table === "usage_events")?.values).toHaveLength(2);
});

it("refuses a request with no signed-in person", async () => {
  const fake = fakeDb();
  const { send } = setup(fake.withDb, undefined, false);
  expect((await send({ session, events: [click()] })).status).toBe(401);
  expect(fake.connections).toBe(0);
});

it.each([
  ["no session", { events: [click()] }],
  ["a session that is not a code", { session: "Kitchen notes", events: [click()] }],
  ["an extra field on the batch", { session, events: [click()], page: "Harbor gala" }],
  ["more than 200 events", { session, events: Array.from({ length: 201 }, click) }],
])("refuses a batch with %s", async (_name, body) => {
  const fake = fakeDb();
  const { send } = setup(fake.withDb);
  expect((await send(body)).status).toBe(400);
  expect(fake.writes).toEqual([]);
});

it("still answers, and serves the next request, when the store fails", async () => {
  const fake = fakeDb();
  let failing = true;
  const withDb: RunWithDb = (workerEnv, run) => (failing ? Promise.reject(new Error("usage store unreachable")) : fake.withDb(workerEnv, run));
  const { app, send } = setup(withDb);
  const response = await send({ session, events: [click()] });
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ accepted: 1 });
  expect(logged.some((line) => line.includes("usage_store_failed") && line.includes("usage store unreachable"))).toBe(true);
  failing = false;
  const status = await app.request("/api/app-usage/status", {}, env);
  expect(status.status).toBe(200);
  expect(await status.json()).toEqual({ enabled: true, configured: true, collecting: true });
});

it("limits each person to 20 batches a minute", async () => {
  const fake = fakeDb();
  const { send } = setup(fake.withDb, "71000000-0000-4000-8000-000000000009");
  for (let i = 0; i < 20; i++) expect((await send({ session, events: [click()] })).status).toBe(202);
  const limited = await send({ session, events: [click()] });
  expect(limited.status).toBe(429);
  // Someone else is not limited.
  const other = setup(fake.withDb, "71000000-0000-4000-8000-000000000010");
  expect((await other.send({ session, events: [click()] })).status).toBe(202);
});
