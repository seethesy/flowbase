import { TestAuth } from "../auth-provider";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MenusPage } from "../../src/features/kitchen/kitchen-screen";
import { queryClient } from "../../src/app/queryClient";
import { resetRefetchCauses } from "../../src/app/refetch-causes";
import type { DocumentRow } from "../../shared/documents";

// Kitchen › Menus reads a menu's PDF only once its card is in view, and loads
// the links again before they end. Made-up menus.
const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "test" },
  getDocument: ({ url }: { url: string }) => { read(url); return { promise: new Promise(() => {}) }; },
}));

const LINK_MS = 300_000;
let loads = 0;
const menu = (index: number): DocumentRow => {
  const id = `f1450000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  return {
    id, name: `Menu ${index}`, docType: "menu", recordType: "document", recordId: id, group: index === 30 ? "recipe_book" : "", protected: false,
    updatedAt: "2026-11-02T15:00:00.000Z", proposalId: null, invoiceStatus: null, madeBeo: false,
    url: `https://files.example/${index}?load=${loads}`, urlsExpireAt: new Date(Date.now() + LINK_MS).toISOString(),
    file: { id, number: 1, fileName: `menu-${index}.pdf`, size: 2_000, contentType: "application/pdf", createdAt: "2026-11-01T15:00:00.000Z", uploadedBy: null, uploaderName: null },
  };
};

// What the browser says is in view.
let observed: { element: Element; show: () => void }[] = [];
class Observer {
  constructor(private readonly tell: (entries: { isIntersecting: boolean }[]) => void) {}
  observe(element: Element) { observed.push({ element, show: () => this.tell([{ isIntersecting: true }]) }); }
  disconnect() {}
}
const scrollTo = (name: string) => act(async () => {
  for (const { element, show } of [...observed]) if (within(element as HTMLElement).queryAllByText(name).length) show();
});

const requests: string[] = [];
beforeEach(() => {
  loads = 0;
  observed = [];
  requests.length = 0;
  read.mockClear();
  resetRefetchCauses();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.mocked(fetch).mockImplementation(async (input) => {
    const { pathname, search } = new URL(String(input), "http://localhost");
    if (pathname === "/api/kitchen/event-menus") return Response.json({ rows: [] });
    if (pathname !== "/api/documents") return Response.json(null, { status: 404 });
    requests.push(search);
    loads += 1;
    return Response.json(Array.from({ length: 30 }, (_, index) => menu(index + 1)), { headers: { "X-Has-More": "false" } });
  });
});
afterEach(() => vi.useRealTimers());

it("reads only the PDFs of cards in view, and the Type filter finds each menu", async () => {
  render(<TestAuth><QueryClientProvider client={queryClient}><MemoryRouter><MenusPage /></MemoryRouter></QueryClientProvider></TestAuth>);
  const cards = await screen.findByRole("list", { name: "Menus" });
  await waitFor(() => expect(within(cards).getAllByRole("listitem")).toHaveLength(30));
  expect(requests).toEqual(["?docType=menu&limit=500"]);
  expect(read).not.toHaveBeenCalled();
  await scrollTo("Menu 7");
  await waitFor(() => expect(read.mock.calls).toEqual([["https://files.example/7?load=1"]]));

  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.click(screen.getByRole("combobox", { name: "Type" }));
  await user.click(screen.getByRole("option", { name: "Recipe Books" }));
  expect(within(cards).getAllByRole("listitem").map((card) => card.textContent)).toEqual([expect.stringContaining("Menu 30")]);
  await user.click(screen.getByRole("option", { name: "Seasonal" }));
  expect(within(cards).getAllByRole("listitem")).toHaveLength(30);
});

it("loads the menus again before their links end", async () => {
  render(<TestAuth><QueryClientProvider client={queryClient}><MemoryRouter><MenusPage /></MemoryRouter></QueryClientProvider></TestAuth>);
  const link = () => within(screen.getAllByText("Menu 1")[0].closest("li")!).getByRole("link", { name: "Open PDF" }).getAttribute("href");
  await screen.findAllByText("Menu 1");
  expect(link()).toBe("https://files.example/1?load=1");
  await act(() => vi.advanceTimersByTimeAsync(LINK_MS - 60_000));
  expect(requests).toHaveLength(1);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(requests).toHaveLength(2);
  expect(link()).toBe("https://files.example/1?load=2");
});
