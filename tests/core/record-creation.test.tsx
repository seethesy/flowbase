import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADDED_CHECK_MS,
  CREATED_GLOW_MS,
  DataTable,
  FormDrawer,
  TOAST_MS,
  ToastHost,
  created,
  dismissToast,
  markCreated,
  showToast,
} from "../../src/components/shared";

// Creating a record: the add form's button turns into a check with "Added",
// the form closes, the new row glows in its list, and one shared toast names
// the record with Open.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => dismissToast());
  vi.useRealTimers();
});

const host = (path = "/") => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/" element={<ToastHost />} />
      <Route path="/tasks/:id" element={<p>Task page</p>} />
    </Routes>
  </MemoryRouter>,
);

describe("the shared toast", () => {
  it("reads the lead, the name and Open, is a status line, and Open goes to the record", () => {
    host();
    act(() => showToast({ lead: "Task added", text: "Call venue about load-in", href: "/tasks/1", check: true }));
    const toast = screen.getByRole("status");
    expect(toast.textContent).toBe("Task added · Call venue about load-in" + "Open");
    fireEvent.click(screen.getByRole("link", { name: "Open" }));
    expect(screen.getByText("Task page")).toBeTruthy();
  });

  it("closes on × and after 4 seconds", () => {
    host();
    act(() => showToast({ lead: "Task added", text: "One" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => showToast({ lead: "Task added", text: "Two" }));
    act(() => { vi.advanceTimersByTime(TOAST_MS - 10); });
    expect(screen.getByRole("status")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(20); });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows one toast at a time: a newer one replaces it and has no Open without a page", () => {
    host();
    act(() => showToast({ lead: "Task added", text: "First", href: "/tasks/1" }));
    act(() => showToast({ lead: "Payment recorded", text: "$250.00" }));
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Payment recorded · $250.00");
    expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
    // The newer toast gets its own 4 seconds.
    act(() => { vi.advanceTimersByTime(TOAST_MS - 10); });
    expect(screen.getByRole("status")).toBeTruthy();
  });
});

describe("an add form's Create", () => {
  it("shows the check with Added, then closes, then announces the record", async () => {
    const order: string[] = [];
    const onClose = vi.fn(() => order.push("closed"));
    host();
    render(
      <FormDrawer add onClose={onClose} title="New task" saveLabel="Create task" cancelLabel="Cancel"
        onSubmit={async () => created({ lead: "Task added", name: "Call venue", href: "/tasks/9", id: "9", done: onClose })}>
        <input aria-label="Title" />
      </FormDrawer>,
    );
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create task" })); });
    const button = screen.getByRole("button", { name: "Added" });
    expect(button.className).toContain("btn-added");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
    act(() => { vi.advanceTimersByTime(ADDED_CHECK_MS); });
    expect(onClose).toHaveBeenCalledTimes(1);
    // The test leaves the card mounted (Radix hides the rest of the page from it).
    expect(screen.getByRole("status", { hidden: true }).textContent).toContain("Task added · Call venue");
  });

  it("keeps the form open and plays nothing when Create fails", async () => {
    const onClose = vi.fn();
    render(
      <FormDrawer add onClose={onClose} title="New task" saveLabel="Create task" cancelLabel="Cancel" onSubmit={async () => undefined}>
        <input aria-label="Title" />
      </FormDrawer>,
    );
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create task" })); });
    act(() => { vi.advanceTimersByTime(ADDED_CHECK_MS * 2); });
    expect(screen.getByRole("button", { name: "Create task" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("the new row", () => {
  type Row = { id: string; name: string };
  const rows: Row[] = [{ id: "a", name: "Old" }, { id: "b", name: "New" }];
  const table = () => render(<MemoryRouter><DataTable<Row> data={rows} columns={[{ accessorKey: "name", header: "Name" }]} /></MemoryRouter>);

  it("glows for a few seconds when it was just created here, and only that row", () => {
    table();
    act(() => markCreated("b"));
    const row = (name: string) => screen.getByText(name).closest("tr")!;
    expect(row("New").className).toContain("table-row--created");
    expect(row("Old").className).not.toContain("table-row--created");
    act(() => { vi.advanceTimersByTime(CREATED_GLOW_MS); });
    expect(row("New").className).not.toContain("table-row--created");
  });

  it("drops in and glows by CSS that reduce motion stops", () => {
    const css = readFileSync("src/components/shared/created.css", "utf8");
    expect(css).toMatch(/\.table-row--created[^{]*\{[^}]*animation: created-drop[^}]*created-glow 2000ms/);
    const globals = readFileSync("src/styles/globals.css", "utf8");
    expect(globals).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*,[^}]*animation: none !important;/);
  });
});
