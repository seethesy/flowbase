import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { Users } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { DataTable, EmptyState, FilterBar } from "../../src/components/shared";
import { useFilterSet } from "../../src/components/filter-row";

// The one empty look: an icon in a soft green circle, one line, the main
// action as an outline button; a filtered table says no rows match and
// offers Clear filters.

beforeEach(() => localStorage.clear());

describe("EmptyState", () => {
  it("shows its icon in a circle, one line and the main action as an outline button", () => {
    const add = vi.fn();
    const { container } = render(<TestAuth>
      <EmptyState icon={Users} title="No clients yet." action={{ label: "New Client", onClick: add }} />
    </TestAuth>);
    const empty = container.querySelector(".empty-state")!;
    expect(empty.querySelector(".empty-state__icon svg")).not.toBeNull();
    expect(empty.querySelectorAll("p")).toHaveLength(1);
    expect(screen.getByText("No clients yet.")).toBeVisible();
    const button = screen.getByRole("button", { name: "New Client" });
    expect(button).toHaveClass("btn-outline");
    fireEvent.click(button);
    expect(add).toHaveBeenCalledOnce();
  });

  it("hides the action from someone without the permission", () => {
    const action = { label: "New Client", onClick: () => {}, allowed: "clients.write" as const };
    const { unmount } = render(<TestAuth role="kitchen_staff"><EmptyState title="No clients yet." action={action} /></TestAuth>);
    expect(screen.getByText("No clients yet.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "New Client" })).toBeNull();
    unmount();
    render(<TestAuth role="salesperson"><EmptyState title="No clients yet." action={action} /></TestAuth>);
    expect(screen.getByRole("button", { name: "New Client" })).toBeVisible();
  });

  it("an action to another page is an outline link", () => {
    render(<MemoryRouter><TestAuth><EmptyState title="Signed proposals appear here" action={{ label: "Go to Proposals", to: "/proposals" }} /></TestAuth></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Go to Proposals" })).toHaveClass("btn", "btn-outline");
  });

  it("with no action has no button", () => {
    render(<TestAuth><EmptyState title="Nothing is waiting for your approval." /></TestAuth>);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("a filtered empty table", () => {
  type Row = { id: string; name: string };
  const columns: ColumnDef<Row, unknown>[] = [{ accessorKey: "name", header: "Name" }];

  function Clients() {
    const [archived, setArchived] = useState(true);
    const [search, setSearch] = useState("zzz");
    const filters = useFilterSet({ archived: [archived, setArchived, false] });
    const rows = archived || search ? [] : [{ id: "1", name: "Orchard Events" }];
    return <>
      <FilterBar actionsOf="test.empty-filtered" state={filters} views={false}><span>Archived</span></FilterBar>
      <DataTable data={rows} columns={columns} copyKey="test.empty-filtered" label="clients"
        search={{ value: search, onChange: setSearch }} empty={{ title: "No clients yet." }} />
    </>;
  }

  it("says no rows match these filters, with Clear filters that clears the filters and the search", () => {
    const { container } = render(<TestAuth><Clients /></TestAuth>);
    expect(screen.getByText("No clients match these filters.")).toBeVisible();
    expect(container.querySelector(".empty-state__icon svg")).not.toBeNull();
    expect(screen.queryByText("No clients yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(screen.getByText("Orchard Events")).toBeVisible();
    expect(screen.queryByText("No clients match these filters.")).toBeNull();
  });

  it("a search alone also says no rows match, and Clear filters empties the box", () => {
    function Searched() {
      const [search, setSearch] = useState("zzz");
      const rows = search ? [] : [{ id: "1", name: "Gala" }];
      return <DataTable data={rows} columns={columns} copyKey="test.empty-searched" label="events" search={{ value: search, onChange: setSearch }} />;
    }
    render(<TestAuth><Searched /></TestAuth>);
    expect(screen.getByText("No events match these filters.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(screen.getByText("Gala")).toBeVisible();
  });
});

describe("the old empty looks are gone", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(tsx?|css)$/.test(name) ? [path] : [];
  });

  it("no source uses the old empty classes", () => {
    const old = /(["'\s.])(task-empty|settings-empty|empty-box|layout-card-empty|empty-action)\b|className="empty"|^\.empty\s*\{/m;
    const offenders = files("src").filter((path) => old.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the icon circle has its own light and dark colours", () => {
    const tokens = readFileSync("src/styles/tokens.css", "utf8");
    expect(tokens.match(/--empty-icon-bg:/g)).toHaveLength(2);
    expect(readFileSync("src/components/shared/empty-state.css", "utf8")).toContain("background: var(--empty-icon-bg)");
  });
});
