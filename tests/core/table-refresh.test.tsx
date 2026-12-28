import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { usePagedList } from "../../src/app/paging";
import { useResource } from "../../src/app/useResource";
import { DataTable, LOADING_DELAY_MS } from "../../src/components/shared";
import type { Page } from "../../src/services/core";

// A table loading again (another sort, filter or search) keeps its
// rows on screen, dimmed under a thin bar; only the first load is `loading`,
// which screens show as the spinner.
type Row = { id: string; name: string };
const rows = (...names: string[]): Row[] => names.map((name) => ({ id: name, name }));

// Each call answers when the test resolves it.
function pending<T>() {
  const calls: { args: unknown[]; resolve: (value: T) => void }[] = [];
  const load = vi.fn((...args: unknown[]) => new Promise<T>((resolve) => calls.push({ args, resolve })));
  return { load, calls, answer: (value: T) => act(async () => calls[calls.length - 1].resolve(value)) };
}

it("usePagedList: loading on the first load only, refreshing with the previous rows for new filters, loadingMore for the next page", async () => {
  const api = pending<Page<Row>>();
  const { result, rerender } = renderHook(({ filter }) => usePagedList(["refresh-test", filter], (cursor) => api.load(filter, cursor)), {
    initialProps: { filter: "all" },
  });
  // First load: nothing to show yet.
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(result.current).toMatchObject({ data: undefined, refreshing: false });
  await api.answer({ rows: rows("Amy", "Zed"), next: "c2" });
  await waitFor(() => expect(result.current.data).toEqual(rows("Amy", "Zed")));
  expect(result.current).toMatchObject({ loading: false, refreshing: false });

  // Another filter: the rows stay while the new ones load.
  rerender({ filter: "open" });
  await waitFor(() => expect(result.current.refreshing).toBe(true));
  expect(result.current).toMatchObject({ loading: false, data: rows("Amy", "Zed") });
  await api.answer({ rows: rows("Amy"), next: "c3" });
  await waitFor(() => expect(result.current.data).toEqual(rows("Amy")));
  expect(result.current).toMatchObject({ loading: false, refreshing: false });

  // The next page is loadingMore, not a refresh.
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.loadingMore).toBe(true));
  expect(result.current).toMatchObject({ loading: false, refreshing: false });
  await api.answer({ rows: rows("Bo"), next: null });
  await waitFor(() => expect(result.current.data).toEqual(rows("Amy", "Bo")));

  // A filter with no results is empty only once its answer arrives.
  rerender({ filter: "none" });
  await waitFor(() => expect(result.current.refreshing).toBe(true));
  expect(result.current.data).toEqual(rows("Amy", "Bo"));
  await api.answer({ rows: [], next: null });
  await waitFor(() => expect(result.current.data).toEqual([]));
  expect(result.current.refreshing).toBe(false);
});

it("useResource: a reload, or a new key with keepPrevious, is refreshing rather than loading", async () => {
  const api = pending<Row[]>();
  const { result, rerender } = renderHook(({ term }) => useResource(["refresh-test-resource", term], () => api.load(term), { keepPrevious: true }), {
    initialProps: { term: "" },
  });
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(result.current.refreshing).toBe(false);
  await api.answer(rows("Amy", "Zed"));
  await waitFor(() => expect(result.current.loading).toBe(false));

  act(() => result.current.reload());
  await waitFor(() => expect(result.current.refreshing).toBe(true));
  expect(result.current).toMatchObject({ loading: false, data: rows("Amy", "Zed") });
  await api.answer(rows("Amy", "Zed"));
  await waitFor(() => expect(result.current.refreshing).toBe(false));

  rerender({ term: "a" });
  await waitFor(() => expect(result.current.refreshing).toBe(true));
  expect(result.current).toMatchObject({ loading: false, data: rows("Amy", "Zed") });
  await api.answer(rows("Amy"));
  await waitFor(() => expect(result.current.data).toEqual(rows("Amy")));
});

it("useResource without keepPrevious still shows nothing from the previous key (a record page)", async () => {
  const api = pending<Row>();
  const { result, rerender } = renderHook(({ id }) => useResource(["refresh-test-record", id], () => api.load(id)), {
    initialProps: { id: "a" },
  });
  await api.answer({ id: "a", name: "Amy" });
  await waitFor(() => expect(result.current.data).toEqual({ id: "a", name: "Amy" }));
  rerender({ id: "b" });
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(result.current).toMatchObject({ data: undefined, refreshing: false });
});

const columns: ColumnDef<Row, unknown>[] = [{ accessorKey: "name", header: "Name" }];
const paging = (refreshing: boolean) => ({ hasMore: false, loadingMore: false, loadMore: () => {}, refreshing });

it("DataTable dims its rows under a thin bar while refreshing, after the delay, and keeps them", () => {
  vi.useFakeTimers();
  try {
    const view = render(<TestAuth><DataTable data={rows("Amy", "Zed")} columns={columns} copyKey="test.refresh" paging={paging(true)} /></TestAuth>);
    const card = document.querySelector(".table-card")!;
    expect(card).toHaveAttribute("aria-busy", "true");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.queryByRole("status", { name: "Loading Records" })).toBeNull();
    // No bar for a fast refresh.
    expect(card.querySelector("[data-refreshing]")).toBeNull();
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS); });
    expect(card.querySelector("[data-refreshing]")).not.toBeNull();

    view.rerender(<TestAuth><DataTable data={rows("Amy")} columns={columns} copyKey="test.refresh" paging={paging(false)} /></TestAuth>);
    expect(card).not.toHaveAttribute("aria-busy");
    expect(card.querySelector("[data-refreshing]")).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(2);

    // A table given `refreshing` directly (a useResource list) does the same.
    view.rerender(<TestAuth><DataTable data={rows("Amy")} columns={columns} copyKey="test.refresh" refreshing /></TestAuth>);
    expect(card).toHaveAttribute("aria-busy", "true");
  } finally {
    vi.useRealTimers();
  }
});
