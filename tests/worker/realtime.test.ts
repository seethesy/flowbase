// @vitest-environment node
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import { ApiError, type AppEnv } from "../../worker/hono";
import { announceChanges, pingsNobody, publishChanged, publishMessagePings, routeAreas, touches, unchanged, onlyFor } from "../../worker/realtime";
import type { Bindings } from "../../worker/bindings";
import { CHANGED_AREAS_HEADER, CHANGED_EVENT, CHANGES_CHANNEL, CLIENT_HEADER, type ChangeArea } from "../../shared/realtime";
import { SOURCE_AREAS } from "../../src/app/queryAreas";
import { deletableEntities } from "../../shared/deletions";
import { MESSAGE_EVENT, messagesTopic } from "../../shared/messages";

// A committed write sends one data-free "changed" ping;
// reads, failed and rolled-back writes send none.
const env = {
  ASSETS: { fetch },
  SUPABASE_URL: "https://project.supabase.co/",
  SUPABASE_SECRET_KEY: "sb_secret_test",
} as Bindings;

it("broadcasts a ping that carries no record fields", async () => {
  const send = vi.fn(async () => new Response(null, { status: 202 }));
  await publishChanged(env, null, send as typeof fetch);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://project.supabase.co/realtime/v1/api/broadcast");
  expect(new Headers(init.headers).get("apikey")).toBe("sb_secret_test");
  const body = JSON.parse(String(init.body));
  expect(body.messages).toHaveLength(1);
  const [message] = body.messages;
  expect(message.topic).toBe(CHANGES_CHANNEL);
  expect(message.event).toBe(CHANGED_EVENT);
  expect(Object.keys(message.payload)).toEqual(["at"]);
  // A private channel, so only signed-in staff hear it.
  expect(message.private).toBe(true);
});

it("sends nothing when Supabase isn't configured and reports a refused broadcast", async () => {
  const send = vi.fn(async () => new Response(null, { status: 401 }));
  await publishChanged({ ASSETS: { fetch } }, null, send as typeof fetch);
  await publishChanged(undefined, null, send as typeof fetch);
  expect(send).not.toHaveBeenCalled();
  await expect(publishChanged(env, null, send as typeof fetch)).rejects.toThrow(
    "401",
  );
});

// A router shaped like the app's: the ping middleware, then handlers that
// commit, roll back (throw before responding) or only read.
function testApp(publish: (env: Bindings | undefined, areas: ChangeArea[] | null) => Promise<void>) {
  const app = new Hono<AppEnv>();
  app.onError((error, c) =>
    c.json(
      { error: { code: "X", message: error.message, requestId: "r" } },
      error instanceof ApiError ? error.status : 500,
    ),
  );
  app.use("/api/*", announceChanges(publish));
  app.get("/api/things", (c) => c.json([]));
  // A read during which someone signs in for the first time.
  app.get("/api/first-sign-in", (c) => {
    touches(c, "users", "staff");
    return c.json([]);
  });
  app.post("/api/things", (c) => c.json({ id: "1" }, 201));
  app.put("/api/things/1", () => {
    throw new ApiError(409, "CONFLICT", "Changed by someone else.");
  });
  app.post("/api/things/1/archive", () => {
    throw new Error("Transaction rolled back");
  });
  app.post("/api/auth/things", (c) => c.json({ ok: true }));
  // area-declaring writes, no-op writes and writes that ping nothing.
  app.put("/api/leads/:id", (c) => c.json({ ok: true }));
  app.post("/api/events/:id", (c) => {
    touches(c, "kitchen");
    return c.json({ ok: true });
  });
  app.delete("/api/layout/:key", (c) => {
    unchanged(c);
    return c.body(null, 204);
  });
  app.post("/api/time/sessions", (c) => c.json({ ok: true }, 201));
  app.post("/api/events/:id/planning/outputs/:kind/preview", (c) => c.json({ ok: true }));
  app.post("/api/events/:id/pull-list/regenerate/preview", (c) => c.json({ ok: true }));
  app.post("/api/events/:id/kitchen-menu/regenerate/preview", (c) => c.json({ ok: true }));
  app.post("/api/events/:id/kitchen-menu/regenerate", (c) => c.json({ ok: true }));
  app.post("/api/proposals/:id/edit-lock", (c) => c.json({ ok: true }));
  app.delete("/api/proposals/:id/edit-lock", (c) => c.json({ ok: true }));
  app.post("/api/events/:id/beo/structured/edit-lock", (c) => c.json({ ok: true }));
  app.delete("/api/events/:id/beo/structured/edit-lock", (c) => c.json({ ok: true }));
  app.post("/api/offline-beos", (c) => c.json({ ok: true }));
  app.post("/api/imports/dry-run", (c) => c.json({ ok: true }));
  app.post("/api/unmapped-things", (c) => c.json({ ok: true }));
  return app;
}

it("pings after a committed write only", async () => {
  const publish = vi.fn(async () => {});
  const app = testApp(publish);
  expect((await app.request("/api/things")).status).toBe(200);
  expect(publish).not.toHaveBeenCalled();
  expect((await app.request("/api/things/1", { method: "PUT" })).status).toBe(
    409,
  );
  expect(
    (await app.request("/api/things/1/archive", { method: "POST" })).status,
  ).toBe(500);
  expect((await app.request("/api/auth/things", { method: "POST" })).status).toBe(
    200,
  );
  expect(publish).not.toHaveBeenCalled();
  expect((await app.request("/api/things", { method: "POST" })).status).toBe(
    201,
  );
  expect(publish).toHaveBeenCalledTimes(1);
});

it("pings what a read's sign-in changed, and nothing else", async () => {
  const publish = vi.fn(async () => {});
  const response = await testApp(publish).request("/api/first-sign-in");
  expect(publish).toHaveBeenCalledWith(undefined, ["users", "staff"]);
  expect(response.status).toBe(200);
});

it("never fails or delays the response when the ping fails", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = testApp(async () => {
    throw new Error("Realtime down");
  });
  const response = await app.request("/api/things", { method: "POST" });
  expect(response.status).toBe(201);
  expect(error).toHaveBeenCalledWith(
    expect.stringContaining("realtime_ping_failed"),
  );
  error.mockRestore();
});

it("is wired into the app: a refused write sends no ping", async () => {
  const publish = vi.fn(async () => {});
  const app = createApp({
    publishChanged: publish,
    resolveActor: async () => ({
      userId: "36000000-0000-4000-8000-000000000003",
      role: "admin",
      employmentType: "full_time",
    }),
  });
  // No database: the write fails with 503 and must not announce anything.
  const response = await app.request(
    "/api/clients",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Juniper & Co.", kind: "organization" }),
    },
    env,
  );
  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(publish).not.toHaveBeenCalled();
});

// A ping names only the areas the write changed (never record data),
// and writes that change nothing shared send none.
it("puts only area names in the ping", async () => {
  const send = vi.fn(async () => new Response(null, { status: 202 }));
  await publishChanged(env, ["leads"], send as typeof fetch);
  const [, init] = send.mock.calls[0] as unknown as [string, RequestInit];
  const { payload } = JSON.parse(String(init.body)).messages[0];
  expect(Object.keys(payload).sort()).toEqual(["areas", "at"]);
  expect(payload.areas).toEqual(["leads"]);
});

it("pings the areas a write declares and answers them in a header", async () => {
  const publish = vi.fn(async () => {});
  const app = testApp(publish);
  const lead = await app.request("/api/leads/1", { method: "PUT" });
  expect(publish).toHaveBeenLastCalledWith(undefined, ["leads", "events", "proposals", "sales"]);
  expect(lead.headers.get(CHANGED_AREAS_HEADER)).toBe("leads,events,proposals,sales");
  // The router's areas, plus the ones the handler adds.
  const event = await app.request("/api/events/1", { method: "POST" });
  const areas = (publish.mock.lastCall as unknown as [unknown, ChangeArea[]])[1];
  expect(areas).toEqual(expect.arrayContaining(["events", "kitchen"]));
  expect(areas).not.toContain("leads");
  expect(event.headers.get(CHANGED_AREAS_HEADER)?.split(",")).toEqual(areas);
  // A write no area covers pings without areas: everyone refetches everything.
  const other = await app.request("/api/unmapped-things", { method: "POST" });
  expect(publish).toHaveBeenLastCalledWith(undefined, null);
  expect(other.headers.get(CHANGED_AREAS_HEADER)).toBeNull();
});

it("sends no ping for tracker sessions, previews, editor locks and no-op writes", async () => {
  const publish = vi.fn(async () => {});
  const app = testApp(publish);
  for (const [path, method] of [
    ["/api/time/sessions", "POST"],
    ["/api/events/1/planning/outputs/pull_list/preview", "POST"],
    ["/api/events/1/pull-list/regenerate/preview", "POST"],
    ["/api/events/1/kitchen-menu/regenerate/preview", "POST"],
    // The document editors renew their locks every 45 seconds; no other
    // screen shows a lock, so none may refresh for one.
    ["/api/proposals/1/edit-lock", "POST"],
    ["/api/proposals/1/edit-lock", "DELETE"],
    ["/api/events/1/beo/structured/edit-lock", "POST"],
    ["/api/events/1/beo/structured/edit-lock", "DELETE"],
    // Asking for the BEOs kept on a device only reads.
    ["/api/offline-beos", "POST"],
    ["/api/imports/dry-run", "POST"],
  ]) {
    const response = await app.request(path, { method });
    expect(response.status).toBeLessThan(300);
    // Nothing changed: the browser that sent it marks nothing stale either.
    expect(response.headers.get(CHANGED_AREAS_HEADER)).toBe("");
  }
  expect((await app.request("/api/layout/leads.detail", { method: "DELETE" })).status).toBe(204);
  expect(publish).not.toHaveBeenCalled();
  // The regeneration itself still pings.
  await app.request("/api/events/1/kitchen-menu/regenerate", { method: "POST" });
  expect(publish).toHaveBeenCalledTimes(1);
});

it("covers role, status and permission changes with the areas sessions re-check", () => {
  expect(routeAreas("/api/admin/users/36000000-0000-4000-8000-000000000003")).toContain("users");
  expect(routeAreas("/api/permissions")).toContain("settings");
  expect(routeAreas("/api/leads/36000000-0000-4000-8000-000000000003")).toEqual(["leads", "events", "proposals", "sales"]);
  expect(routeAreas("/api/leads/36000000-0000-4000-8000-000000000003/status")).toEqual(
    expect.arrayContaining(["leads", "clients", "events"]),
  );
  // A lead's move records on its proposal when it was sent and its contract.
  for (const path of ["/api/leads/36000000-0000-4000-8000-000000000003/status", "/api/events/36000000-0000-4000-8000-000000000003/status"])
    expect(routeAreas(path), path).toEqual(expect.arrayContaining(["proposals", "leads", "events", "tasks", "sales"]));
  expect(routeAreas("/api/proposals/36000000-0000-4000-8000-000000000003")).toEqual(["proposals", "leads", "events", "sales"]);
});

// Every router mounted in worker/app.ts: a write either names the areas it
// changes or pings nobody. A mount with no rule is one of these.
const MOUNTS_WITHOUT_AREAS: Record<string, "reads only" | "pings nobody"> = {
  "/api/health": "reads only",
  "/api/search": "reads only",
  "/api/operational-reports": "reads only",
  "/api/auth": "pings nobody",
  "/api/home": "pings nobody",
  "/api/messages": "pings nobody",
  "/api/notifications": "pings nobody",
  "/api/offline-beos": "pings nobody",
  "/api/transcribe": "pings nobody",
};
function unmapped(app: ReturnType<typeof createApp>) {
  // Middleware is registered for ALL methods; endpoints name theirs.
  const endpoints = app.routes.filter((route) => route.method !== "ALL" && route.path.startsWith("/api/"));
  const mountOf = (path: string) => path.split("/").slice(0, 3).join("/");
  const writes = endpoints
    .filter((route) => route.method !== "GET" && !routeAreas(route.path) && !pingsNobody(route.path))
    .map((route) => `${route.method} ${route.path}`);
  const mounts = [...new Set(endpoints.map((route) => mountOf(route.path)))]
    .filter((mount) => !(mount in MOUNTS_WITHOUT_AREAS) && !endpoints.some((route) => mountOf(route.path) === mount && routeAreas(route.path)));
  return [...new Set([...writes, ...mounts])];
}

it("gives every router mounted in the app its areas, or lists why it has none", () => {
  const app = createApp();
  expect(unmapped(app)).toEqual([]);
  // The list holds no router that has since gained a rule or gone.
  const paths = app.routes.map((route) => route.path);
  for (const mount of Object.keys(MOUNTS_WITHOUT_AREAS)) {
    expect(routeAreas(mount), mount).toBeNull();
    expect(paths.some((path) => path.startsWith(mount)), mount).toBe(true);
  }
});

it("notices a new router without areas, whether it writes or only reads", () => {
  const app = createApp();
  app.post("/api/brand-new/:id", (c) => c.json({ ok: true }));
  app.get("/api/brand-new-reads", (c) => c.json([]));
  expect(unmapped(app)).toEqual(["POST /api/brand-new/:id", "/api/brand-new", "/api/brand-new-reads"]);
});

it.each([
  ["/api/notes/1", ["notes"]],
  ["/api/roles/server", ["settings", "users", "staff"]],
  ["/api/layout-palette", ["layout"]],
  ["/api/document-templates/1", ["proposals"]],
  ["/api/email-templates/1/used", ["communications"]],
  ["/api/skills/1", ["staff"]],
  ["/api/schedule/sheet/roles/1", ["events", "staff", "tasks", "production"]],
  ["/api/schedule/sheet/events/1/roles", ["events", "staff", "tasks", "production"]],
  ["/api/schedule/sheet/events/1", ["events", "leads", "proposals", "sales", "staff", "tasks", "inventory", "production"]],
  ["/api/schedule/unavailable/1", ["staff"]],
  ["/api/places/1", ["events", "clients"]],
  ["/api/invoices/1", ["events", "sales"]],
  ["/api/webhooks/square", ["settings"]],
  ["/api/pricing/1", ["proposals"]],
  ["/api/proposals/1/options", ["proposals"]],
  ["/api/proposals/1/options/2/name", ["proposals"]],
  ["/api/proposals/1/options/2/apply", ["proposals", "leads", "events", "sales"]],
  ["/api/help-guides/1", ["documents"]],
  ["/api/marketing/orders/1", ["marketing"]],
  ["/api/influencers/1", ["marketing"]],
  ["/api/deletions/recipe", ["kitchen", "events"]],
  ["/api/deletions/clear", ["settings"]],
  ["/api/imports/1/rows", ["events", "leads", "clients", "proposals", "sales", "tasks", "inventory", "vendors", "kitchen", "production"]],
  ["/api/content/status", ["documents", "marketing"]],
  ["/api/reservation-conflicts/1/resolve", ["events", "tasks", "inventory", "production"]],
] as [string, ChangeArea[]][])("pings a write to %s with its own areas only", async (path, areas) => {
  const publish = vi.fn(async () => {});
  const app = new Hono<AppEnv>();
  app.use("/api/*", announceChanges(publish));
  app.post("/api/*", (c) => c.json({ ok: true }));
  const response = await app.request(path, { method: "POST" });
  expect(publish.mock.calls).toEqual([[undefined, areas]]);
  expect(response.headers.get(CHANGED_AREAS_HEADER)).toBe(areas.join(","));
});

it("pings a bulk delete with the areas of the record's own archive", () => {
  const own: Record<(typeof deletableEntities)[number], string> = {
    lead: "leads", client: "clients", venue: "venues", event: "events", vendor: "vendors", inventory_item: "inventory",
    recipe: "recipes", staff_member: "staff", sop: "sops", beo: "beos", order_list: "order-lists", proposal: "proposals",
  };
  for (const entity of deletableEntities)
    for (const action of ["", "/restore", "/purge"]) {
      const areas = routeAreas(`/api/deletions/${entity}${action}`)!;
      expect([...areas].sort(), entity).toEqual([...routeAreas(`/api/${own[entity]}/1/archive`)!].sort());
      // The deleted records card hears of every one of them.
      expect(areas.some((area) => SOURCE_AREAS["settings-deleted"].includes(area)), entity).toBe(true);
    }
  expect(routeAreas("/api/imports")!.some((area) => SOURCE_AREAS["settings-imports"].includes(area))).toBe(true);
});

// The ping names the tab that saved (a random id it sends), so that tab
// skips refetching its own change; anything else in the header is dropped.
it("hands on the saving tab's id, and only a well-formed one", async () => {
  const publish = vi.fn(async () => {});
  const app = testApp(publish);
  await app.request("/api/leads/1", { method: "PUT", headers: { [CLIENT_HEADER]: "0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f" } });
  expect(publish).toHaveBeenLastCalledWith(undefined, ["leads", "events", "proposals", "sales"], "0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f");
  await app.request("/api/leads/1", { method: "PUT", headers: { [CLIENT_HEADER]: "<script>" } });
  expect(publish).toHaveBeenLastCalledWith(undefined, ["leads", "events", "proposals", "sales"]);

  const send = vi.fn(async () => new Response(null, { status: 202 }));
  await publishChanged(env, ["leads"], send as typeof fetch, "0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f");
  const [, init] = send.mock.calls[0] as unknown as [string, RequestInit];
  const { payload } = JSON.parse(String(init.body)).messages[0];
  expect(Object.keys(payload).sort()).toEqual(["areas", "at", "origin"]);
});

// A pull line's check or details ping only the screens that show pull
// lines, not tasks, inventory and production.
it("pings a pull line's check and edit with the pull list area only", () => {
  const event = "/api/events/0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";
  expect(routeAreas(`${event}/pull-list/lines/0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e20/status`)).toEqual(["pull-lists"]);
  expect(routeAreas(`${event}/pull-list/lines/0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e20`)).toEqual(["pull-lists"]);
  // So does a line's move, and a change to the lists' sections.
  expect(routeAreas(`${event}/pull-list/lines/0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e20/move`)).toEqual(["pull-lists"]);
  expect(routeAreas(`${event}/pull-list/groups`)).toEqual(["pull-lists"]);
  expect(routeAreas(`${event}/pull-list/groups/0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e20/move`)).toEqual(["pull-lists"]);
  // Adding, removing and regenerating still change the event's planning.
  expect(routeAreas(`${event}/pull-list/lines`)).toEqual(expect.arrayContaining(["events", "inventory", "tasks", "production"]));
  expect(routeAreas(`${event}/pull-list/lines/0b6f5c2e-1d2a-4c3b-9e8f-7a6b5c4d3e20/archive`)).toEqual(expect.arrayContaining(["inventory"]));
});

// A message write pings each member of the conversation on a private
// topic of their own, with the conversation id and nothing else; the shared
// changes ping stays out of /api/messages.
it("pings each member's own topic with the conversation id only", async () => {
  const send = vi.fn(async () => new Response(null, { status: 202 }));
  const members = Array.from({ length: 120 }, (_, i) => `user-${i}`);
  await publishMessagePings(env, "conv-1", [...members, "user-3"], send as typeof fetch);
  // 121 ids, one repeated: 120 people in chunks of 100.
  expect(send).toHaveBeenCalledTimes(2);
  const sent = send.mock.calls.flatMap((call) => {
    const [url, init] = call as unknown as [string, RequestInit];
    expect(url).toBe("https://project.supabase.co/realtime/v1/api/broadcast");
    return JSON.parse(String(init.body)).messages as { topic: string; event: string; payload: Record<string, unknown>; private: boolean }[];
  });
  expect(sent).toHaveLength(120);
  expect(new Set(sent.map((message) => message.topic)).size).toBe(120);
  expect(sent[3].topic).toBe(messagesTopic("user-3"));
  for (const message of sent) {
    expect(message.event).toBe(MESSAGE_EVENT);
    expect(message.private).toBe(true);
    expect(Object.keys(message.payload).sort()).toEqual(["at", "conversationId"]);
    expect(message.payload.conversationId).toBe("conv-1");
  }
});

// A personal note's change goes to its author's own topic: the shared channel,
// which every signed-in person hears, never learns of it.
it("pings a change only one person may know of on that person's own topic", async () => {
  const send = vi.fn(async () => new Response(null, { status: 202 }));
  await publishChanged(env, ["notes"], send as typeof fetch, undefined, "user-3");
  const [, init] = send.mock.calls[0] as unknown as [string, RequestInit];
  const { messages } = JSON.parse(String(init.body));
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ topic: messagesTopic("user-3"), event: CHANGED_EVENT, private: true });
  expect(Object.keys(messages[0].payload).sort()).toEqual(["areas", "at"]);

  const publish = vi.fn(async () => {});
  const app = new Hono<AppEnv>();
  app.use("/api/*", announceChanges(publish));
  app.put("/api/notes/:id", (c) => {
    onlyFor(c, "user-3");
    return c.json({ id: "n1" });
  });
  const response = await app.request("/api/notes/n1", { method: "PUT" });
  expect(publish.mock.calls).toEqual([[undefined, ["notes"], undefined, "user-3"]]);
  // The browser that saved it marks its own notes stale.
  expect(response.headers.get(CHANGED_AREAS_HEADER)).toBe("notes");
});

it("sends no message pings without Supabase or members, and reports a refused broadcast", async () => {
  const send = vi.fn(async () => new Response(null, { status: 401 }));
  await publishMessagePings(undefined, "conv-1", ["user-1"], send as typeof fetch);
  await publishMessagePings(env, "conv-1", [], send as typeof fetch);
  expect(send).not.toHaveBeenCalled();
  await expect(publishMessagePings(env, "conv-1", ["user-1"], send as typeof fetch)).rejects.toThrow("401");
});

it("keeps message writes off the shared changes ping", async () => {
  const publish = vi.fn(async () => {});
  const app = new Hono<AppEnv>();
  app.use("/api/*", announceChanges(publish));
  app.post("/api/messages/:id/messages", (c) => c.json({ id: "m1" }, 201));
  expect((await app.request("/api/messages/c1/messages", { method: "POST" })).status).toBe(201);
  expect(publish).not.toHaveBeenCalled();
});
