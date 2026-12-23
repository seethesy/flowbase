import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { EventInventoryCard } from "../../src/features/events/event-planning";
import { EventStockCards } from "../../src/features/events/event-stock-cards";
import type { FlowEvent } from "../../shared/core-records";
import { TestAuth } from "../auth-provider";

// The ops page's Equipment holds, Vendor rentals and Consumables
// cards end in rows, "None yet" or an error, never a spinner once their
// request is done; each waits only for its own data. Invented data only.
const eventId = "e0000000-0000-4000-8000-000000000719";
const event = { id: eventId, title: "Synthetic social", guestCount: 40, date: "2026-11-14", startTime: "18:00", endTime: "22:00" } as FlowEvent;

beforeEach(() => queryClient.clear());

function mount(card: "holds" | "rentals" | "needs", failing?: RegExp) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = String(input);
    if (failing?.test(url)) return Response.json({ error: { message: "Couldn't load this card.", requestId: "req-719" } }, { status: 500 });
    if (/\/(reservations|conflicts|requirements|rental-requests)(\?|$)/.test(url)) return Response.json([]);
    // The item picker's list never answers here: the cards must not wait on it.
    return new Promise<Response>(() => undefined);
  });
  show(<EventInventoryCard event={event} canEdit={false} card={card} />);
}
const show = (body: ReactNode) => render(
  <TestAuth>
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{body}</MemoryRouter>
    </QueryClientProvider>
  </TestAuth>,
);

describe("the ops page's inventory cards", () => {
  it("Equipment holds with nothing held says None yet", async () => {
    mount("holds");
    expect(await screen.findByText("None yet")).toBeInTheDocument();
    expect(document.querySelector(".skeleton, [aria-busy='true']")).toBeNull();
  });

  it("Consumables with no needs says None yet", async () => {
    mount("needs");
    expect(await screen.findByText("None yet")).toBeInTheDocument();
  });

  it("Vendor rentals with no requests says None yet", async () => {
    mount("rentals");
    expect(await screen.findByText(/None yet/)).toBeInTheDocument();
  });

  it("a failed request shows its error instead of loading", async () => {
    mount("holds", /\/reservations(\?|$)/);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent?.trim()).not.toBe("");
    expect(screen.queryByText("None yet")).not.toBeInTheDocument();
  });

  it("draws all five stock cards for whoever the API lists them for, once they are switched on", async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (/\/closeout$/.test(url)) return Response.json({ eventId, closedOut: false, closedAt: null, closedByName: null, notes: "", lines: [], subRentals: [], canClose: false });
      if (/\/trucks$/.test(url)) return Response.json({ trucks: [], assignments: [], missingDriverWarning: null, canEdit: false });
      return /\/(reservations|conflicts|requirements|rental-requests)(\?|$)/.test(url) ? Response.json([]) : new Promise<Response>(() => undefined);
    });
    show(<EventStockCards event={event} canEdit={false} sections={["inventory", "trucks", "closeout"]} />);
    for (const name of ["Equipment holds", "Vendor rental requests", "Consumable needs", "Truck log", "Closeout and returns"])
      await waitFor(() => expect(screen.getByRole("heading", { name })).toBeInTheDocument());
  });
});
