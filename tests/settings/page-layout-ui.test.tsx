import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CopyProvider, T } from "../../src/app/copy";
import { EditorControls, inspectorTab, saveAndExit, selectElement } from "./editor-controls";
import { Block, PageGrid } from "../../src/app/live-edit/page-grid";
import { queryClient } from "../../src/app/queryClient";
import { DataTable } from "../../src/components/shared";
import { RecordPlaceholder } from "../../src/components/shared/record-placeholder";
import { layoutTables } from "../../shared/layout";
import type { Role } from "../../shared/access";
import { TestAuth } from "../auth-provider";

// Page layouts: pages render as before with nothing saved; a
// saved layout places, hides and colors blocks; the Columns editor saves a
// table's columns through the same Save as text edits.

type Venue = { id: string; name: string; address: string; jurisdiction: string | null; areas: { name: string }[]; updatedAt: string };
const venues: Venue[] = [
  { id: "v1", name: "Harbor Hall", address: "1 Pier Rd", jurisdiction: "MD", areas: [], updatedAt: "2026-11-01T12:00:00Z" },
  { id: "v2", name: "Garden Loft", address: "9 Elm St", jurisdiction: null, areas: [], updatedAt: "2026-11-02T12:00:00Z" },
];
const columns: ColumnDef<Venue, unknown>[] = [
  { accessorKey: "name", header: "Venue" },
  { accessorKey: "address", header: "Address" },
];

let copy: Record<string, string> = {};
let saved: Record<string, unknown> = {};
let failSave = false;
const writes: { method: string; path: string; body: unknown }[] = [];

function mount(page: ReactNode, { role = "admin" }: { role?: Role } = {}) {
  render(
    <QueryClientProvider client={queryClient}>
      <TestAuth role={role}>
        <CopyProvider canEdit={role === "admin"} canEditLayout={role === "admin"}>
          <RouterProvider
            router={createMemoryRouter([
              {
                path: "/",
                element: (
                  <EditorControls>{page}</EditorControls>
                ),
              },
            ])}
          />
        </CopyProvider>
      </TestAuth>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  queryClient.clear();
  copy = {};
  saved = {};
  failSave = false;
  writes.length = 0;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/copy") return Response.json(copy);
    const match = path.match(/^\/api\/layout\/(.+)$/);
    if (match) {
      const key = decodeURIComponent(match[1]);
      if (method === "GET") return Response.json(saved[key] ?? null);
      if (method === "PUT") {
        if (failSave) return Response.json({ error: { code: "INTERNAL", message: "Couldn't save the layout.", requestId: "r" } }, { status: 500 });
        const body = JSON.parse(String(init?.body));
        writes.push({ method, path, body });
        saved[key] = { pageKey: key, layout: body, updatedAt: "2026-11-20T12:00:00.000Z", updatedBy: null };
        return Response.json(saved[key]);
      }
      if (method === "DELETE") {
        writes.push({ method, path, body: null });
        delete saved[key];
        return new Response(null, { status: 204 });
      }
    }
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "r" } }, { status: 404 });
  });
});

const Page = () => (
  <div className="detail-grid" data-testid="page">
    <PageGrid pageKey="test.page">
      <Block id="first" name="First">
        <section className="panel">
          <T id="test.page.first">First block</T>
        </section>
      </Block>
      <Block id="second" name="Second">
        <section className="panel">
          <T id="test.page.second">Second block</T>
        </section>
      </Block>
    </PageGrid>
  </div>
);

describe("PageGrid", () => {
  it("shows no placeholder Heading line; a renamed one stays as a real heading on a block without its own", async () => {
    copy = { "layout.block-heading.test-page.plain": "Notes - proposal contract payment beo" };
    mount(
      <div data-testid="page">
        <PageGrid pageKey="test.page">
          <Block id="titled" name="Titled"><section className="panel"><h2>Own title</h2></section></Block>
          <Block id="plain" name="Plain"><section className="panel">Plain block</section></Block>
          <Block id="other" name="Other"><section className="panel">Other block</section></Block>
        </PageGrid>
      </div>,
    );
    expect(await screen.findByRole("heading", { name: "Own title" })).toBeInTheDocument();
    const renamed = await screen.findByRole("heading", { name: "Notes - proposal contract payment beo" });
    expect(renamed.closest(".block-heading-wrap")).toHaveTextContent("Plain block");
    expect(screen.queryByRole("heading", { name: "Heading" })).toBeNull();
    expect(screen.getAllByRole("heading")).toHaveLength(2);
  });

  it("renders the page exactly as its code does with no saved layout", async () => {
    mount(<Page />);
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === "/api/layout/test.page")).toBe(true),
    );
    const page = screen.getByTestId("page");
    expect(page.querySelector(".page-grid")).toBeNull();
    // Each block keeps its own content, with no wrapper and no placeholder heading.
    expect([...page.children].map((child) => child.tagName)).toEqual(["SECTION", "SECTION"]);
    expect([...page.querySelectorAll("section.panel")].map((child) => child.textContent)).toEqual(["First block", "Second block"]);
    expect(screen.queryByRole("heading", { name: "Heading" })).toBeNull();
  });

  it("places, hides and colors blocks from the saved layout, in reading order", async () => {
    saved["test.page"] = {
      pageKey: "test.page",
      updatedAt: "2026-11-20T12:00:00.000Z",
      updatedBy: null,
      layout: {
        version: 1,
        blocks: [
          { kind: "builtin", id: "first", x: 0, y: 6, w: 12, h: 4, hidden: true },
          { kind: "builtin", id: "second", x: 6, y: 0, w: 6, h: 4, style: { background: "#edf3ee" } },
          { kind: "text", id: "heading-1", variant: "heading", text: "This Week", x: 0, y: 0, w: 6, h: 2 },
        ],
        tables: {},
        fieldBoxes: {},
      },
    };
    mount(<Page />);
    const heading = await screen.findByRole("heading", { name: "This Week" });
    const grid = heading.closest(".page-grid")!;
    expect(screen.queryByText("First block")).toBeNull();
    const blocks = [...grid.querySelectorAll<HTMLElement>(".page-grid-block")];
    expect(blocks.map((block) => block.dataset.blockId)).toEqual(["heading-1", "second"]);
    expect(blocks[1].style.getPropertyValue("--layout-bg")).toBe("#edf3ee");
    // A saved version 1 layout reads as a page grid (version 5):
    // two 50% columns; "second" spanned two rows, so it fills the
    // right column of one row and the heading sits in a stack beside it.
    expect(blocks[1].style.gridColumn).toBe("2 / span 1");
    expect(blocks[0].closest(".grid-stack")).not.toBeNull();
    expect(grid.querySelector(".grid-row")!.getAttribute("style")).toContain("grid-template-columns: minmax(0px, 5000fr) minmax(0px, 5000fr)");
  });

  it("a record page's placeholder places its card placeholders by the saved layout, announced once", async () => {
    saved["test.page"] = {
      pageKey: "test.page",
      updatedAt: "2026-11-20T12:00:00.000Z",
      updatedBy: null,
      layout: {
        version: 1,
        blocks: [
          { kind: "builtin", id: "first", x: 0, y: 6, w: 12, h: 4, hidden: true },
          { kind: "builtin", id: "second", x: 6, y: 0, w: 6, h: 4 },
        ],
        tables: {},
        fieldBoxes: {},
      },
    };
    mount(<div data-testid="page"><RecordPlaceholder pageKey="test.page" cards={[{ id: "first", name: "First" }, { id: "second", name: "Second" }]} /></div>);
    const region = screen.getByTestId("page").querySelector("[data-placeholder='record']")!;
    expect(region).toHaveAttribute("aria-busy", "true");
    await waitFor(() => expect(region.querySelectorAll(".page-grid-block")).toHaveLength(1));
    const block = region.querySelector<HTMLElement>(".page-grid-block")!;
    expect(block.dataset.placeholderBlock).toBe("second");
    expect(block.style.gridColumn).toBe("2 / span 1");
    expect(block.querySelector(".section-heading h2")).toHaveTextContent("Second");
    expect(region.querySelector(".placeholder-record-title")).not.toBeNull();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("shows no layout chrome to a role without layout.edit", async () => {
    mount(<Page />, { role: "salesperson" });
    await screen.findByText("First block");
    expect(screen.queryByRole("button", { name: "Edit Page" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Page Layout" })).toBeNull();
  });

  it("shows a page's own content when it has no blocks and its saved layout shows none", async () => {
    // Marketing › SEO after its Notes and Canva designs cards closed up: no
    // blocks left, so "Nothing yet" shows rather than an empty grid.
    saved["test.empty"] = {
      pageKey: "test.empty",
      updatedAt: "2026-11-20T12:00:00.000Z",
      updatedBy: null,
      layout: { version: 8, grid: { rows: [{ height: 180, cols: [10000], merges: [], stacks: [] }] }, blocks: [], tables: {}, fieldBoxes: {} },
    };
    mount(
      <div data-testid="page">
        <PageGrid pageKey="test.empty">
          <p>Nothing yet</p>
        </PageGrid>
      </div>,
    );
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === "/api/layout/test.empty")).toBe(true),
    );
    expect(await screen.findByText("Nothing yet")).toBeTruthy();
    expect(screen.getByTestId("page").querySelector(".page-grid")).toBeNull();
  });
});

describe("Columns", () => {
  const Table = () => (
    <PageGrid pageKey="venues.list">
      <Block id="list" name="List">
        <DataTable copyKey="venues.venue-list" data={venues} columns={columns} exportName="venues" />
      </Block>
    </PageGrid>
  );

  it("is a layout-aware table", () => {
    expect(layoutTables["venues.venue-list"].source).toBe("venues");
  });

  it("shows the saved columns in order, adding a registry column and sorting only sortable fields", async () => {
    saved["venues.list"] = {
      pageKey: "venues.list",
      updatedAt: "2026-11-20T12:00:00.000Z",
      updatedBy: null,
      layout: {
        version: 1,
        blocks: [],
        tables: { "venues.venue-list": { columns: [{ key: "jurisdiction" }, { key: "name" }] } },
        fieldBoxes: {},
      },
    };
    mount(<Table />);
    await screen.findByText("MD");
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent?.replace(/[↑↓\s]+$/, ""));
    expect(headers).toEqual(["Jurisdiction", "Venue"]);
    expect(screen.queryByText("1 Pier Rd")).toBeNull();
  });

  it("hides a column in edit mode and saves it with the page's Save", async () => {
    mount(<Table />);
    await screen.findByText("1 Pier Rd");
    fireEvent.click(screen.getByRole("button", { name: "Edit Page" }));
    // The table's Columns are in its inspector's Content tab.
    await selectElement("Venues Table");
    const picker = await inspectorTab("Content");
    // Name is required: it can't be hidden.
    expect(within(picker).getByRole("checkbox", { name: "Show Venue" })).toBeDisabled();
    fireEvent.click(within(picker).getByRole("checkbox", { name: "Show Address" }));
    await waitFor(() => expect(screen.queryByText("1 Pier Rd")).toBeNull());
    saveAndExit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      method: "PUT",
      path: "/api/layout/venues.list",
      body: { version: 8, tables: { "venues.venue-list": { columns: [{ key: "name" }] } } },
    });
  });

  it("keeps the edits in the editor when the save fails, to save again", async () => {
    mount(<Table />);
    await screen.findByText("1 Pier Rd");
    fireEvent.click(screen.getByRole("button", { name: "Edit Page" }));
    await selectElement("Venues Table");
    fireEvent.click(within(await inspectorTab("Content")).getByRole("checkbox", { name: "Show Address" }));
    await waitFor(() => expect(screen.queryByText("1 Pier Rd")).toBeNull());
    failSave = true;
    saveAndExit();
    expect(await screen.findByRole("alert")).toHaveTextContent("The request failed");
    expect(screen.queryByRole("button", { name: "Edit Page" })).toBeNull();
    expect(screen.queryByText("1 Pier Rd")).toBeNull();
    expect(writes).toHaveLength(0);
    failSave = false;
    saveAndExit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ tables: { "venues.venue-list": { columns: [{ key: "name" }] } } });
  });

  it("Reset columns brings back the code's columns", async () => {
    saved["venues.list"] = {
      pageKey: "venues.list",
      updatedAt: "2026-11-20T12:00:00.000Z",
      updatedBy: null,
      layout: { version: 1, blocks: [], tables: { "venues.venue-list": { columns: [{ key: "name" }] } }, fieldBoxes: {} },
    };
    mount(<Table />);
    await screen.findByText("Harbor Hall");
    // The saved column set arrives with the layout.
    await waitFor(() => expect(screen.queryByText("1 Pier Rd")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Edit Page" }));
    await selectElement("Venues Table");
    fireEvent.click(within(await inspectorTab("Content")).getByRole("button", { name: "Reset Columns" }));
    await screen.findByText("1 Pier Rd");
    saveAndExit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0].body as { tables: object }).tables).toEqual({});
  });
});
