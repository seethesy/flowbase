import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { CopyProvider } from "../../src/app/copy";
import { Block, PageGrid } from "../../src/app/live-edit/page-grid";
import { queryClient } from "../../src/app/queryClient";
import { emptyLayout, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { newRow } from "../../shared/page-grid";
import { TestAuth } from "../auth-provider";
import { EditorControls, inspectorTab, startEditing } from "./editor-controls";

// A page never stays blank because of its saved layout: a card the layout lacks
// comes back, a page with every card hidden says so (whoever edits layouts can
// bring them back), and live editing keeps the last card on the page.

let stored: LayoutDoc | null = null;
let writes: LayoutDoc[] = [];
beforeEach(() => {
  queryClient.clear();
  stored = null;
  writes = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) === "/api/copy") return Response.json({});
    if (!String(input).startsWith("/api/layout/")) return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "r" } }, { status: 404 });
    if (init?.method === "PUT") {
      stored = JSON.parse(String(init.body)) as LayoutDoc;
      writes.push(stored);
    }
    return Response.json(stored && { pageKey: "test.page", layout: stored, updatedAt: "2026-11-20T12:00:00.000Z", updatedBy: null });
  });
});

const names = ["First", "Second", "Third", "Fourth"];
const card = (name: string, y: number, extra: Partial<LayoutBlock> = {}) =>
  ({ kind: "builtin", id: name.toLowerCase(), x: 0, y, w: 1, h: 1, ...extra }) as LayoutBlock;
const layout = (...blocks: LayoutBlock[]): LayoutDoc =>
  ({ ...emptyLayout(), grid: { rows: Array.from({ length: Math.max(1, blocks.length) }, () => newRow([10000], 200)) }, blocks });

function open(cards: string[], canEditLayout = true) {
  render(
    <QueryClientProvider client={queryClient}>
      <TestAuth role={canEditLayout ? "admin" : "salesperson"}>
        <CopyProvider canEdit={canEditLayout} canEditLayout={canEditLayout}>
          <RouterProvider router={createMemoryRouter([{ path: "/", element: (
            <EditorControls>
              <PageGrid pageKey="test.page">
                {cards.map((name) => <Block key={name} id={name.toLowerCase()} name={name}><section className="panel"><h2>{name}</h2></section></Block>)}
              </PageGrid>
            </EditorControls>
          ) }])} />
        </CopyProvider>
      </TestAuth>
    </QueryClientProvider>,
  );
}
const shown = () => names.filter((name) => screen.queryByRole("heading", { name }));

it("brings every card back with Show All Cards and saves it", async () => {
  stored = layout(card("First", 0, { hidden: true }), card("Second", 1, { hidden: true }));
  open(["First", "Second"]);
  expect(await screen.findByRole("heading", { name: "Every card on this page is hidden." })).toBeInTheDocument();
  expect(shown()).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Show All Cards" }));
  await waitFor(() => expect(shown()).toEqual(["First", "Second"]));
  expect(screen.queryByText("Every card on this page is hidden.")).toBeNull();
  expect(writes).toHaveLength(1);
  expect(writes[0].blocks).toEqual([card("First", 0), card("Second", 1)]);
});

it("keeps the message and says why when the cards can't be saved", async () => {
  stored = layout(card("First", 0, { hidden: true }));
  open(["First"]);
  const show = await screen.findByRole("button", { name: "Show All Cards" });
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: { code: "INTERNAL", message: "Couldn't save the layout.", requestId: "11111111-1111-4111-8111-111111111111" } }, { status: 500 }));
  fireEvent.click(show);
  expect(await screen.findByText(/Couldn't save the layout\./)).toBeInTheDocument();
  expect(shown()).toEqual([]);
});

it("asks people who can't edit layouts to ask an Admin", async () => {
  stored = layout(card("First", 0, { hidden: true }));
  open(["First"], false);
  expect(await screen.findByRole("heading", { name: "Nothing to show here. Ask an Admin to check this page's layout." })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show All Cards" })).toBeNull();
});

it("puts back a card the saved layout lacks", async () => {
  stored = layout();
  open(["First"], false);
  await waitFor(() => expect(shown()).toEqual(["First"]));
});

it("keeps the cards someone hid on a page that shows others", async () => {
  stored = layout(card("First", 0), card("Second", 1, { hidden: true }), card("Third", 2, { hidden: true }), card("Fourth", 3));
  open(names);
  await waitFor(() => expect(shown()).toEqual(["First", "Fourth"]));
  expect(screen.queryByText("Every card on this page is hidden.")).toBeNull();
});

it("doesn't let the last card on the page be hidden or deleted while editing", async () => {
  stored = layout(card("First", 0), card("Second", 1, { hidden: true }));
  open(["First", "Second"]);
  await waitFor(() => expect(shown()).toEqual(["First"]));
  startEditing();
  const item = await waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-block-id='first']");
    if (!found?.closest("[data-grid-key]")) throw new Error("The page's grid isn't open for editing yet.");
    return found;
  });
  item.focus();
  fireEvent.keyDown(item, { key: "Enter" });
  const visibility = await inspectorTab("Visibility");
  const reason = "A page always shows at least one card, so its last one can't be hidden or deleted.";
  for (const name of [/^Hide/, /^Delete/]) {
    const control = within(visibility).getByRole("button", { name });
    expect(control).toBeDisabled();
    expect(control).toHaveAttribute("title", reason);
  }
});
