import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { createMemoryRouter, Navigate, RouterProvider, useSearchParams } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardCard } from "../../shared/dashboard-cards";
import type { DashboardLayout } from "../../shared/dashboard-layout";
import { dashboardCatalog, libraryPages } from "../../shared/dashboard-library";
import { emptyNavHidden } from "../../shared/nav-visibility";
import { CopyProvider } from "../../src/app/copy";
import { Block, PageGrid } from "../../src/app/live-edit/page-grid";
import { queryClient } from "../../src/app/queryClient";
import { PageHeader } from "../../src/components/shared";
import { AddCardsDialog } from "../../src/features/home/add-cards-dialog";
import { LibraryCard } from "../../src/features/home/library-card";
import { libraryCardPages } from "../../src/features/home/library-card-pages";
import { TestAuth } from "../auth-provider";

// Cards of other pages on a person's Dashboard, and the dialog that adds them.
const nobodyHidden = { layouts: new Map(), nav: null, hidden: emptyNavHidden() };
const catalog = dashboardCatalog({ userId: "38000000-0000-4000-8000-000000000001", role: "admin" }, nobodyHidden, ["my-tasks"]);
const entry = (id: string) => catalog.find((card) => card.id === id)!;

function mount(element: ReactNode) {
  const router = createMemoryRouter([{ path: "/", element }, { path: "*", element: <p>Another page</p> }]);
  render(
    <QueryClientProvider client={queryClient}>
      <TestAuth><CopyProvider canEdit={false} canEditLayout={false}><RouterProvider router={router} /></CopyProvider></TestAuth>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  queryClient.clear();
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (path === "/api/copy") return Response.json({});
    if (path.startsWith("/api/layout/")) return Response.json(null);
    return new Promise<Response>(() => {});
  });
});

describe("a card of another page", () => {
  const card: DashboardCard = { ...entry("vendors.list/list"), id: "test.page/one", pageKey: "test.page", blockId: "one", title: "One", path: "/test?view=a" };
  const Page = () => {
    const [params, setParams] = useSearchParams();
    return <>
      <PageHeader pageKey="test.page" title="The page's heading" />
      <nav>The page&apos;s tabs</nav>
      <PageGrid pageKey="test.page">
        <Block id="one" name="One"><section><h2>Card one</h2><p>View {params.get("view")}</p>
          <button type="button" onClick={() => setParams({ view: "b" })}>View b</button></section></Block>
        <Block id="two" name="Two"><section><h2>Card two</h2></section></Block>
      </PageGrid>
    </>;
  };
  const swap = (path: string, page: () => ReactNode) => {
    libraryCardPages[path] = page as unknown as (typeof libraryCardPages)[string];
  };

  it("draws only that card, names its page, and keeps the page's address to itself", async () => {
    swap("/test", Page);
    const router = mount(<LibraryCard card={card} />);
    expect(await screen.findByRole("heading", { name: "Card one" })).toBeInTheDocument();
    expect(screen.queryByText("Card two")).toBeNull();
    expect(screen.queryByText("The page's heading")).toBeNull();
    expect(screen.getByRole("link", { name: "Inventory › Vendors" })).toHaveAttribute("href", "/test?view=a");
    expect(screen.getByText("View a")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "View b" }));
    expect(await screen.findByText("View b", { selector: "p" })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe("/");
    await userEvent.click(screen.getByRole("link", { name: "Inventory › Vendors" }));
    expect(await screen.findByText("Another page")).toBeInTheDocument();
  });

  it("a page that redirects leaves the Dashboard where it is", async () => {
    swap("/test", () => <Navigate to="/elsewhere" replace />);
    const router = mount(<LibraryCard card={card} />);
    await act(async () => {});
    expect(router.state.location.pathname).toBe("/");
  });

  it("finds a card on a page inside another page's block", async () => {
    swap("/test", () => <PageGrid pageKey="outer.page"><Block id="wrap" name="Wrap"><Page /></Block></PageGrid>);
    mount(<LibraryCard card={card} />);
    expect(await screen.findByRole("heading", { name: "Card one" })).toBeInTheDocument();
  });
});

describe("the pages behind the cards", () => {
  const paths = [...new Set(libraryPages.flatMap(({ places, cards }) => [...places.map((place) => place.path), ...cards.flatMap((card) => card.path ?? [])]).map((path) => path.split("?")[0]))];

  it("has a page for every address in the catalog and no other", () => {
    expect(Object.keys(libraryCardPages).filter((path) => path !== "/test").sort()).toEqual([...paths].sort());
  });

  it.each(catalog.filter((card) => card.path !== "/").map((card) => [card.id, card] as const))("draws %s without its page's data", async (_id, card) => {
    mount(<LibraryCard card={card} />);
    // Its page has loaded: the card is in its place, or the page shows its own loading.
    await waitFor(() => expect(document.querySelector(".dashboard-library-card[data-placed], .dashboard-library-card__page > *")).not.toBeNull(), { timeout: 15_000 });
    expect(screen.queryByText("This card could not be shown. Open its page to see it.")).toBeNull();
    expect(screen.queryByText("Another page")).toBeNull();
  }, 20_000);
});

describe("Add cards", () => {
  const start: DashboardLayout = { columns: [["my-tasks"], ["vendors.list/list"]], hidden: [] };
  let latest = start;
  function Harness() {
    const [layout, setLayout] = useState(start);
    latest = layout;
    return <AddCardsDialog cards={catalog} error={null} layout={layout} onChange={setLayout} onClose={() => {}} />;
  }
  const tile = (title: string, source: string) => screen.getAllByRole("listitem").find((each) => within(each).queryByText(title) && within(each).queryByText(source))!;

  it("filters by name, page name and heading chip, and says when nothing matches", async () => {
    mount(<Harness />);
    const dialog = await screen.findByRole("dialog", { name: "Add cards" });
    const search = within(dialog).getByPlaceholderText("Find cards by name or page");
    await userEvent.type(search, "tagged");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    await userEvent.clear(search);
    await userEvent.type(search, "marketing › over");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(6);
    await userEvent.clear(search);
    await userEvent.click(within(dialog).getByRole("button", { name: "Kitchen" }));
    expect(within(dialog).getByRole("button", { name: "Kitchen" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: "All pages" })).toHaveAttribute("aria-pressed", "false");
    expect(within(dialog).getAllByRole("listitem").every((each) => each.textContent!.includes("Kitchen ›"))).toBe(true);
    await userEvent.type(search, "zzz");
    expect(within(dialog).getByText("No cards match")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(catalog.length);
  }, 20_000);

  it("adds to the bottom of the first column, shows Added, counts, and takes it off again", async () => {
    mount(<Harness />);
    await screen.findByRole("dialog", { name: "Add cards" });
    expect(within(tile("Vendors", "Inventory › Vendors")).getByRole("button")).toHaveTextContent("Added");
    await userEvent.click(within(tile("Open orders", "Marketing › Overview")).getByRole("button"));
    expect(latest.columns).toEqual([["my-tasks", "marketing.overview/open-orders"], ["vendors.list/list"]]);
    expect(within(tile("Open orders", "Marketing › Overview")).getByRole("button")).toHaveTextContent("Added");
    expect(screen.getByRole("status")).toHaveTextContent("1 card added");
    await userEvent.click(within(tile("Open orders", "Marketing › Overview")).getByRole("button"));
    expect(latest).toEqual(start);
    expect(screen.getByRole("status")).toHaveTextContent("");
    // One of the Dashboard's own cards goes to the hidden list.
    await userEvent.click(within(tile("My Tasks", "Dashboard › Overview")).getByRole("button"));
    expect(latest).toEqual({ columns: [[], ["vendors.list/list"]], hidden: ["my-tasks"] });
  }, 20_000);
});
