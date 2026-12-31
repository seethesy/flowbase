import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  onDataChanged,
  receiveOwnPing,
  sessionRechecks,
  startLiveUpdates,
  supabaseTransport,
  type ChangeTransport,
} from "../../src/app/liveUpdates";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useResource } from "../../src/app/useResource";
import { ApiRequestError } from "../../src/services/core";
import { CHANGED_EVENT, CHANGES_CHANNEL, POLL_FALLBACK_MS, type ChangeArea } from "../../shared/realtime";
import { affectedBy, markStale } from "../../src/app/queryAreas";
import { queryClient } from "../../src/app/queryClient";
import { BACKGROUND_FLOOR_MS, resetRefetchCauses } from "../../src/app/refetch-causes";
import { routeAreas } from "../../worker/realtime";

// One shared "changed" ping subscription (ADR-11) makes visible
// screens refetch through the API; a 30-second poll covers Realtime outages.
let visibility: DocumentVisibilityState = "visible";
const setVisibility = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
};
beforeEach(() => {
  resetRefetchCauses();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  delete (document as { visibilityState?: unknown }).visibilityState;
});

// A transport the test drives: ping() and connect(), plus how often it was
// opened and closed.
function fakeTransport() {
  const state: {
    opened: number;
    closed: number;
    ping: (areas?: ChangeArea[] | null, origin?: string) => void;
    connect: (connected: boolean) => void;
  } = { opened: 0, closed: 0, ping: () => {}, connect: () => {} };
  const transport: ChangeTransport = ({ onPing, onConnected }) => {
    state.opened += 1;
    state.ping = onPing;
    state.connect = onConnected;
    return () => {
      state.closed += 1;
    };
  };
  return { state, transport };
}

// A screen showing data; counts how often it loaded.
function screen(key = "live-test", ...rest: string[]) {
  const loads = { count: 0 };
  const hook = renderHook(() =>
    useResource([key, ...rest], async () => {
      loads.count += 1;
      return loads.count;
    }),
  );
  return { loads, hook };
}

it("refetches visible screens once per burst of pings while connected, without polling", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = screen();
  await waitFor(() => expect(hook.result.current.data).toBe(1));
  act(() => state.connect(true));
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS * 3);
  expect(loads.count).toBe(1);

  act(() => {
    state.ping();
    state.ping();
    state.ping();
  });
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(hook.result.current.data).toBe(2));
  expect(loads.count).toBe(2);
  stop();
});

it("polls every 30 seconds while Realtime is unavailable", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = screen();
  await waitFor(() => expect(hook.result.current.data).toBe(1));
  act(() => state.connect(false));
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS - 1_000);
  expect(loads.count).toBe(1);
  await vi.advanceTimersByTimeAsync(1_000);
  await waitFor(() => expect(hook.result.current.data).toBe(2));
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS);
  await waitFor(() => expect(loads.count).toBe(3));

  // Connecting stops the poll; a later drop starts it again.
  act(() => state.connect(true));
  const connectedLoads = loads.count;
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS * 2);
  expect(loads.count).toBe(connectedLoads);
  stop();
});

it("does no work while hidden and catches up once on return", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = screen();
  await waitFor(() => expect(hook.result.current.data).toBe(1));

  // Realtime down and the tab hidden: no polling.
  act(() => setVisibility("hidden"));
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS * 3);
  expect(loads.count).toBe(1);
  act(() => setVisibility("visible"));
  await waitFor(() => expect(loads.count).toBe(2));

  // Connected: a ping while hidden waits for the tab to return.
  act(() => state.connect(true));
  act(() => setVisibility("hidden"));
  act(() => state.ping());
  // Past the background floor since the catch-up above.
  await vi.advanceTimersByTimeAsync(BACKGROUND_FLOOR_MS);
  expect(loads.count).toBe(2);
  act(() => setVisibility("visible"));
  await waitFor(() => expect(hook.result.current.data).toBe(3));
  expect(loads.count).toBe(3);
  stop();
});

it("refetches once after reconnecting, since pings were lost meanwhile", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = screen();
  await waitFor(() => expect(hook.result.current.data).toBe(1));
  act(() => state.connect(true));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(loads.count).toBe(1);
  act(() => state.connect(false));
  act(() => state.connect(true));
  await waitFor(() => expect(loads.count).toBe(2));
  stop();
});

it("shares one subscription and timer among repeated mounts", async () => {
  const { state, transport } = fakeTransport();
  const releases = [
    startLiveUpdates(transport),
    startLiveUpdates(transport),
    startLiveUpdates(transport),
  ];
  expect(state.opened).toBe(1);
  // Two screens on the same data share one request per refresh.
  const loads = { count: 0 };
  const load = async () => {
    loads.count += 1;
    return loads.count;
  };
  const first = renderHook(() => useResource(["shared-key"], load));
  const second = renderHook(() => useResource(["shared-key"], load));
  await waitFor(() => expect(second.result.current.data).toBe(1));
  expect(first.result.current.data).toBe(1);
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS);
  await waitFor(() => expect(first.result.current.data).toBe(2));
  await vi.advanceTimersByTimeAsync(100);
  expect(loads.count).toBe(2);

  releases[0]();
  releases[0]();
  releases[1]();
  expect(state.closed).toBe(0);
  releases[2]();
  expect(state.closed).toBe(1);
  // Stopped: no timer is left behind.
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS * 3);
  expect(loads.count).toBe(2);
  // A later mount starts a fresh subscription.
  startLiveUpdates(transport)();
  expect(state.opened).toBe(2);
});

it("stops refetching a screen once it unmounts", async () => {
  const { transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = screen();
  await waitFor(() => expect(hook.result.current.data).toBe(1));
  hook.unmount();
  await vi.advanceTimersByTimeAsync(POLL_FALLBACK_MS * 2);
  expect(loads.count).toBe(1);
  stop();
});

it("drops data the reader may no longer see when a refetch is refused", async () => {
  let allowed = true;
  const hook = renderHook(() =>
    useResource(["revoked-record"], async () => {
      if (!allowed)
        throw new ApiRequestError(403, "FORBIDDEN", "You can't see this.");
      return { name: "Private client" };
    }),
  );
  await waitFor(() =>
    expect(hook.result.current.data).toEqual({ name: "Private client" }),
  );
  allowed = false;
  act(() => hook.result.current.reload());
  await waitFor(() => expect(hook.result.current.error).toBe("You can't see this."));
  expect(hook.result.current.data).toBeUndefined();
});

it("keeps showing data when a refetch fails for another reason", async () => {
  let failing = false;
  const hook = renderHook(() =>
    useResource(["flaky-record"], async () => {
      if (failing) throw new Error("Network down");
      return "Loaded";
    }),
  );
  await waitFor(() => expect(hook.result.current.data).toBe("Loaded"));
  failing = true;
  act(() => hook.result.current.reload());
  await waitFor(() => expect(hook.result.current.error).toBe("Network down"));
  expect(hook.result.current.data).toBe("Loaded");
});

// A ping refetches only the screens its areas cover.
it("refetches only the screens a ping's areas cover", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const leads = screen("leads", "inbox");
  const inventory = screen("inventory-items", "master");
  const kitchen = screen("kitchen-overview");
  await waitFor(() => expect(kitchen.hook.result.current.data).toBe(1));
  await waitFor(() => expect(leads.hook.result.current.data).toBe(1));
  await waitFor(() => expect(inventory.hook.result.current.data).toBe(1));
  act(() => state.connect(true));

  act(() => state.ping(["leads"]));
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(leads.hook.result.current.data).toBe(2));
  await vi.advanceTimersByTimeAsync(100);
  expect(inventory.loads.count).toBe(1);
  expect(kitchen.loads.count).toBe(1);

  // Pings that settle together refetch the union of their areas, once.
  act(() => {
    state.ping(["inventory"]);
    state.ping(["kitchen"]);
  });
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(kitchen.hook.result.current.data).toBe(2));
  await waitFor(() => expect(inventory.hook.result.current.data).toBe(2));
  expect(leads.loads.count).toBe(2);
  stop();
});

// What each of the Sales lists shows, by the writes that change it: the browser
// hears of a write as the areas its address stands for.
const EVENT = "/api/events/1";
it.each<[name: string, key: [string, ...string[]], changedBy: string[]]>([
  ["Payment", ["payments", "all"], [`${EVENT}/payments`, EVENT, "/api/clients/1"]],
  ["Contracts", ["contracts", "all"], ["/api/leads/1/status", "/api/proposals/event/1/addendums", EVENT, "/api/clients/1"]],
  ["Invoices", ["invoices"], [`${EVENT}/payments`, "/api/invoices/1/send", "/api/invoices/1"]],
  ["an event's own invoices", ["invoices", "event-1"], [`${EVENT}/payments`, "/api/invoices/1/send"]],
])("fetches %s again after a write that changes it, and not after one to an inventory item or a task", async (_name, [key, ...rest], changedBy) => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = screen(key, ...rest);
  await waitFor(() => expect(hook.result.current.data).toBe(1));
  act(() => state.connect(true));
  const hear = async (path: string) => {
    const areas = routeAreas(path);
    expect(areas, path).not.toBeNull();
    act(() => state.ping(areas));
    await vi.advanceTimersByTimeAsync(BACKGROUND_FLOOR_MS + 1_000);
  };
  for (const path of ["/api/inventory/items/1", "/api/tasks/1"]) await hear(path);
  expect(loads.count).toBe(1);
  for (const [index, path] of changedBy.entries()) {
    await hear(path);
    await waitFor(() => expect(loads.count, path).toBe(index + 2));
  }
  stop();
});

it("refetches everything for a ping without areas", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const leads = screen("leads");
  const inventory = screen("inventory-items");
  await waitFor(() => expect(leads.hook.result.current.data).toBe(1));
  await waitFor(() => expect(inventory.hook.result.current.data).toBe(1));
  act(() => state.connect(true));
  act(() => state.ping());
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(leads.hook.result.current.data).toBe(2));
  await waitFor(() => expect(inventory.hook.result.current.data).toBe(2));
  stop();
});

it("reuses a screen's data for 30 seconds unless a ping covers it", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  act(() => state.connect(true));
  const loads = { count: 0 };
  const open = () =>
    renderHook(() =>
      useResource(["leads", "list"], async () => {
        loads.count += 1;
        return loads.count;
      }),
    );
  const first = open();
  await waitFor(() => expect(first.result.current.data).toBe(1));
  first.unmount();
  // Back within 30 seconds: the cached copy, no request.
  await vi.advanceTimersByTimeAsync(10_000);
  const second = open();
  await vi.advanceTimersByTimeAsync(100);
  expect(second.result.current.data).toBe(1);
  expect(loads.count).toBe(1);
  second.unmount();
  // A ping for another area leaves it fresh; one for leads marks it stale.
  act(() => state.ping(["inventory"]));
  await vi.advanceTimersByTimeAsync(600);
  const third = open();
  await vi.advanceTimersByTimeAsync(100);
  expect(loads.count).toBe(1);
  third.unmount();
  act(() => state.ping(["leads"]));
  await vi.advanceTimersByTimeAsync(600);
  const fourth = open();
  await waitFor(() => expect(fourth.result.current.data).toBe(2));
  stop();
});

it("tells listeners which areas changed, so a session re-reads only what they cover", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  act(() => state.connect(true));
  const heard: (readonly ChangeArea[] | null)[] = [];
  const stopListening = onDataChanged((areas) => heard.push(areas));
  act(() => state.ping(["users"]));
  await vi.advanceTimersByTimeAsync(600);
  act(() => state.ping());
  await vi.advanceTimersByTimeAsync(600);
  expect(heard).toEqual([["users"], null]);
  stopListening();
  // A role or status change re-reads the profile; a roles matrix change the
  // permissions; a lead change neither; an unknown change both.
  expect(sessionRechecks(["users"])).toEqual({ policy: false, profile: true });
  expect(sessionRechecks(["settings"])).toEqual({ policy: true, profile: false });
  expect(sessionRechecks(["leads"])).toEqual({ policy: false, profile: false });
  expect(sessionRechecks(null)).toEqual({ policy: true, profile: true });
  stop();
});

it("maps query keys to areas, refetching unknown keys on any change", () => {
  expect(affectedBy(["leads", "inbox"], ["leads"])).toBe(true);
  expect(affectedBy(["leads", "inbox"], ["inventory"])).toBe(false);
  expect(affectedBy(["leads", "inbox"], [])).toBe(false);
  expect(affectedBy(["leads", "inbox"], null)).toBe(true);
  // Settings (roles and permissions among them) can change any screen.
  expect(affectedBy(["inventory-items"], ["settings"])).toBe(true);
  expect(affectedBy(["some-new-screen"], ["kitchen"])).toBe(true);
  expect(affectedBy(["layout-card", "leads", "card-1", "/api/leads"], ["leads"])).toBe(true);
  expect(affectedBy(["layout-card", "leads", "card-1", "/api/leads"], ["kitchen"])).toBe(false);
  // Marketing's Content library shows files, their status and the events' names.
  for (const key of ["content-albums", "content-album", "content-items", "content-review"]) {
    expect(affectedBy([key, "general"], ["tasks"])).toBe(false);
    for (const area of ["documents", "marketing", "events"] as const) expect(affectedBy([key, "general"], [area])).toBe(true);
  }
  // Someone clocked in on an event shows as working there.
  expect(affectedBy(["layout-card", "working-staff", "card-1", "/api/home/working-staff"], ["events"])).toBe(true);
});

// What a write to each path tells of, as the Worker pings it.
it("loads Marketing's lists again for a change to what they show, and for no other", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const orders = screen("marketing", "orders");
  const events = screen("marketing", "events", "past");
  const socialLeads = screen("marketing", "social-leads");
  const lists = [orders, events, socialLeads];
  for (const { hook } of lists) await waitFor(() => expect(hook.result.current.data).toBe(1));
  act(() => state.connect(true));
  const write = async (path: string) => {
    const before = new Map(lists.map((list) => [list, list.loads.count]));
    act(() => state.ping(routeAreas(path)));
    await act(() => vi.advanceTimersByTimeAsync(BACKGROUND_FLOOR_MS + 1_000));
    return lists.filter((list) => list.loads.count > before.get(list)!);
  };
  for (const other of ["/api/inventory/items/1", "/api/tasks/1", "/api/vendors/1", "/api/time/entries/1", "/api/notes/1"])
    expect(await write(other), other).toEqual([]);
  expect(await write("/api/marketing/orders")).toContain(orders);
  const renamedEvent = await write("/api/events/1");
  expect(renamedEvent).toContain(orders);
  expect(renamedEvent).toContain(events);
  expect(await write("/api/venues/1")).toContain(events);
  expect(await write("/api/attachments/1/complete")).toContain(events);
  expect(await write("/api/events/1/poster")).toContain(events);
  expect(await write("/api/events/1/kitchen-menu")).toContain(events);
  expect(await write("/api/leads")).toContain(socialLeads);
  expect(await write("/api/ingest/webhook")).toContain(socialLeads);
  for (const person of ["/api/admin/users/1", "/api/staff/1"]) {
    const renamedPerson = await write(person);
    expect(renamedPerson, person).toContain(orders);
    expect(renamedPerson, person).toContain(socialLeads);
  }
  stop();
});

// The changes channel is private, so the socket takes the session's
// access token before joining, and a refused join leaves polling on.
function fakeSupabase(subscribeStatus: string) {
  const order: string[] = [];
  let ping: ((message: unknown) => void) | undefined;
  const channel = {
    on: vi.fn((_type: string, _filter: unknown, handler: (message: unknown) => void) => {
      ping = handler;
      return channel;
    }),
    subscribe: vi.fn((callback: (status: string) => void) => {
      order.push("subscribe");
      callback(subscribeStatus);
      return channel;
    }),
  };
  const client = {
    realtime: { setAuth: vi.fn(async () => { order.push("setAuth"); }) },
    channel: vi.fn((name: string, options: unknown) => {
      order.push(`channel ${name} ${JSON.stringify(options)}`);
      return channel;
    }),
    removeChannel: vi.fn(async () => "ok"),
  };
  return { client: client as unknown as SupabaseClient, raw: client, order, ping: (message: unknown) => ping?.(message) };
}

it("joins the private changes channel with the session's token", async () => {
  const fake = fakeSupabase("SUBSCRIBED");
  const onPing = vi.fn();
  const onConnected = vi.fn();
  const stop = supabaseTransport(fake.client)({ onPing, onConnected });
  await waitFor(() => expect(onConnected).toHaveBeenCalledWith(true));
  expect(fake.order).toEqual(["setAuth", `channel ${CHANGES_CHANNEL} {"config":{"private":true}}`, "subscribe"]);
  expect(fake.raw.channel.mock.results[0].value.on).toHaveBeenCalledWith("broadcast", { event: CHANGED_EVENT }, expect.any(Function));
  fake.ping({ payload: { at: "2026-12-07T00:00:00Z", areas: ["leads"] } });
  expect(onPing).toHaveBeenCalledWith(["leads"]);
  stop();
  expect(fake.raw.removeChannel).toHaveBeenCalledTimes(1);
  expect(onConnected).toHaveBeenLastCalledWith(false);
});

it("reports a refused join as not connected, so screens keep polling", async () => {
  const fake = fakeSupabase("CHANNEL_ERROR");
  const onConnected = vi.fn();
  const stop = supabaseTransport(fake.client)({ onPing: vi.fn(), onConnected });
  await waitFor(() => expect(onConnected).toHaveBeenCalledWith(false));
  expect(onConnected).not.toHaveBeenCalledWith(true);
  stop();
});

it("never joins when stopped before the token is set", async () => {
  const fake = fakeSupabase("SUBSCRIBED");
  const stop = supabaseTransport(fake.client)({ onPing: vi.fn(), onConnected: vi.fn() });
  stop();
  await waitFor(() => expect(fake.raw.realtime.setAuth).toHaveBeenCalled());
  await Promise.resolve();
  expect(fake.raw.channel).not.toHaveBeenCalled();
});

// A write's own ping (it names this tab) doesn't load again what the
// screen already shows after its save; a ping from anyone else still does.
it("skips refetching what this tab's own save already reloaded, and still refetches for other tabs", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport, { clientId: "tab-self-0001" });
  const reloaded = screen("live-own", "reloaded");
  const other = screen("live-own", "other");
  await waitFor(() => expect(reloaded.hook.result.current.data).toBe(1));
  await waitFor(() => expect(other.hook.result.current.data).toBe(1));
  act(() => state.connect(true));

  // The save marked its areas stale (services/core.ts send); the screen that
  // saved loaded its own data again (or showed the change optimistically).
  markStale(queryClient, ["tasks"]);
  act(() => reloaded.hook.result.current.reload());
  await waitFor(() => expect(reloaded.loads.count).toBe(2));

  act(() => state.ping(["tasks"], "tab-self-0001"));
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(other.loads.count).toBe(2));
  expect(reloaded.loads.count).toBe(2);

  // Another tab's change: everything on view that shows the area loads again.
  act(() => state.ping(["tasks"], "tab-other-0002"));
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(reloaded.loads.count).toBe(3));
  await waitFor(() => expect(other.loads.count).toBe(3));
  stop();
});

// A personal note's change comes on the person's own topic, not the shared one.
it("refetches what a ping on the person's own topic names, except in the tab that saved it", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport, { clientId: "tab-self-0001" });
  const notes = screen("notes", "place", "own-ping");
  await waitFor(() => expect(notes.hook.result.current.data).toBe(1));
  act(() => state.connect(true));
  act(() => receiveOwnPing({ areas: ["notes"], origin: "tab-self-0001" }));
  await vi.advanceTimersByTimeAsync(600);
  expect(notes.loads.count).toBe(1);
  act(() => receiveOwnPing({ areas: ["notes"], origin: "tab-other-0002" }));
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(notes.loads.count).toBe(2));
  stop();
});

it("reads the tab id from a Realtime ping", async () => {
  const handlers: { broadcast?: (message: unknown) => void } = {};
  const channel = {
    on: (_type: string, _filter: unknown, handler: (message: unknown) => void) => {
      handlers.broadcast = handler;
      return channel;
    },
    subscribe: () => channel,
  };
  const client = {
    realtime: { setAuth: async () => undefined },
    channel: () => channel,
    removeChannel: async () => undefined,
  } as unknown as SupabaseClient;
  const pings: unknown[][] = [];
  const disconnect = supabaseTransport(client)({ onPing: (...args) => pings.push(args), onConnected: () => {} });
  await waitFor(() => expect(handlers.broadcast).toBeDefined());
  handlers.broadcast?.({ payload: { at: "2026-12-07T00:00:00Z", areas: ["pull-lists"], origin: "tab-self-0001" } });
  handlers.broadcast?.({ payload: { at: "2026-12-07T00:00:00Z", areas: ["tasks"], origin: "not a tab id!" } });
  expect(pings).toEqual([[["pull-lists"], "tab-self-0001"], [["tasks"]]]);
  disconnect();
});
