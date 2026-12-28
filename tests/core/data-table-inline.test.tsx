import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { DataTable, EditableCell } from "../../src/components/shared";

type Row = { id: string; name: string; stock: number };
const row: Row = { id: "one", name: "Old", stock: 7 };

it("edits a declared field, saves on Enter, cancels on Escape, and rolls back a failed save", async () => {
  const user = userEvent.setup();
  const save = vi.fn<(_row: Row, _value: string) => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Save refused"));
  const columns: ColumnDef<Row, unknown>[] = [
    { accessorKey: "name", header: "Name", meta: { edit: "text", onEdit: save } },
    { accessorKey: "stock", header: "On Hand", meta: { edit: "none" } },
  ];
  render(<TestAuth><DataTable data={[row]} columns={columns} /></TestAuth>);
  await user.click(screen.getByRole("button", { name: "Old" }));
  const input = screen.getByRole("textbox");
  await user.clear(input);
  await user.type(input, "New{Enter}");
  expect(save).toHaveBeenCalledWith(row, "New");
  await user.click(screen.getByRole("button", { name: "New" }));
  await user.type(screen.getByRole("textbox"), " ignored{Escape}");
  expect(save).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "New" }));
  await user.clear(screen.getByRole("textbox"));
  await user.type(screen.getByRole("textbox"), "Rejected{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent("Save refused");
  expect(screen.getByRole("button", { name: "Old" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "7" })).not.toBeInTheDocument();
});

// Outside a table (All tasks, the Proposals tracker) the field name is
// the button's title and the open editor's accessible name.
it("names a labelled inline field and saves it like a table cell", async () => {
  const user = userEvent.setup();
  const save = vi.fn<(_row: Row, _value: string) => Promise<void>>().mockResolvedValue(undefined);
  render(<TestAuth><EditableCell label="Position" row={row} edit="text" value="" save={save} /></TestAuth>);
  await user.click(screen.getByTitle("Position"));
  await user.type(screen.getByRole("textbox", { name: "Position" }), "Server{Enter}");
  expect(save).toHaveBeenCalledWith(row, "Server");
  expect(screen.getByTitle("Position")).toHaveTextContent("Server");
});

// No Open column. A first cell that isn't an inline editor opens the
// record, as does a click on a plain cell; editable cells keep their editors.
it("has no Open column; the first cell and plain cells open the row", async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  const save = vi.fn<(_row: Row, _value: string) => Promise<void>>().mockResolvedValue(undefined);
  const columns: ColumnDef<Row, unknown>[] = [
    { accessorKey: "name", header: "Name" },
    { accessorKey: "stock", header: "On Hand", meta: { edit: "text", onEdit: save } },
    { id: "note", header: "Note", cell: () => "Plain" },
  ];
  render(<TestAuth><DataTable data={[row]} columns={columns} onRow={open} /></TestAuth>);
  expect(screen.queryByRole("columnheader", { name: "Open" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Old" }));
  expect(open).toHaveBeenCalledTimes(1);
  await user.click(screen.getByText("Plain"));
  expect(open).toHaveBeenCalledTimes(2);
  // An editable cell edits instead of opening.
  await user.click(screen.getByRole("button", { name: "7" }));
  expect(screen.getByRole("textbox")).toBeInTheDocument();
  expect(open).toHaveBeenCalledTimes(2);
});
