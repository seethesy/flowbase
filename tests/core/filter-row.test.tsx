import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilterRowEnd, MultiFilter, filterStateSet, paramFilters, savedViewsKey, useFilterSet } from "../../src/components/filter-row";
import { TestAuth } from "../auth-provider";

// A table's filter row: multi-select filters that count their
// choices, Clear, and saved views kept per table.

const statuses = [
  { value: "pending", label: "Pending" },
  { value: "confirmed", label: "Confirmed" },
  { value: "lost", label: "Lost" },
];

// A table's filters: a search box and a Status filter, with its filter row end
// (on two rows, with the page's own button).
function Row({ table, twoRows = false }: { table: string; twoRows?: boolean }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string[]>([]);
  const filters = useFilterSet({ search: [search, setSearch, ""], status: [status, setStatus, []] });
  return (
    <div className="filter-row" data-testid={table}>
      <input aria-label={`Search ${table}`} value={search} onChange={(event) => setSearch(event.target.value)} />
      <MultiFilter label="Status" options={statuses} value={status} onChange={setStatus} />
      <FilterRowEnd table={table} state={filters} twoRows={twoRows} actions={twoRows ? <button type="button">New Event</button> : undefined} />
      <output aria-label={`Shown on ${table}`}>{status.join(",") || "all"}</output>
    </div>
  );
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("a multi-select filter", () => {
  it("reads Status · 2 with two statuses chosen", async () => {
    const user = userEvent.setup();
    render(<TestAuth><Row table="events.table" /></TestAuth>);
    const trigger = screen.getByRole("combobox", { name: "Status" });
    expect(trigger).toHaveTextContent(/^Status$/);
    await user.click(trigger);
    await user.click(screen.getByRole("option", { name: "Pending" }));
    await user.click(screen.getByRole("option", { name: "Lost" }));
    await user.keyboard("{Escape}");
    expect(trigger).toHaveTextContent("Status · 2");
    expect(screen.getByRole("status", { name: "Shown on events.table" })).toHaveTextContent("pending,lost");
  });
});

describe("a multi-select filter that asks the server", () => {
  it("lists what was found for the text typed, and counts and unticks a choice it doesn't show", async () => {
    const user = userEvent.setup();
    function Filter() {
      const [value, setValue] = useState(["old"]);
      const [text, setText] = useState("");
      const found = text === "cafe" ? { text, options: [{ value: "opening", label: "Café Opening" }] } : null;
      const held = value.includes("old") ? [{ value: "old", label: "Old dinner" }] : [];
      return <MultiFilter label="Event" value={value} onChange={setValue} options={[...held, { value: "next", label: "Next gala" }]} found={found} onQueryChange={setText} />;
    }
    render(<Filter />);
    const trigger = screen.getByRole("combobox", { name: "Event" });
    const shown = () => screen.queryAllByRole("option").map((option) => option.textContent);
    await user.click(trigger);
    expect(shown()).toEqual(["Old dinner", "Next gala"]);
    await user.type(screen.getByRole("searchbox"), "cafe");
    expect(shown()).toEqual(["Café Opening"]);
    await user.keyboard("{Enter}");
    expect(trigger).toHaveTextContent(/^Event.*2$/);
    await user.clear(screen.getByRole("searchbox"));
    await user.click(screen.getByRole("option", { name: "Old dinner" }));
    expect(trigger).toHaveAttribute("data-value", "opening");
  });
});

describe("Clear", () => {
  it("is greyed with nothing set, and resets search and every filter in one click", async () => {
    const user = userEvent.setup();
    render(<TestAuth><Row table="events.table" /></TestAuth>);
    const clear = screen.getByRole("button", { name: "Clear All Filters" });
    expect(clear).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Search events.table" }), "gala");
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "Confirmed" }));
    await user.keyboard("{Escape}");
    expect(clear).toBeEnabled();
    await user.click(clear);
    expect(screen.getByRole("textbox", { name: "Search events.table" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent(/^Status$/);
    expect(clear).toBeDisabled();
  });

  it("on a two-row bar shows only while a filter is set, and the page's button comes after Saved views", async () => {
    const user = userEvent.setup();
    render(<TestAuth><Row table="marketing.events-table" twoRows /></TestAuth>);
    expect(screen.queryByRole("button", { name: "Clear All Filters" })).toBeNull();
    const actions = screen.getByTestId("marketing.events-table").querySelector(".filter-row-actions")!;
    const order = [...actions.querySelectorAll("[aria-label='Saved Views'], button")].map((element) => element.getAttribute("aria-label") ?? element.textContent);
    expect(order.indexOf("Saved Views")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("New Event")).toBeGreaterThan(order.indexOf("Saved Views"));
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "Lost" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Clear All Filters" }));
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent(/^Status$/);
    expect(screen.queryByRole("button", { name: "Clear All Filters" })).toBeNull();
  });

  it("counts a filter as set only when it differs from its empty value", () => {
    const state = (value: Record<string, unknown>) => ({ value, empty: { search: "", status: [] }, apply: () => {} });
    expect(filterStateSet(state({ search: "", status: [] }))).toBe(false);
    expect(filterStateSet(state({ search: "", status: ["lost"] }))).toBe(true);
    expect(filterStateSet(undefined)).toBe(false);
  });

  it("clears filters kept in the address in one change", () => {
    let params = new URLSearchParams("status=pending,lost&search=gala&page=2");
    const filters = paramFilters(["search", "status"], params, (next) => { params = next(params); });
    expect(filters.value).toEqual({ search: "gala", status: "pending,lost" });
    filters.apply(filters.empty);
    expect(params.toString()).toBe("page=2");
  });
});

describe("saved views", () => {
  it("keeps a view on the table it was saved on, not on another table of the page", async () => {
    const user = userEvent.setup();
    render(<TestAuth><Row table="time-tracking.by-date" /><Row table="time-tracking.by-event" /></TestAuth>);
    const [first, second] = [screen.getByTestId("time-tracking.by-date"), screen.getByTestId("time-tracking.by-event")];
    await user.click(within(first).getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "Lost" }));
    await user.keyboard("{Escape}");
    await user.click(within(first).getByRole("combobox", { name: "Saved Views" }));
    await user.type(screen.getByRole("textbox", { name: "Name this view" }), "Lost only{Enter}");
    expect(within(first).getByRole("combobox", { name: "Saved Views" })).toHaveTextContent("Lost only");
    const user1 = "38000000-0000-4000-8000-000000000001";
    expect(JSON.parse(localStorage.getItem(savedViewsKey(user1, "time-tracking.by-date")) ?? "[]")).toMatchObject([{ name: "Lost only", value: { status: ["lost"] } }]);
    expect(localStorage.getItem(savedViewsKey(user1, "time-tracking.by-event"))).toBeNull();
    await user.click(within(second).getByRole("combobox", { name: "Saved Views" }));
    expect(screen.queryByRole("option", { name: "Lost only" })).toBeNull();
    await user.keyboard("{Escape}");

    // Picking the view again brings its filters back.
    await user.click(within(first).getByRole("button", { name: "Clear All Filters" }));
    await user.click(within(first).getByRole("combobox", { name: "Saved Views" }));
    await user.click(screen.getByRole("option", { name: "Lost only" }));
    expect(within(first).getByRole("status", { name: "Shown on time-tracking.by-date" })).toHaveTextContent("lost");
  });

  it("opens a view that names a filter the table no longer has, without that filter", async () => {
    const user = userEvent.setup();
    localStorage.setItem(savedViewsKey("38000000-0000-4000-8000-000000000001", "events.table"), JSON.stringify([
      { id: "view-1", name: "Lost by owner", value: { search: "", owner: ["someone"], status: ["lost"] }, picks: [] },
    ]));
    render(<TestAuth><Row table="events.table" /></TestAuth>);
    const views = screen.getByRole("combobox", { name: "Saved Views" });
    await user.click(views);
    await user.click(screen.getByRole("option", { name: "Lost by owner" }));
    expect(screen.getByRole("status", { name: "Shown on events.table" })).toHaveTextContent("lost");
    expect(views).toHaveTextContent("Lost by owner");
  });
});
