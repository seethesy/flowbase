import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { DataTable } from "../../src/components/shared";
import { textMatches, valueText } from "../../src/components/shared/table-search";
import { containsPattern, FOLD_FROM, FOLD_TO, foldText, labelMatches } from "../../shared/text-search";

// Tables with more than 8 rows get a Search box that filters their
// rows over the shown columns' text; a paged table's box is the
// page's, which sends the text to its list route instead.

type Row = { id: string; name: string; city: string; people: { id: string; name: string }[] };
const cities = ["Arlington", "Bethesda", "Café Town", "Dupont", "Eastport", "Falls Church", "Georgetown", "Herndon", "Ivy City", "Jessup"];
const make = (count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `r${index + 1}`,
    name: `Row ${index + 1}`,
    city: cities[index % cities.length],
    people: [{ id: `p${index}`, name: index === 2 ? "Zoë Park" : "Sam Lee" }],
  }));
const columns: ColumnDef<Row, unknown>[] = [
  { accessorKey: "name", header: "Name" },
  { accessorKey: "city", header: "City" },
  { accessorKey: "people", header: "People", cell: ({ row }) => row.original.people.map((person) => person.name).join(", ") },
];
const box = () => screen.queryByRole("textbox", { name: "Search" });
const bodyRows = () => screen.getAllByRole("row").length - 1;
const range = () => document.querySelector(".pagination")?.textContent ?? "";

beforeEach(() => localStorage.clear());

describe("folding and matching", () => {
  it("folds case and accents alike in the browser and for SQL's translate()", () => {
    expect(foldText("Crème BRÛLÉE")).toBe("creme brulee");
    expect(foldText("Zoë Øster Łódź")).toBe("zoe oster lodz");
    expect(FOLD_FROM).toHaveLength(FOLD_TO.length);
    expect(containsPattern(" 50%_off ")).toBe("%50\\%\\_off%");
    expect(labelMatches({ todo: "To Do", in_progress: "In Progress", done: "Done" }, "IN PROG")).toEqual(["in_progress"]);
  });

  it("reads a cell's text from strings, numbers, lists and named objects, never ids", () => {
    expect(valueText(["a", 2, null, { id: "x1", name: "Zoë", email: "z@example.com" }])).toBe("a 2 Zoë");
    expect(textMatches("Café Town", "cafe")).toBe(true);
    expect(textMatches("Café Town", "")).toBe(true);
    expect(textMatches("x1", "zoe")).toBe(false);
  });
});

describe("the table's Search box", () => {
  it("shows on a table with 9 rows, not on one with 8", () => {
    const { unmount } = render(<TestAuth><DataTable data={make(9)} columns={columns} copyKey="test.search" /></TestAuth>);
    expect(box()).not.toBeNull();
    unmount();
    render(<TestAuth><DataTable data={make(8)} columns={columns} copyKey="test.search" /></TestAuth>);
    expect(box()).toBeNull();
  });

  it("narrows to rows matching any shown column, case and accent insensitive; the pager follows; Esc restores", async () => {
    render(<TestAuth><DataTable data={make(30)} columns={columns} copyKey="test.search" /></TestAuth>);
    expect(range()).toContain("1–25 of 30");
    await userEvent.type(box()!, "CAFE");
    await waitFor(() => expect(bodyRows()).toBe(3));
    expect(range()).toContain("1–3 of 3");
    // A person's name inside a list column.
    await userEvent.clear(box()!);
    await userEvent.type(box()!, "zoe");
    await waitFor(() => expect(bodyRows()).toBe(1));
    expect(screen.getByText("Row 3")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(box()).toHaveProperty("value", "");
    await waitFor(() => expect(range()).toContain("1–25 of 30"));
  });

  it("says no records match these filters, and the × button clears the search", async () => {
    render(<TestAuth><DataTable data={make(12)} columns={columns} copyKey="test.search" /></TestAuth>);
    await userEvent.type(box()!, "nowhere at all");
    await waitFor(() => expect(screen.getByText("No records match these filters.")).toBeTruthy());
    // The box stays, so the search can be cleared.
    await userEvent.click(screen.getByRole("button", { name: "Clear Search" }));
    await waitFor(() => expect(bodyRows()).toBe(12));
    expect(screen.queryByText("No records match these filters.")).toBeNull();
  });

  it("starts the search again from page 1", async () => {
    render(<TestAuth><DataTable data={make(60)} columns={columns} copyKey="test.search" /></TestAuth>);
    await userEvent.click(screen.getByRole("button", { name: "Next Page" }));
    expect(range()).toContain("26–50 of 60");
    await userEvent.type(box()!, "row 5");
    await waitFor(() => expect(range()).toContain("1–11 of 11"));
  });

  it("shows no box where the page has its own search", () => {
    render(<TestAuth><DataTable data={make(20)} columns={columns} copyKey="test.search" search={false} /></TestAuth>);
    expect(box()).toBeNull();
  });
});

// A paged list holding its own search text: the table shows what
// the list route answered and filters nothing itself.
function Paged({ rows: all, hasMore, answer }: { rows: Row[]; hasMore: boolean; answer?: Row[] }) {
  const [value, setValue] = useState("");
  const rows = value && answer ? answer : all;
  return (
    <TestAuth>
      <p data-testid="sent">{value}</p>
      <DataTable data={rows} columns={columns} copyKey="test.paged-search" search={{ value, onChange: setValue }}
        paging={{ hasMore, loadingMore: false, loadMore: () => {} }} />
    </TestAuth>
  );
}

describe("a paged table's Search box", () => {
  it("shows when more pages exist, and leaves matching to the server", async () => {
    render(<Paged rows={make(5)} hasMore />);
    await userEvent.type(box()!, "zoe");
    expect(screen.getByTestId("sent").textContent).toBe("zoe");
    // Nothing is filtered in the browser: the list route answers the search.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(bodyRows()).toBe(5);
  });

  it("counts the whole list, and stays while a search answers fewer rows", async () => {
    const { unmount } = render(<Paged rows={make(3)} hasMore={false} />);
    expect(box()).toBeNull();
    unmount();
    render(<Paged rows={make(9)} hasMore={false} answer={make(1)} />);
    await userEvent.type(box()!, "row 1");
    expect(bodyRows()).toBe(1);
    expect(box()).not.toBeNull();
  });

  it("shows no box on a paged table that can't search its list", () => {
    render(<TestAuth><DataTable data={make(20)} columns={columns} copyKey="test.paged-none"
      paging={{ hasMore: true, loadingMore: false, loadMore: () => {} }} /></TestAuth>);
    expect(box()).toBeNull();
  });
});
