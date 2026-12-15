import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { EventInventoryCard } from "../../src/features/events/event-planning";
import type { FlowEvent } from "../../shared/core-records";
import { TestAuth } from "../auth-provider";

// The ops page's Equipment holds, Vendor rentals and Consumables
// cards end in rows, "None yet" or an error, never a spinner once their
// request is done; each waits only for its own data. Invented data only.
const eventId = "e0000000-0000-4000-8000-000000000719";
const event = { id: eventId, title: "Synthetic social", guestCount: 40 } as FlowEvent;

beforeEach(() => queryClient.clear());

function mount(card: "holds" | "rentals" | "needs", failing?: RegExp) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = String(input);
    if (failing?.test(url)) return Response.json({ error: { message: "Couldn't load this card.", requestId: "req-719" } }, { status: 500 });
    if (/\/(reservations|conflicts|requirements|rental-requests)(\?|$)/.test(url)) return Response.json([]);
    // The item picker's list never answers here: the cards must not wait on it.
    return new Promise<Response>(() => undefined);
  });
  render(
    <TestAuth>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <EventInventoryCard event={event} canEdit={false} card={card} />
        </MemoryRouter>
      </QueryClientProvider>
    </TestAuth>,
  );
}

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
});
