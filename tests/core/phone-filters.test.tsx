import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilterItem, LayoutItem } from "../../src/app/live-edit/layout-row";
import { DateFilter, MultiFilter, useFilterSet } from "../../src/components/filter-row";
import { DataTable, FilterBar, SearchInput } from "../../src/components/shared";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { Dropdown } from "../../src/components/ui/Dropdown";
import { RoundCheck } from "../../src/components/ui/round-check";
import { SegmentedControl } from "../../src/components/ui/segmented-control";
import { TestAuth } from "../auth-provider";
import { onAPhone } from "../phone";

// A list's filter row at a phone's width: the search box and one Filters button,
// a chip per filter in use, and the sheet that holds the filters.
type Row = { id: string; name: string; category: string };
const rows: Row[] = Array.from({ length: 12 }, (_, index) => ({ id: `r${index}`, name: `Synthetic item ${index}`, category: index % 2 ? "Produce" : "Dairy" }));
const columns: ColumnDef<Row, unknown>[] = [{ accessorKey: "name", header: "Name" }, { accessorKey: "category", header: "Category" }];
const TABLE = "test.phone-filters";
const options = (...values: string[]) => values.map((value) => ({ value, label: value }));

function List() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string[]>([]);
  const [when, setWhen] = useState("all");
  const [from, setFrom] = useState("");
  const [kind, setKind] = useState<"" | "bar">("");
  const [vendor, setVendor] = useState("");
  const [low, setLow] = useState(false);
  const [layer, setLayer] = useState("tasks");
  const also = useFilterSet({ layer: [layer, setLayer, "tasks"] });
  const state = {
    ...useFilterSet({
      search: [search, setSearch, ""], category: [category, setCategory, []], when: [when, setWhen, "all"], from: [from, setFrom, ""],
      kind: [kind, setKind, ""], vendor: [vendor, setVendor, ""], low: [low, setLow, false],
    }), also,
  };
  return (
    <>
      <FilterBar actionsOf={TABLE} state={state} actions={<button type="button">New Item</button>}>
        <FilterItem id="search" name="Search"><SearchInput value={search} onChange={setSearch} placeholder="Search items" /></FilterItem>
        <FilterItem id="category" name="Category"><MultiFilter label="Category" options={options("Produce", "Dairy", "Meat")} value={category} onChange={setCategory} /></FilterItem>
        <FilterItem id="when" name="When">
          <Dropdown variant="filter" aria-label="When" value={when} onValueChange={setWhen} options={[{ value: "all", label: "When: Any Time" }, { value: "week", label: "When: This Week" }]} />
        </FilterItem>
        <FilterItem id="from" name="From"><DateFilter label="From" value={from} onChange={(event) => setFrom(event.target.value)} /></FilterItem>
        <FilterItem id="kind" name="List"><SegmentedControl label="List" value={kind} onChange={setKind} options={[{ value: "", label: "All" }, { value: "bar", label: "Bar" }]} /></FilterItem>
        <FilterItem id="vendor" name="Vendor"><SearchInput value={vendor} onChange={setVendor} placeholder="Vendor" /></FilterItem>
        <FilterItem id="low" name="Below Par Only"><label><RoundCheck checked={low} onChange={(event) => setLow(event.target.checked)} />Below Par Only</label></FilterItem>
        <FilterItem id="layer" name="Layer"><Dropdown aria-label="Layer" value={layer} onValueChange={setLayer} options={options("tasks", "events")} /></FilterItem>
        <span className="result-count">12 items</span>
      </FilterBar>
      <DataTable data={rows.filter((row) => !category.length || category.includes(row.category))} columns={columns} copyKey={TABLE} search={false} exportName="items" label="items" />
      <output aria-label="Filtering by">{JSON.stringify(state.value)}</output>
    </>
  );
}
const show = (page: ReactNode) => {
  const router = createMemoryRouter([{ path: "/home", element: <p>Home page</p> }, { path: "/list", element: page }], { initialEntries: ["/home", "/list"], initialIndex: 1 });
  // As the app's router numbers the second page of a tab.
  window.history.replaceState({ idx: 1, key: "list" }, "");
  render(<TestAuth><RouterProvider router={router} /></TestAuth>);
  return { user: userEvent.setup(), router };
};
const filtersButton = () => screen.getByRole("button", { name: /^Filters/ });
const sheet = () => screen.getByRole("dialog", { name: "Filters" });
const chips = () => within(screen.getByRole("list", { name: "Filters in Use" })).getAllByRole("listitem").map((chip) => chip.textContent);
const choose = async (user: ReturnType<typeof userEvent.setup>, filter: string, ...names: string[]) => {
  await user.click(screen.getByRole("combobox", { name: filter }));
  for (const name of names) await user.click(screen.getByRole("option", { name }));
  if (screen.queryByRole("listbox")) await user.keyboard("{Escape}");
};

beforeEach(() => {
  localStorage.clear();
  onAPhone();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("shows the search box, the page's button and one Filters button; the sheet holds every filter and the table's actions", async () => {
  const { user } = show(<List />);
  expect(screen.getByRole("textbox", { name: "Search items" })).toBeVisible();
  expect(screen.getByRole("button", { name: "New Item" })).toBeVisible();
  expect(filtersButton()).toHaveTextContent(/^Filters$/);
  for (const name of ["Category", "Saved Views"]) expect(screen.queryByRole("combobox", { name })).toBeNull();
  expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
  expect(screen.queryByRole("list", { name: "Filters in Use" })).toBeNull();

  await user.click(filtersButton());
  expect(within(sheet()).getAllByRole("combobox").map((control) => control.getAttribute("aria-label"))).toEqual(["Category", "When", "Layer", "Saved Views"]);
  for (const role of ["textbox", "checkbox", "radiogroup"]) expect(within(sheet()).getAllByRole(role)).toHaveLength(1);
  expect(sheet()).toHaveAccessibleDescription("12 items");
  expect(within(sheet()).getByRole("button", { name: "Export CSV" })).toBeEnabled();
  expect(within(sheet()).getByRole("button", { name: "Clear All Filters" })).toBeDisabled();
});

it("counts the filters in use and shows each as a chip whose ✕ removes that one; Clear removes them all", async () => {
  const { user } = show(<List />);
  await user.click(filtersButton());
  await choose(user, "Category", "Produce", "Meat");
  await choose(user, "When", "When: This Week");
  // The list follows each change under the sheet; a filter that Clear leaves alone isn't counted.
  expect(document.querySelectorAll("tbody tr")).toHaveLength(6);
  await choose(user, "Layer", "events");
  await user.click(within(sheet()).getByRole("button", { name: "Show Results" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(filtersButton()).toHaveTextContent(/^Filters 2$/);
  expect(chips()).toEqual(["Category: Produce, Meat", "When: This Week"]);

  await user.click(screen.getByRole("button", { name: "Remove Category Filter" }));
  expect(chips()).toEqual(["When: This Week"]);
  expect(filtersButton()).toHaveTextContent(/^Filters 1$/);
  expect(filtersButton()).toHaveFocus();

  await user.click(filtersButton());
  await user.click(within(sheet()).getByRole("button", { name: "Clear All Filters" }));
  expect(screen.queryByRole("list", { name: "Filters in Use", hidden: true })).toBeNull();
  expect(within(sheet()).getByRole("combobox", { name: "Layer" })).toHaveTextContent("events");
  await user.keyboard("{Escape}");
  expect(filtersButton()).toHaveTextContent(/^Filters$/);
});

it("words a chip from the control its filter uses, and only names a checkbox", async () => {
  const { user } = show(<List />);
  await user.click(filtersButton());
  await user.type(within(sheet()).getByLabelText("From"), "2026-12-01");
  await user.click(within(sheet()).getByRole("radio", { name: "Bar" }));
  await user.type(within(sheet()).getByRole("textbox", { name: "Vendor" }), "Example Farms");
  await user.click(within(sheet()).getByRole("checkbox", { name: "Below Par Only" }));
  await user.click(within(sheet()).getByRole("button", { name: "Close Dialog" }));
  expect(chips()).toEqual(["From: Dec 1, 2026", "List: Bar", "Vendor: Example Farms", "Below Par Only"]);
  // The search is on the page, not one of the filters.
  await user.type(screen.getByRole("textbox", { name: "Search items" }), "oat");
  expect(filtersButton()).toHaveTextContent(/^Filters 4$/);
});

it("applies a saved view chosen in the sheet", async () => {
  const { user } = show(<List />);
  await user.click(filtersButton());
  await choose(user, "Category", "Dairy");
  await user.click(screen.getByRole("combobox", { name: "Saved Views" }));
  await user.type(screen.getByRole("textbox", { name: "Name this view" }), "Dairy only{Enter}");
  await user.click(within(sheet()).getByRole("button", { name: "Clear All Filters" }));
  await choose(user, "Saved Views", "Dairy only");
  await user.click(within(sheet()).getByRole("button", { name: "Show Results" }));
  expect(chips()).toEqual(["Category: Dairy"]);
});

describe("closing the sheet", () => {
  const closings: [string, (user: ReturnType<typeof userEvent.setup>, router: ReturnType<typeof show>["router"]) => Promise<unknown>][] = [
    ["✕", (user) => user.click(screen.getByRole("button", { name: "Close Dialog" }))],
    ["Escape", (user) => user.keyboard("{Escape}")],
    ["a press outside it", (user) => user.click(document.querySelector(".dialog-overlay")!)],
    ["Back", (_, router) => router.navigate(-1)],
  ];
  it.each(closings)("%s keeps the page and its filters", async (_, close) => {
    const { user, router } = show(<List />);
    await user.click(filtersButton());
    await choose(user, "Category", "Dairy");
    await close(user, router);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.state.location.pathname).toBe("/list");
    expect(chips()).toEqual(["Category: Dairy"]);
  });

  it("Back closes it too on a tab's first page, which has nothing of the app before it", async () => {
    const router = createMemoryRouter([{ path: "/list", element: <List /> }], { initialEntries: ["/list"] });
    window.history.replaceState(null, "");
    render(<TestAuth><RouterProvider router={router} /></TestAuth>);
    const user = userEvent.setup();
    await user.click(filtersButton());
    await choose(user, "Category", "Dairy");
    await router.navigate(-1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(chips()).toEqual(["Category: Dairy"]);
  });

  it("lets Back leave the page once it is closed", async () => {
    const { user, router } = show(<List />);
    await user.click(filtersButton());
    await user.keyboard("{Escape}");
    await router.navigate(-1);
    expect(await screen.findByText("Home page")).toBeVisible();
  });
});

describe("a bar without filters", () => {
  // A table with its own Search box, and a bar that holds what each test gives it.
  function Plain({ exportName, children }: { exportName?: string; children?: ReactNode }) {
    return (
      <>
        <FilterBar actionsOf={TABLE} views={false}>{children}</FilterBar>
        <DataTable data={rows} columns={columns} copyKey={TABLE} exportName={exportName} label="items" />
      </>
    );
  }
  it("shows the table's Search box and no button when there is nothing more", async () => {
    const { user } = show(<Plain><LayoutItem id="view" name="View"><button type="button">By Date</button></LayoutItem></Plain>);
    const row = document.querySelector<HTMLElement>(".filter-row")!;
    expect(within(row).getAllByRole("button").map((button) => button.textContent)).toEqual(["By Date"]);
    await user.type(within(row).getByRole("textbox", { name: "Search" }), "item 11");
    await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(1));
  });
  it("offers the table's actions behind ⋯", async () => {
    const { user } = show(<Plain exportName="items" />);
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More" }));
    const more = screen.getByRole("dialog", { name: "More" });
    expect(within(more).getByRole("button", { name: "Export CSV" })).toBeVisible();
    expect(within(more).queryByRole("button", { name: "Show Results" })).toBeNull();
  });
  it("keeps a switch of view on the page", async () => {
    show(<Plain exportName="items"><FilterItem id="show" name="Show" view><Dropdown aria-label="Show" value="past" options={options("past", "lost")} /></FilterItem></Plain>);
    expect(screen.getByRole("combobox", { name: "Show" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull();
  });
});
