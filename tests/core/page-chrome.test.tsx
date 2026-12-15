import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "@tanstack/react-table";
import { TestAuth } from "../auth-provider";
import { DataTable, EditableCell, FilterBar } from "../../src/components/shared";
import { repeatsTitle } from "../../src/app/live-edit/page-title";
import { formatStoredValue } from "../../shared/time";

// Page chrome: table names that repeat
// the page title, table empty states and the info tip,
// dates and times in table cells.

beforeEach(() => localStorage.clear());

describe("a table name that repeats the page title", () => {
  it("repeats when the title says the same words in a row, case aside", () => {
    expect(repeatsTitle("Invoices", "Invoices")).toBe(true);
    expect(repeatsTitle("Inventory", "Master inventory")).toBe(true);
    expect(repeatsTitle("past events", "Past Events")).toBe(true);
    expect(repeatsTitle("Ingredients", "Master inventory")).toBe(false);
    expect(repeatsTitle("Master inventory list", "Master inventory")).toBe(false);
    expect(repeatsTitle("", "Invoices")).toBe(false);
  });
});

describe("dates and times in tables", () => {
  it("formats stored dates, instants and 24-hour times, and leaves other text alone", () => {
    expect(formatStoredValue("2026-12-11")).toBe("Dec 11, 2026");
    expect(formatStoredValue("2026-12-12T00:00:00Z")).toBe("Dec 11, 2026, 7:00 PM");
    expect(formatStoredValue("14:30")).toBe("2:30 PM");
    expect(formatStoredValue("14:30:00")).toBe("2:30 PM");
    expect(formatStoredValue("Room 14:30B")).toBe("Room 14:30B");
    expect(formatStoredValue("Fall gala")).toBe("Fall gala");
  });

  it("no table cell shows YYYY-MM-DD or a 24-hour time", () => {
    type Row = { id: string; name: string; day: string; start: string; sent: string };
    const columns: ColumnDef<Row, unknown>[] = [
      { accessorKey: "name", header: "Name" },
      { accessorKey: "day", header: "Day" },
      { accessorKey: "start", header: "Start" },
      { accessorKey: "sent", header: "Sent" },
    ];
    render(<TestAuth><DataTable data={[{ id: "1", name: "Fall gala", day: "2026-12-11", start: "18:45", sent: "2026-12-12T00:00:00Z" }]} columns={columns} copyKey="test.chrome-dates" /></TestAuth>);
    const cells = Array.from(document.querySelectorAll("tbody td")).map((cell) => cell.textContent ?? "");
    expect(cells).toEqual(expect.arrayContaining(["Dec 11, 2026", "6:45 PM", "Dec 11, 2026, 7:00 PM"]));
    for (const text of cells) {
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(text).not.toMatch(/\b([01]\d|2[0-3]):[0-5]\d\b(?!\s?[AP]M)/);
    }
  });

  it("an editable select with no value shows a dash, and a date cell the business date", () => {
    const save = vi.fn(async () => {});
    render(<>
      <EditableCell value={null} row={{}} edit="select" options={[{ value: "a", label: "Apple" }]} save={save} label="Fruit" />
      <EditableCell value="2026-12-11" row={{}} edit="date" save={save} label="Day" />
    </>);
    expect(screen.getByText("—")).toBeVisible();
    expect(screen.getByText("Dec 11, 2026")).toBeVisible();
  });
});

describe("empty tables", () => {
  type Row = { id: string; name: string };
  const columns: ColumnDef<Row, unknown>[] = [{ accessorKey: "name", header: "Name" }];

  it("says what belongs in the table while nothing is filtered", () => {
    render(<TestAuth><DataTable data={[]} columns={columns} copyKey="test.chrome-empty"
      empty={{ title: "No bar items yet", description: "Add the first with New bar item." }} /></TestAuth>);
    expect(screen.getByRole("heading", { name: "No bar items yet" })).toBeVisible();
    expect(screen.getByText("Add the first with New bar item.")).toBeVisible();
    expect(screen.queryByText("No records found")).toBeNull();
  });

  it("a table with no message of its own says Nothing here yet, not No records found", () => {
    render(<TestAuth><DataTable data={[]} columns={columns} copyKey="test.chrome-default" /></TestAuth>);
    expect(screen.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
    expect(screen.queryByText("Try adjusting your search or filters.")).toBeNull();
  });

  it("says No records found once its filter row has a filter set", () => {
    const state = { value: { status: "sent" }, empty: { status: "" }, apply: vi.fn() };
    render(<TestAuth>
      <FilterBar actionsOf="test.chrome-filtered" state={state} views={false}><span>Status</span></FilterBar>
      <DataTable data={[]} columns={columns} copyKey="test.chrome-filtered" empty={{ title: "No invoices yet" }} />
    </TestAuth>);
    expect(screen.getByRole("heading", { name: "No records found" })).toBeVisible();
    expect(screen.queryByText("No invoices yet")).toBeNull();
  });

  it("the table's tip sits behind one info button in its header bar", () => {
    render(<TestAuth><DataTable data={[{ id: "1", name: "Gala" }]} columns={columns} copyKey="test.chrome-tip" tip="Click a row to open it." /></TestAuth>);
    const button = screen.getByRole("button", { name: "About this table" });
    expect(screen.getByRole("tooltip", { hidden: true })).toHaveTextContent("Click a row to open it.");
    expect(button).toHaveAttribute("aria-describedby", screen.getByRole("tooltip", { hidden: true }).id);
    fireEvent.focus(button);
  });
});
