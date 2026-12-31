import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { emptyLayout, type LayoutDoc } from "../../shared/layout";
import { PageLayoutProvider } from "../../src/app/live-edit/layout-context";
import { DataTable, PhoneCard } from "../../src/components/shared";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { onAPhone } from "../phone";

// A table's rows as cards at a phone's width: the check on each card, the sort
// control above them, and the facts of hidden columns.
type Row = { id: string; name: string; email: string; hours: number; note: string };
const rows: Row[] = [
  { id: "r1", name: "Morgan Example", email: "morgan@example.com", hours: 12, note: "Night crew" },
  { id: "r2", name: "Avery Example", email: "avery@example.com", hours: 40, note: "" },
  { id: "r3", name: "Casey Example", email: "", hours: 8, note: "Day crew" },
];
const columns: ColumnDef<Row, unknown>[] = [
  { id: "done", header: "", enableSorting: false, cell: () => null },
  { accessorKey: "name", header: "Name" },
  { accessorKey: "email", header: "Email" },
  { accessorKey: "hours", header: "Hours", meta: { numeric: true } },
  { accessorKey: "note", header: "Note", enableSorting: false, meta: { defaultHidden: true } },
];
const TABLE = "staff.staff-directory";
const show = ({ doc, onRow = vi.fn(), selects = true, data = rows }: { doc?: LayoutDoc; onRow?: (row: Row) => void; selects?: boolean; data?: Row[] } = {}) => {
  const table = (
    <DataTable data={data} columns={columns} copyKey={TABLE} search={false} onRow={onRow} tip="Click a cell to edit it"
      selection={selects ? { rowId: (row) => row.id, onDelete: async (ids) => ({ deleted: ids, skipped: [] }) } : undefined}
      phoneCard={(row, shows) => (
        <PhoneCard title={row.name} href={`/staff/${row.id}`} facts={[shows("email") && row.email, shows("hours") && `${row.hours} hours`, shows("note") && row.note]} />
      )} />
  );
  render(
    <TestAuth><MemoryRouter>
      {doc ? <PageLayoutProvider value={{ pageKey: "staff.list", record: null, saved: doc, doc, editing: false, update: () => {}, reset: () => {}, dirty: false }}>{table}</PageLayoutProvider> : table}
    </MemoryRouter></TestAuth>,
  );
  return { user: userEvent.setup(), onRow };
};
const cards = () => screen.getAllByRole("listitem");
const names = () => cards().map((card) => within(card).getByRole("link").textContent);
const facts = (card: HTMLElement) => [...card.querySelectorAll(".phone-card-meta .facts-text")].map((fact) => fact.textContent);

beforeEach(() => {
  localStorage.clear();
  onAPhone();
});

it("selects cards by their check, with the table's selection bar, and opens a card pressed anywhere else", async () => {
  const { user, onRow } = show();
  expect(screen.queryByRole("table")).toBeNull();
  for (const name of ["Morgan Example", "Avery Example", "Casey Example"]) await user.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
  const bar = screen.getByRole("toolbar", { name: "Selected Rows" });
  expect(bar).toHaveTextContent("3 Selected");
  expect(onRow).not.toHaveBeenCalled();
  await user.click(screen.getByRole("checkbox", { name: "Select Avery Example" }));
  expect(bar).toHaveTextContent("2 Selected");
  expect(cards().map((card) => card.classList.contains("is-selected"))).toEqual([true, false, true]);
  await user.click(within(bar).getByRole("button", { name: "Clear Selection" }));
  expect(screen.getByRole("checkbox", { name: "Select Morgan Example" })).not.toBeChecked();
  await user.click(screen.getByText("12 hours"));
  expect(onRow).toHaveBeenCalledExactlyOnceWith(rows[0]);
});

it("deletes the selected cards", async () => {
  const { user } = show();
  await user.click(screen.getByRole("checkbox", { name: "Select Casey Example" }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByText(/^1 deleted\./)).toBeVisible();
});

it("has no checks on a table that selects no rows", () => {
  show({ selects: false });
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(names()).toHaveLength(3);
});

it("sorts the cards as the table's headers do", async () => {
  const { user } = show();
  const choose = async (name: string) => {
    await user.click(screen.getByRole("combobox", { name: "Sort By" }));
    await user.click(await screen.findByRole("option", { name }));
  };
  expect(names()).toEqual(["Morgan Example", "Avery Example", "Casey Example"]);
  expect(screen.queryByRole("button", { name: /^Sort / })).toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Sort By" }));
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Default Order", "Name", "Email", "Hours"]);
  await user.click(screen.getByRole("option", { name: "Name" }));
  expect(names()).toEqual(["Avery Example", "Casey Example", "Morgan Example"]);
  await user.click(screen.getByRole("button", { name: "Sort Descending" }));
  expect(names()).toEqual(["Morgan Example", "Casey Example", "Avery Example"]);
  // Numbers start from the largest.
  await choose("Hours");
  expect(names()).toEqual(["Avery Example", "Morgan Example", "Casey Example"]);
  await user.click(screen.getByRole("button", { name: "Sort Ascending" }));
  expect(names()).toEqual(["Casey Example", "Morgan Example", "Avery Example"]);
  await choose("Default Order");
  expect(names()).toEqual(["Morgan Example", "Avery Example", "Casey Example"]);
});

it("has nothing to sort with one card, and no tip about cells", () => {
  show({ data: rows.slice(0, 1) });
  expect(screen.queryByRole("combobox", { name: "Sort By" })).toBeNull();
  expect(screen.queryByText("Click a cell to edit it")).toBeNull();
});

it("shows every fact, also of a column that only starts hidden, until columns are saved", async () => {
  show();
  expect(facts(cards()[0])).toEqual(["morgan@example.com", "12 hours", "Night crew"]);
  // An empty fact takes no place in the line.
  expect(facts(cards()[1])).toEqual(["avery@example.com", "40 hours"]);
});

it("leaves a hidden column's fact off the cards and out of the sort", async () => {
  const { user } = show({ doc: { ...emptyLayout(), tables: { [TABLE]: { columns: [{ key: "name" }, { key: "email" }] } } } });
  await waitFor(() => expect(cards()).toHaveLength(3));
  expect(facts(cards()[0])).toEqual(["morgan@example.com"]);
  await user.click(screen.getByRole("combobox", { name: "Sort By" }));
  expect(screen.queryByRole("option", { name: "Hours" })).toBeNull();
});
