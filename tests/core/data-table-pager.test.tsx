import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, it } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { DataTable } from "../../src/components/shared";
import { TablePager } from "../../src/components/shared/table-pager";

// Rows per page on the shared DataTable, and paging past the rows an
// API-paged list has loaded without a Load more button.
type Row = { id: string; name: string };
const make = (from: number, count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({ id: `r${from + index}`, name: `Row ${from + index}` }));
const columns: ColumnDef<Row, unknown>[] = [{ accessorKey: "name", header: "Name" }];
const range = () => document.querySelector(".pagination")!.textContent ?? "";

beforeEach(() => localStorage.clear());

it("shows 25 rows by default and the range of the whole list", () => {
  render(<TestAuth><DataTable data={make(1, 30)} columns={columns} copyKey="test.table" /></TestAuth>);
  expect(screen.getAllByRole("row")).toHaveLength(26);
  expect(range()).toContain("1–25 of 30");
});

// An API-paged list: 100 rows per API page, 130 rows in all.
function Paged() {
  const [rows, setRows] = useState(make(1, 100));
  const [loadingMore, setLoadingMore] = useState(false);
  const hasMore = rows.length < 130;
  const loadMore = () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setTimeout(() => {
      setRows((list) => [...list, ...make(list.length + 1, 30)]);
      setLoadingMore(false);
    }, 0);
  };
  return (
    <TestAuth>
      <DataTable data={rows} columns={columns} copyKey="test.paged" paging={{ hasMore, loadingMore, loadMore }} />
    </TestAuth>
  );
}

it("fetches the next API page when Next needs its rows, and says when more exist", async () => {
  localStorage.setItem("flowbase.page-size.38000000-0000-4000-8000-000000000001.test.paged", "50");
  render(<Paged />);
  expect(range()).toContain("1–50 of 100+");
  await userEvent.click(screen.getByRole("button", { name: "Next Page" }));
  expect(range()).toContain("51–100 of 100+");
  await userEvent.click(screen.getByRole("button", { name: "Next Page" }));
  await waitFor(() => expect(range()).toContain("101–130 of 130"));
  expect(screen.getByText("Row 130")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next Page" })).toHaveProperty("disabled", true);
  await userEvent.click(screen.getByRole("button", { name: "Previous Page" }));
  expect(range()).toContain("51–100 of 130");
});

// A record page's own table shows every row, with no pager.
it("shows every row and no pager on a record page's table", () => {
  render(<TestAuth><DataTable data={make(1, 40)} columns={columns} copyKey="test.record" allRows /></TestAuth>);
  expect(screen.getAllByRole("row")).toHaveLength(41);
  expect(document.querySelector(".pagination")).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Rows Per Page" })).toBeNull();
});

it("shares the same range and icon navigation with lead tables", async () => {
  const click = { previous: 0, next: 0, size: 0 };
  render(<TestAuth><TablePager pageIndex={1} pageSize={25} total={40} label="items" labelOne="item"
    onPageSize={(size) => { click.size = size; }}
    onPrevious={() => { click.previous += 1; }} onNext={() => { click.next += 1; }} /></TestAuth>);
  expect(range()).toContain("26–40 of 40 items");
  expect(range()).toContain("Page 2 of 2");
  expect(screen.queryByRole("button", { name: "1" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Previous Page" }));
  expect(click.previous).toBe(1);
  expect(screen.getByRole("button", { name: "Next Page" })).toHaveProperty("disabled", true);
  await userEvent.click(screen.getByRole("combobox", { name: "Rows Per Page" }));
  await userEvent.click(screen.getByRole("option", { name: "50" }));
  expect(click.size).toBe(50);
});

it("names the rows by how many there are", () => {
  const pager = (total: number) => <TestAuth><TablePager pageIndex={0} pageSize={25} total={total} label="leads" labelOne="lead"
    onPageSize={() => {}} onPrevious={() => {}} onNext={() => {}} /></TestAuth>;
  const { rerender } = render(pager(1));
  expect(range()).toMatch(/1–1 of 1 lead(?!s)/);
  rerender(pager(0));
  expect(range()).toContain("0–0 of 0 leads");
  rerender(pager(2));
  expect(range()).toContain("1–2 of 2 leads");
});
