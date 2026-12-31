import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyLayout, type LayoutDoc } from "../../shared/layout";
import { T } from "../../src/app/copy";
import { EditorProvider, useEditor } from "../../src/app/live-edit/editor-context";
import { LayoutBlockContext } from "../../src/app/live-edit/layout-deletion";
import { PageLayoutProvider } from "../../src/app/live-edit/layout-context";
import { FilterItem, LayoutItem } from "../../src/app/live-edit/layout-row";
import { useFilterSet } from "../../src/components/filter-row";
import { FilterBar } from "../../src/components/shared";
import { TestAuth } from "../auth-provider";
import { onAPhone } from "../phone";

// A filter bar in live edit lists every filter it shows; one the Admin hides or
// deletes leaves the bar and stops filtering, and a deleted one can be put back.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const deleted = { at: "2026-12-02T15:00:00.000Z", by: "Admin", name: "Owner" };
const TABLE = "staff.staff-directory";
const ROW = "list.filters";

// A page with a bar of its own table's filters, or a bar of row items, each
// filter set to something, and what the page then filters by.
function Page({ table, doc: saved = emptyLayout(), editing = false, ownerName = "Owner" }: { table?: string; doc?: LayoutDoc; editing?: boolean; ownerName?: string }) {
  const [doc, setDoc] = useState<LayoutDoc>(saved);
  const [search, setSearch] = useState("gala");
  const [owner, setOwner] = useState("Ana");
  const [layers, setLayers] = useState("kitchen");
  const layersState = useFilterSet({ layers: [layers, setLayers, "tasks"] });
  const filters = { ...useFilterSet({ search: [search, setSearch, ""], owner: [owner, setOwner, ""] }), also: layersState };
  return (
    <PageLayoutProvider value={{ pageKey: "staff.list", record: null, saved: doc, doc, editing, update: (change) => setDoc((now) => change(now)), reset: () => {}, dirty: false }}>
      <LayoutBlockContext.Provider value="list">
        <FilterBar table={table} state={filters} views={false}>
          <FilterItem id="find" name="Search" keys={["search"]}><input aria-label="Search" value={search} onChange={(event) => setSearch(event.target.value)} /></FilterItem>
          <FilterItem id="owner" name={ownerName}><input aria-label="Owner" value={owner} onChange={(event) => setOwner(event.target.value)} /></FilterItem>
          <FilterItem id="layers" name="Layers"><input aria-label="Layers" value={layers} onChange={(event) => setLayers(event.target.value)} /></FilterItem>
          {!table && <LayoutItem id="view" name="View"><button type="button">Table</button></LayoutItem>}
          <span className="result-count"><T id="test.filters.count">3 staff</T></span>
        </FilterBar>
      </LayoutBlockContext.Provider>
      <output aria-label="Filtering by">{[search, owner, layers].join("|")}</output>
    </PageLayoutProvider>
  );
}
function Inspector() {
  const editor = useEditor();
  return <div ref={editor?.setInspectorHost} />;
}
const mount = (props: Parameters<typeof Page>[0]) =>
  render(<TestAuth><EditorProvider><Page {...props} /><Inspector /></EditorProvider></TestAuth>);
const bar = () => document.querySelector<HTMLElement>(".filter-bar")!;
const shown = () => within(bar()).getAllByRole("textbox").map((input) => input.getAttribute("aria-label"));
const filteringBy = () => screen.getByRole("status", { name: "Filtering by" }).textContent;

describe("a filter off its bar", () => {
  it.each([
    ["a table's bar", { table: TABLE, doc: { ...emptyLayout(), tableFilters: { [TABLE]: [{ id: "find", hidden: true as const }, { id: "owner", deleted }] } } }],
    ["a bar of row items", { doc: { ...emptyLayout(), rows: { [ROW]: { items: { find: { hidden: true as const }, owner: { deleted } } } } } }],
  ])("stops filtering on %s, and the others keep theirs", async (_, props) => {
    mount(props);
    expect(shown()).toEqual(["Layers"]);
    await waitFor(() => expect(filteringBy()).toBe("||kitchen"));
  });

  it("goes back to its default when Clear leaves it alone, and Clear still does", async () => {
    mount({ doc: { ...emptyLayout(), rows: { [ROW]: { items: { layers: { hidden: true } } } } } });
    await waitFor(() => expect(filteringBy()).toBe("gala|Ana|tasks"));
    cleanup();
    mount({});
    fireEvent.click(screen.getByRole("button", { name: "Clear All Filters" }));
    expect(filteringBy()).toBe("||kitchen");
  });

  it("a layout saved before shows the same filters, set as they were", () => {
    mount({ table: TABLE, doc: { ...emptyLayout(), tableFilters: { [TABLE]: [{ id: "owner" }] } } });
    expect(shown()).toEqual(["Search", "Owner", "Layers"]);
    expect(bar().textContent).toContain("3 staff");
    expect(filteringBy()).toBe("gala|Ana|kitchen");
  });
});

describe("the bar's inspector", () => {
  it.each([["a table's bar", TABLE, " Filter"], ["a bar of row items", undefined, ""], ["a table with no fields of its own", "marketing.orders-table", " Filter"]])(
    "lists, hides, deletes and puts back every filter of %s", async (_, table, suffix) => {
      mount({ table, editing: true });
      fireEvent.pointerDown(await screen.findByRole("group", { name: "Filter Bar" }));
      const list = await screen.findByRole("group", { name: "Filters" });
      for (const name of ["Search", "Owner", "Layers"]) expect(within(list).getByRole("button", { name: `Hide ${name}${suffix}` })).toBeTruthy();
      fireEvent.click(within(list).getByRole("button", { name: `Hide Search${suffix}` }));
      await waitFor(() => expect(filteringBy()).toBe("|Ana|kitchen"));
      expect(shown()).toEqual(["Owner", "Layers"]);
      fireEvent.click(within(list).getByRole("button", { name: `Show Search${suffix}` }));
      expect(shown()).toEqual(["Search", "Owner", "Layers"]);

      fireEvent.click(within(list).getByRole("button", { name: `Delete Owner${suffix}` }));
      fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
      await waitFor(() => expect(shown()).toEqual(["Search", "Layers"]));
      expect(filteringBy()).toBe("||kitchen");
      expect(within(list).queryByRole("button", { name: `Hide Owner${suffix}` })).toBeNull();
      // Put back where it was, working as before.
      fireEvent.click(within(list).getByRole("combobox", { name: "Add Filter" }));
      fireEvent.click(await screen.findByRole("option", { name: "Owner" }));
      await waitFor(() => expect(shown()).toEqual(["Search", "Owner", "Layers"]));
      fireEvent.change(within(bar()).getByRole("textbox", { name: "Owner" }), { target: { value: "Ben" } });
      expect(filteringBy()).toBe("|Ben|kitchen");
    });

  it("offers a deleted filter once when the table also has a field of that name", async () => {
    mount({ table: TABLE, editing: true, ownerName: "Email", doc: { ...emptyLayout(), tableFilters: { [TABLE]: [{ id: "owner", deleted }] } } });
    fireEvent.pointerDown(await screen.findByRole("group", { name: "Filter Bar" }));
    const list = await screen.findByRole("group", { name: "Filters" });
    fireEvent.click(within(list).getByRole("combobox", { name: "Add Filter" }));
    fireEvent.click(await screen.findByRole("option", { name: "Email" }));
    await waitFor(() => expect(shown()).toEqual(["Search", "Owner", "Layers"]));
  });
});

describe("on a phone", () => {
  it("the Filters sheet holds the filters the Admin added, in the saved order, without the hidden ones, and counts them", async () => {
    onAPhone();
    mount({ table: TABLE, doc: { ...emptyLayout(), tableFilters: { [TABLE]: [
      { id: "added-status", field: "status" }, { id: "layers" }, { id: "added-email", field: "email", label: "Work Email" }, { id: "owner", hidden: true }, { id: "find" },
    ] } } });
    await waitFor(() => expect(filteringBy()).toBe("gala||kitchen"));
    // Search stays on the page.
    expect(screen.getByRole("textbox", { name: "Search" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const sheet = screen.getByRole("dialog", { name: "Filters" });
    expect([...sheet.querySelectorAll("[data-filter-id]")].map((filter) => filter.getAttribute("data-filter-id"))).toEqual(["added-status", "layers", "added-email"]);
    fireEvent.change(within(sheet).getByRole("searchbox", { name: "Work Email" }), { target: { value: "example" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Show Results" }));
    expect(screen.getByRole("button", { name: "Filters 1" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Filters in Use" }).textContent).toBe("Work Email: example");
    fireEvent.click(screen.getByRole("button", { name: "Remove Work Email Filter" }));
    expect(screen.queryByRole("list", { name: "Filters in Use" })).toBeNull();
  });

  it("the sheet follows the saved order of a bar of row items, and what isn't a filter stays on the page", () => {
    onAPhone();
    mount({ doc: { ...emptyLayout(), rows: { [ROW]: { order: ["layers", "owner"], items: { find: { hidden: true } } } } } });
    expect(screen.getByRole("button", { name: "Table" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filters 1" }));
    expect(within(screen.getByRole("dialog")).getAllByRole("textbox").map((input) => input.getAttribute("aria-label"))).toEqual(["Layers", "Owner"]);
  });
});
