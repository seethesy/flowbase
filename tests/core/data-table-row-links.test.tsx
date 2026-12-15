import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "@tanstack/react-table";
import { TestAuth } from "../auth-provider";
import { DataTable } from "../../src/components/shared";
import { backStateKey, keyHistoryEntry, useBackState } from "../../src/app/back-state";

// FLOW-614: rows that open their record's page are links.
type Row = { id: string; name: string; size: number };
const rows: Row[] = [
  { id: "r1", name: "Alpha", size: 3 },
  { id: "r2", name: "Bravo", size: 1 },
  { id: "r3", name: "Charlie", size: 2 },
];
const columns: ColumnDef<Row, unknown>[] = [
  { accessorKey: "name", header: "Name" },
  { accessorKey: "size", header: "Size" },
];

function renderTable(selection = false) {
  const router = createMemoryRouter([
    {
      path: "/list",
      element: (
        <TestAuth>
          <DataTable data={rows} columns={columns} rowHref={(row) => `/things/${row.id}`}
            selection={selection ? { rowId: (row) => row.id } : undefined} />
        </TestAuth>
      ),
    },
    { path: "/things/:id", element: <p>Thing page</p> },
  ], { initialEntries: ["/list"] });
  render(<RouterProvider router={router} />);
  return router;
}

describe("DataTable rows with rowHref (FLOW-614)", () => {
  let open: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    open = vi.spyOn(window, "open").mockImplementation(() => null);
  });
  afterEach(() => open.mockRestore());

  it("renders each row's first cell as a link to its page", () => {
    renderTable();
    expect(screen.getByRole("link", { name: "Alpha" })).toHaveAttribute("href", "/things/r1");
    expect(screen.getByRole("link", { name: "Charlie" })).toHaveAttribute("href", "/things/r3");
  });

  it("opens the page on a click anywhere on the row", async () => {
    const router = renderTable();
    await userEvent.click(screen.getByRole("cell", { name: "1" }));
    expect(router.state.location.pathname).toBe("/things/r2");
  });

  it("opens a new tab on Ctrl-click or a middle-click, and leaves the list", () => {
    const router = renderTable(true);
    const cell = screen.getByRole("cell", { name: "1" });
    fireEvent.pointerDown(cell, { button: 0, ctrlKey: true });
    fireEvent.click(cell, { button: 0, ctrlKey: true });
    expect(open).toHaveBeenLastCalledWith("#/things/r2", "_blank", "noopener");
    fireEvent(cell, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe("/list");
    // Ctrl-click opens rather than selects (Shift-click and drag still select).
    expect(screen.getByRole("row", { name: /Bravo/ })).not.toHaveAttribute("aria-selected", "true");
  });
});

describe("useBackState (FLOW-614)", () => {
  beforeEach(() => sessionStorage.clear());

  it("restores a value saved under the same history entry, and starts fresh in another", () => {
    window.history.replaceState({ key: "entry-a" }, "");
    const first = renderHook(() => useBackState("list.status", ["all"]));
    act(() => first.result.current[1](["approved"]));
    first.unmount();
    expect(JSON.parse(sessionStorage.getItem(backStateKey("entry-a", "list.status"))!)).toEqual(["approved"]);
    // Back to the same entry: restored.
    expect(renderHook(() => useBackState("list.status", ["all"])).result.current[0]).toEqual(["approved"]);
    // A new visit (another entry): the initial value.
    window.history.replaceState({ key: "entry-b" }, "");
    expect(renderHook(() => useBackState("list.status", ["all"])).result.current[0]).toEqual(["all"]);
  });

  it("is plain state without a name", () => {
    window.history.replaceState({ key: "entry-c" }, "");
    const hook = renderHook(() => useBackState<string>(null, "x"));
    act(() => hook.result.current[1]("y"));
    expect(hook.result.current[0]).toBe("y");
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps nothing for an unkeyed entry, and keys the entry the app opens on", () => {
    window.history.replaceState(null, "");
    const hook = renderHook(() => useBackState("list.status", ["all"]));
    act(() => hook.result.current[1](["approved"]));
    hook.unmount();
    expect(sessionStorage.length).toBe(0);
    keyHistoryEntry();
    const { key, idx } = window.history.state as { key: string; idx: number };
    expect(key).toMatch(/^[a-z0-9]+$/);
    expect(idx).toBe(0);
    keyHistoryEntry();
    expect((window.history.state as { key: string }).key).toBe(key);
  });
});

// FLOW-852: a column with meta.grow takes the spare width, so the table fits
// its card (table-fit); without one the table is as before.
describe("DataTable with a growing column (FLOW-852)", () => {
  it("marks the table to fit and the column to grow", () => {
    const grown: ColumnDef<Row, unknown>[] = [{ accessorKey: "name", header: "Name", meta: { grow: true } }, { accessorKey: "size", header: "Size" }];
    const router = createMemoryRouter([{ path: "/", element: <TestAuth><DataTable data={rows} columns={grown} /></TestAuth> }]);
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("table")).toHaveClass("table-fit");
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute("data-grow", "true");
    expect(screen.getByRole("cell", { name: "Alpha" })).toHaveAttribute("data-grow", "true");
    expect(screen.getByRole("columnheader", { name: /Size/ })).not.toHaveAttribute("data-grow");
  });

  it("leaves a table with no growing column as it was", () => {
    const router = createMemoryRouter([{ path: "/", element: <TestAuth><DataTable data={rows} columns={columns} /></TestAuth> }]);
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("table")).not.toHaveClass("table-fit");
  });
});
