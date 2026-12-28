import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { DataTable } from "../../src/components/shared";

// Sorting by a column that names no sort of its own: the table picks one from
// the column's values, however few rows it has.
type Row = { id: string; name: string | null; count: number | null };
const columns: ColumnDef<Row>[] = [{ accessorKey: "name", header: "Name" }, { accessorKey: "count", header: "Count" }];
const show = (rows: Omit<Row, "id">[]) =>
  render(<TestAuth><DataTable data={rows.map((row, index) => ({ ...row, id: `r${index}` }))} columns={columns} copyKey="test.table" /></TestAuth>);
const column = (index: number) => [...document.querySelectorAll("tbody tr")].map((row) => row.children[index].textContent);
const header = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

beforeEach(() => localStorage.clear());

it("sorts a short list's names ignoring case, with the numbers in them in order", async () => {
  show([{ name: "Table 10", count: 1 }, { name: "apron", count: 2 }, { name: "Table 2", count: 3 }, { name: "Bowl", count: 4 }]);
  await userEvent.click(header("Name"));
  expect(column(0)).toEqual(["apron", "Bowl", "Table 2", "Table 10"]);
  await userEvent.click(header("Name"));
  expect(column(0)).toEqual(["Table 10", "Table 2", "Bowl", "apron"]);
  await userEvent.click(header("Name"));
  expect(column(0)).toEqual(["Table 10", "apron", "Table 2", "Bowl"]);
});

it("starts names from A and numbers from the largest, also when the first row is empty", async () => {
  show([{ name: null, count: null }, { name: "Bowl", count: 9 }, { name: "Apron", count: 10 }]);
  await userEvent.click(header("Name"));
  expect(column(0).filter(Boolean)).toEqual(["Apron", "Bowl"]);
  await userEvent.click(header("Count"));
  expect(column(1).filter(Boolean)).toEqual(["10", "9"]);
});
