import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { DataTable, type DeleteResult } from "../../src/components/shared";
import { DataTableRowDelete } from "../../src/components/shared/row-delete";

// A row's trash button asks first, deletes through the table's own
// delete, and never opens the row.
type Row = { id: string; name: string };
const rows: Row[] = [{ id: "r1", name: "Flour" }, { id: "r2", name: "Sugar" }];
const columns: ColumnDef<Row, unknown>[] = [
  { accessorKey: "name", header: "Name" },
  { id: "delete", header: () => "Delete", cell: ({ row }) => <DataTableRowDelete row={row.original} name={row.original.name} />, meta: { opensRecord: true } },
];

function setup(onDelete?: (ids: string[]) => Promise<DeleteResult>) {
  const onRow = vi.fn();
  render(
    <TestAuth>
      <DataTable data={rows} columns={columns} onRow={onRow} selection={{ rowId: (row) => row.id, onDelete }} />
    </TestAuth>,
  );
  return onRow;
}

it("asks, then deletes only that row, without opening it", async () => {
  const onDelete = vi.fn(async (ids: string[]) => ({ deleted: ids, skipped: [] }));
  const onRow = setup(onDelete);
  await userEvent.click(screen.getByRole("button", { name: "Delete Flour" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete Flour?" });
  expect(dialog.textContent).toContain("You can restore it from Company Settings › History.");
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(onDelete).toHaveBeenCalledWith(["r1"]));
  expect(onRow).not.toHaveBeenCalled();
});

it("Cancel keeps the row", async () => {
  const onDelete = vi.fn(async (ids: string[]) => ({ deleted: ids, skipped: [] }));
  const onRow = setup(onDelete);
  await userEvent.click(screen.getByRole("button", { name: "Delete Sugar" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete Sugar?" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(onDelete).not.toHaveBeenCalled();
  expect(onRow).not.toHaveBeenCalled();
});

it("shows nothing when the viewer can't delete the table's rows", () => {
  setup(undefined);
  expect(screen.queryByRole("button", { name: /^Delete / })).toBeNull();
});

it("shows the server's reason for a row it refuses", async () => {
  setup(async () => ({ deleted: [], skipped: [{ id: "r1", name: "Flour", reason: "is reserved for events" }] }));
  await userEvent.click(screen.getByRole("button", { name: "Delete Flour" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "Delete Flour?" })).getByRole("button", { name: "Delete" }));
  expect((await screen.findByRole("status")).textContent).toContain("Flour is reserved for events");
});
