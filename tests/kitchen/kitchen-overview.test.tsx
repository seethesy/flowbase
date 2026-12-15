import { TestAuth } from "../auth-provider";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { KitchenOverviewPage } from "../../src/features/kitchen/kitchen-overview";
import { queryClient } from "../../src/app/queryClient";
import { kitchenOverviewSchema, type KitchenOverview } from "../../shared/kitchen-overview";

// Kitchen › Overview: one row per upcoming event with Event, Date,
// Food ready by and Sales manager; today's events are marked, and a row links to
// the event's kitchen menu page.
const gala = "62100000-0000-4000-8000-000000000001";
const lunch = "62100000-0000-4000-8000-000000000002";
const overview: KitchenOverview = {
  today: "2026-12-07",
  rows: [
    { eventId: gala, eventTitle: "Synthetic gala", date: "2026-12-07", foodReadyTime: "16:30", salesManager: "Sam Sales" },
    { eventId: lunch, eventTitle: "Synthetic lunch", date: "2026-12-09", foodReadyTime: "11:15", salesManager: null },
  ],
};

beforeEach(() => queryClient.clear());

function mount() {
  vi.mocked(fetch).mockImplementation(async (input) => {
    if (String(input) === "/api/kitchen/overview") return Response.json(overview);
    throw new Error(`Unexpected request ${String(input)}`);
  });
  render(
    <TestAuth>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <KitchenOverviewPage />
        </MemoryRouter>
      </QueryClientProvider>
    </TestAuth>,
  );
}

it("shows Event, Date, Food ready by and Sales manager, today's event marked", async () => {
  mount();
  const row = await screen.findByRole("row", { name: /Synthetic gala/ });
  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
    "Event", "Date", "Food ready by", "Sales manager",
  ]);
  expect(row.textContent).toContain("Today");
  expect(row.textContent).toContain("4:30 PM");
  expect(row.textContent).toContain("Sam Sales");
  const other = screen.getByRole("row", { name: /Synthetic lunch/ });
  expect(other.textContent).not.toContain("Today");
  expect(other.textContent).toContain("—");
  // A row opens the event's kitchen menu page.
  expect(within(row).getAllByRole("link")[0].getAttribute("href")).toContain(`/kitchen/events/${gala}`);
});

it("the search box narrows the events", async () => {
  mount();
  await screen.findByRole("row", { name: /Synthetic gala/ });
  fireEvent.change(screen.getByPlaceholderText("Search events"), { target: { value: "lunch" } });
  expect(screen.queryByRole("row", { name: /Synthetic gala/ })).toBeNull();
  expect(screen.getByRole("row", { name: /Synthetic lunch/ })).toBeTruthy();
});

it("the overview's row shape is the event row", () => {
  expect(kitchenOverviewSchema.parse(overview)).toEqual(overview);
  expect(() => kitchenOverviewSchema.parse({ ...overview, rows: [{ ...overview.rows[0], eventTitle: undefined }] })).toThrow();
});
