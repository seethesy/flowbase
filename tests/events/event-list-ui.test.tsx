import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import { EventTable } from "../../src/features/events/event-list";
import { TestAuth } from "../auth-provider";

// The events list's Status column: a pill dropdown for whoever may change the
// status by hand, and the pill alone on an event its lead canceled.
const now = "2026-10-22T09:00:00.000Z";
const event = (overrides: Partial<FlowEvent>): FlowEvent => ({
  id: "e0000000-0000-4000-8000-000000000001",
  title: "Fall gala",
  date: "2026-11-14",
  startTime: "18:00",
  endTime: null,
  startsAt: "2026-11-14T23:00:00.000Z",
  endsAt: null,
  client: { id: "c0000000-0000-4000-8000-000000000001", name: "Juniper & Co." },
  pocContactId: null,
  venue: null,
  address: "100 Garden Way",
  areas: [],
  eventType: "Gala",
  serviceType: "",
  foodServiceStyle: "",
  guestCount: 120,
  servingsCount: null,
  assignedSalespersonId: null,
  productionLeadId: null,
  assistantLeadIds: [],
  dressCode: "",
  arrivalTime: null,
  eventNotes: null,
  status: "preparation",
  bookedAt: now,
  planningStaleAt: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});
const leadId = "d0000000-0000-4000-8000-000000000001";

it("marks a Finished event with money still owed, and no other", async () => {
  vi.mocked(fetch).mockImplementation(async () => Response.json({ rows: [], nextCursor: null }));
  render(
    <TestAuth>
      <MemoryRouter>
        <EventTable allRows events={[
          event({ title: "Fall gala", status: "finished", balanceDueCents: 350_000 }),
          event({ id: "e0000000-0000-4000-8000-000000000002", title: "Harbor dinner", status: "finished", balanceDueCents: 0 }),
          event({ id: "e0000000-0000-4000-8000-000000000003", title: "Garden lunch", status: "finished" }),
        ]} />
      </MemoryRouter>
    </TestAuth>,
  );
  expect((await screen.findByText("Fall gala")).closest("tr")).toHaveTextContent("Balance due $3,500.00");
  expect(screen.getAllByText(/Balance due/)).toHaveLength(1);
});

it("shows the Canceled pill and no status picker on an event its lead canceled", async () => {
  vi.mocked(fetch).mockImplementation(async () => Response.json({ rows: [], nextCursor: null }));
  render(
    <TestAuth>
      <MemoryRouter>
        <EventTable allRows events={[
          event({ title: "Fall gala", leadId }),
          event({ id: "e0000000-0000-4000-8000-000000000002", title: "Harbor dinner", status: "canceled", leadId }),
          event({ id: "e0000000-0000-4000-8000-000000000003", title: "Server training", status: "canceled", internal: true, eventType: "Internal", client: null }),
        ]} />
      </MemoryRouter>
    </TestAuth>,
  );
  // An event with a lead that isn't Canceled keeps its picker.
  expect(await screen.findByLabelText("Status for Fall gala")).toBeInTheDocument();
  const canceled = screen.getByText("Harbor dinner").closest("tr")!;
  expect(screen.queryByLabelText("Status for Harbor dinner")).not.toBeInTheDocument();
  expect(within(canceled).getByText("Canceled").closest(".status-pill")).toHaveClass("status-pill--canceled");
  // An internal event's Canceled is its own to change.
  expect(screen.getByLabelText("Status for Server training")).toBeInTheDocument();
});
