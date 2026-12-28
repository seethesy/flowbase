import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { RECONNECT_GAP_MS, startLiveUpdates, type ChangeTransport } from "../../src/app/liveUpdates";
import { usePagedList } from "../../src/app/paging";
import { useResource, RENEW_BEFORE_MS } from "../../src/app/useResource";
import { queryClient } from "../../src/app/queryClient";
import { markStale } from "../../src/app/queryAreas";
import {
  BACKGROUND_FLOOR_MS,
  noteRequest,
  refetchEntries,
  refetchInBackground,
  resetRefetchCauses,
  startRefetchDiagnostic,
} from "../../src/app/refetch-causes";
import { DataTable } from "../../src/components/shared";
import type { Page } from "../../src/services/core";
import type { ChangeArea } from "../../shared/realtime";

// Background refreshes (pings, reconnects, the fallback timer, renewals of
// expiring links) are quiet and rate-limited: each names its cause, none
// shows on screen, and none can make an idle screen fetch every second.
let visibility: DocumentVisibilityState = "visible";
beforeEach(() => {
  resetRefetchCauses();
  queryClient.clear();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  delete (document as { visibilityState?: unknown }).visibilityState;
  localStorage.removeItem("flowbase.refetchLog");
});

function fakeTransport() {
  const state: {
    ping: (areas?: ChangeArea[] | null, origin?: string) => void;
    connect: (connected: boolean) => void;
  } = { ping: () => {}, connect: () => {} };
  const transport: ChangeTransport = ({ onPing, onConnected }) => {
    state.ping = onPing;
    state.connect = onConnected;
    return () => {};
  };
  return { state, transport };
}

// The Inventory list: one page, counting its loads.
function inventoryList() {
  const loads = { count: 0, at: [] as number[] };
  const hook = renderHook(() =>
    usePagedList(["inventory-items", "list", "master"], async (): Promise<Page<{ id: string; name: string }>> => {
      loads.count += 1;
      loads.at.push(Date.now());
      return { rows: [{ id: "chair", name: `Chair ${loads.count}` }], next: null };
    }),
  );
  return { loads, hook };
}

it("an idle, connected Inventory page fetches its list once in 60 seconds", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = inventoryList();
  await waitFor(() => expect(hook.result.current.data).toHaveLength(1));
  act(() => state.connect(true));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(loads.count).toBe(1);
  stop();
});

it("a connection that drops and returns 10 times in 20 seconds refreshes the screen once", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = inventoryList();
  await waitFor(() => expect(hook.result.current.data).toHaveLength(1));
  act(() => state.connect(true));
  await vi.advanceTimersByTimeAsync(1_000);
  for (let flap = 0; flap < 10; flap += 1) {
    act(() => state.connect(false));
    await vi.advanceTimersByTimeAsync(1_000);
    act(() => state.connect(true));
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(loads.count).toBe(2);
  // Pings may have been lost in the later drops: one catch-up once the gap
  // since the first reconnect has passed, and nothing more while it holds.
  await vi.advanceTimersByTimeAsync(RECONNECT_GAP_MS - 20_000 + 1_000);
  await waitFor(() => expect(loads.count).toBe(3));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(loads.count).toBe(3);
  stop();
});

it("a ping for another area does not refetch the Inventory list; an inventory ping does", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport);
  const { loads, hook } = inventoryList();
  await waitFor(() => expect(hook.result.current.data).toHaveLength(1));
  act(() => state.connect(true));
  act(() => state.ping(["events"]));
  await vi.advanceTimersByTimeAsync(600);
  act(() => state.ping(["leads", "tasks"]));
  await vi.advanceTimersByTimeAsync(600);
  expect(loads.count).toBe(1);
  // Another person's inventory change shows within a second.
  act(() => state.ping(["inventory"]));
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(hook.result.current.data?.[0].name).toBe("Chair 2"));
  stop();
});

it("refetches the same list in the background at most once in 10 seconds, but at once after this tab's own save", async () => {
  const { state, transport } = fakeTransport();
  const stop = startLiveUpdates(transport, { clientId: "tab-self-0001" });
  const { loads, hook } = inventoryList();
  await waitFor(() => expect(hook.result.current.data).toHaveLength(1));
  act(() => state.connect(true));
  act(() => state.ping(["inventory"]));
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(loads.count).toBe(2));
  // A second ping soon after waits for the floor, then refetches once.
  act(() => state.ping(["inventory"]));
  await vi.advanceTimersByTimeAsync(600);
  act(() => state.ping(["inventory"]));
  await vi.advanceTimersByTimeAsync(600);
  expect(loads.count).toBe(2);
  await vi.advanceTimersByTimeAsync(BACKGROUND_FLOOR_MS);
  await waitFor(() => expect(loads.count).toBe(3));
  const gaps = loads.at.slice(1).map((at, index) => at - loads.at[index]);
  expect(gaps[1]).toBeGreaterThanOrEqual(BACKGROUND_FLOOR_MS);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(loads.count).toBe(3);
  // The person's own save: not held back.
  markStale(queryClient, ["inventory"]);
  act(() => state.ping(["inventory"], "tab-self-0001"));
  await vi.advanceTimersByTimeAsync(600);
  await waitFor(() => expect(loads.count).toBe(4));
  stop();
});

it("renews expiring links once before they expire", async () => {
  const loads: number[] = [];
  const hook = renderHook(() =>
    useResource(["photos", "renew-ok"], async () => {
      loads.push(Date.now());
      return { urlsExpireAt: new Date(Date.now() + 300_000).toISOString() };
    }, { expiresAt: (data) => data.urlsExpireAt }),
  );
  await waitFor(() => expect(hook.result.current.data).toBeDefined());
  await vi.advanceTimersByTimeAsync(300_000 - RENEW_BEFORE_MS - 1_000);
  expect(loads).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(2_000);
  await waitFor(() => expect(loads).toHaveLength(2));
  hook.unmount();
});

it("renews links that come back already due with growing pauses, never twice in 10 seconds", async () => {
  const loads: number[] = [];
  // The device clock runs ahead: every answer is already inside the
  // renewal window.
  const hook = renderHook(() =>
    useResource(["photos", "renew-skewed"], async () => {
      loads.push(Date.now());
      return { urlsExpireAt: new Date(Date.now() + 5_000).toISOString() };
    }, { expiresAt: (data) => data.urlsExpireAt }),
  );
  await waitFor(() => expect(hook.result.current.data).toBeDefined());
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  const gaps = loads.slice(1).map((at, index) => at - loads[index]);
  expect(gaps.length).toBeGreaterThanOrEqual(3);
  expect(gaps.length).toBeLessThan(10);
  for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(BACKGROUND_FLOOR_MS);
  for (let index = 1; index < gaps.length; index += 1) expect(gaps[index]).toBeGreaterThanOrEqual(gaps[index - 1]);
  expect(gaps[gaps.length - 1]).toBeGreaterThan(gaps[0]);
  // Nothing runs while the page is hidden.
  const before = loads.length;
  visibility = "hidden";
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(loads).toHaveLength(before);
  hook.unmount();
});

type Row = { id: string; name: string };
// Each call answers (or fails) when the test says.
function pending() {
  const calls: { resolve: (value: Page<Row>) => void; reject: (error: Error) => void }[] = [];
  const load = () => new Promise<Page<Row>>((resolve, reject) => calls.push({ resolve, reject }));
  const last = () => calls[calls.length - 1];
  return {
    load,
    answer: (rows: Row[]) => act(async () => last().resolve({ rows, next: null })),
    fail: (message: string) => act(async () => last().reject(new Error(message))),
    count: () => calls.length,
  };
}

it("a background refetch shows no refresh and no failure, and keeps the rows; a reload the person asked for shows both", async () => {
  const api = pending();
  const { result } = renderHook(() => usePagedList(["inventory-items", "quiet"], api.load));
  await api.answer([{ id: "a", name: "Amy" }]);
  await waitFor(() => expect(result.current.data).toHaveLength(1));
  const background = () =>
    act(() => refetchInBackground(queryClient, (query) => query.queryKey[1] === "quiet", "ping", ["inventory"]));

  background();
  await waitFor(() => expect(api.count()).toBe(2));
  expect(result.current.refreshing).toBe(false);
  await api.fail("Network down");
  await vi.advanceTimersByTimeAsync(0);
  expect(result.current).toMatchObject({ error: undefined, refreshing: false, data: [{ id: "a", name: "Amy" }] });

  // The next one tries again and its answer replaces the rows.
  await vi.advanceTimersByTimeAsync(BACKGROUND_FLOOR_MS);
  background();
  await waitFor(() => expect(api.count()).toBe(3));
  await api.answer([{ id: "a", name: "Amy B" }]);
  await waitFor(() => expect(result.current.data?.[0].name).toBe("Amy B"));

  // The person's reload: the bar shows while it runs, and its failure shows.
  act(() => result.current.reload());
  await waitFor(() => expect(result.current.refreshing).toBe(true));
  await api.fail("Network down");
  await waitFor(() => expect(result.current.error).toBe("Network down"));
  expect(result.current.data?.[0].name).toBe("Amy B");
});

it("logs each refetch with its cause and request when the diagnostic is on, and warns once about a request that keeps refetching", async () => {
  localStorage.setItem("flowbase.refetchLog", "on");
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const stopLog = startRefetchDiagnostic(queryClient);
  try {
    const { result } = renderHook(() =>
      useResource(["inventory-items", "logged"], async () => {
        noteRequest("/api/inventory/items?list=master&search=chairs");
        return 1;
      }),
    );
    await waitFor(() => expect(result.current.data).toBe(1));
    act(() => refetchInBackground(queryClient, (query) => query.queryKey[1] === "logged", "ping", ["inventory"]));
    await vi.advanceTimersByTimeAsync(10);
    const entries = refetchEntries(true);
    expect(entries.map((entry) => entry.cause)).toEqual(["load", "ping (inventory)"]);
    // The address with its parameter names only, never their values.
    expect(entries[1].request).toBe("/api/inventory/items?list&search");
    expect(entries[1].time).toMatch(/^\d{4}-\d\d-\d\dT/);

    // Six fetches in 30 seconds that nobody asked for: one warning.
    for (let index = 0; index < 6; index += 1) {
      await act(() => queryClient.refetchQueries({ queryKey: ["inventory-items", "logged"] }));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("/api/inventory/items?list&search");
    // The person's own reload is never counted.
    act(() => result.current.reload());
    await vi.advanceTimersByTimeAsync(10);
    expect(refetchEntries(true).at(-1)?.cause).toBe("asked");
  } finally {
    stopLog();
    info.mockRestore();
    warn.mockRestore();
  }
});

it("logs nothing while the diagnostic is off", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const stopLog = startRefetchDiagnostic(queryClient);
  try {
    const { result } = renderHook(() => useResource(["inventory-items", "unlogged"], async () => 1));
    await waitFor(() => expect(result.current.data).toBe(1));
    expect(refetchEntries(true)).toEqual([]);
    expect(info).not.toHaveBeenCalled();
  } finally {
    stopLog();
    info.mockRestore();
  }
});

// ---- The table keeps what the person has on screen -------------------

type Item = { id: string; name: string; updatedAt: string };
const item = (id: string, name: string, updatedAt = "v1"): Item => ({ id, name, updatedAt });

it("a refresh that brings a new value for a row being edited keeps the typed text and focus, and saves against the row as it was", async () => {
  vi.useRealTimers();
  const user = userEvent.setup();
  const save = vi.fn<(row: Item, value: string) => Promise<void>>().mockResolvedValue(undefined);
  const columns: ColumnDef<Item, unknown>[] = [{ accessorKey: "name", header: "Name", meta: { edit: "text", onEdit: save } }];
  const table = (rows: Item[]) => <TestAuth><DataTable data={rows} columns={columns} copyKey="test.quiet" /></TestAuth>;
  const view = render(table([item("a", "Amy"), item("b", "Bo")]));
  await user.click(screen.getByRole("button", { name: "Bo" }));
  const input = screen.getByRole("textbox");
  await user.clear(input);
  await user.type(input, "Bob typed");
  // Another person renamed the row; a row above was removed.
  view.rerender(table([item("b", "Bo fresh", "v2")]));
  expect(screen.getByRole("textbox")).toHaveValue("Bob typed");
  expect(screen.getByRole("textbox")).toHaveFocus();
  await user.keyboard("{Enter}");
  // The save carries the row as it was when editing started, so the
  // stale-save check sees the other person's change.
  expect(save).toHaveBeenCalledWith(item("b", "Bo"), "Bob typed");

  // Cancelling shows the fresh value that arrived meanwhile.
  view.rerender(table([item("b", "Bo fresh", "v2")]));
  await user.click(screen.getByRole("button", { name: "Bob typed" }));
  view.rerender(table([item("b", "Bo newest", "v3")]));
  expect(screen.getByRole("textbox")).toHaveValue("Bob typed");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Bo newest" })).toBeInTheDocument();
});

it("a refresh of the same list keeps the page; a new list starts at page 1", async () => {
  vi.useRealTimers();
  const user = userEvent.setup();
  const columns: ColumnDef<Item, unknown>[] = [{ accessorKey: "name", header: "Name" }];
  const rows = (first: string) => [item("r0", first), ...Array.from({ length: 39 }, (_, index) => item(`r${index + 1}`, `Row ${index + 1}`))];
  const table = (data: Item[], listKey: string) => (
    <TestAuth><DataTable data={data} columns={columns} copyKey="test.quiet-pages"
      paging={{ hasMore: false, loadingMore: false, loadMore: () => {}, listKey }} /></TestAuth>
  );
  const view = render(table(rows("Row 0"), "list-a"));
  await user.click(screen.getByRole("button", { name: "Next Page" }));
  expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
  // Another person renamed the first row: same list, same page.
  view.rerender(table(rows("Row 0 renamed"), "list-a"));
  expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
  // Another filter: a new list.
  view.rerender(table(rows("Row 0 renamed"), "list-b"));
  expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
});

it("a row another person removed leaves the selection, which counts only the rows still there", async () => {
  vi.useRealTimers();
  const columns: ColumnDef<Item, unknown>[] = [{ accessorKey: "name", header: "Name" }];
  const selection = { rowId: (row: Item) => row.id, onDelete: async () => ({ deleted: [], skipped: [] }) };
  const table = (data: Item[]) => <TestAuth><DataTable data={data} columns={columns} copyKey="test.quiet-select" selection={selection} /></TestAuth>;
  const view = render(table([item("a", "Amy"), item("b", "Bo"), item("c", "Cy")]));
  const user = userEvent.setup();
  await user.click(screen.getByText("Amy"));
  await user.keyboard("{Shift>}");
  await user.click(screen.getByText("Cy"));
  await user.keyboard("{/Shift}");
  expect(await screen.findByText("3 selected")).toBeInTheDocument();
  view.rerender(table([item("a", "Amy"), item("c", "Cy")]));
  expect(screen.getByText("2 selected")).toBeInTheDocument();
});
