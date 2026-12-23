import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import { EventTable } from "../../src/features/events/event-list";
import { ToastHost } from "../../src/components/shared/toast";
import { TestAuth } from "../auth-provider";
import { choose, optionTexts } from "../dropdown-helpers";

// The events list's Status column: a pill dropdown for whoever may change the
// status by hand, the pill alone for everyone else.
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

const table = (props: Partial<Parameters<typeof EventTable>[0]> & { events: FlowEvent[] }) => (
  <TestAuth>
    <MemoryRouter>
      <Routes><Route path="/" element={<EventTable allRows {...props} />} /><Route path="*" element={<p>Another page</p>} /></Routes>
      <ToastHost />
    </MemoryRouter>
  </TestAuth>
);
// The API: setStatus answers the event at its new status.
const serve = (rows: FlowEvent[], refuse?: string) => vi.mocked(fetch).mockImplementation(async (input, init) => {
  const row = rows.find((entry) => String(input).startsWith(`/api/events/${entry.id}`));
  if (!row) return Response.json({ rows: [], nextCursor: null });
  if (init?.method !== "POST") return Response.json(row);
  if (refuse) return Response.json({ error: { code: "FORBIDDEN", message: refuse, requestId: "a0000000-0000-4000-8000-00000000000f" } }, { status: 403 });
  return Response.json({ ...row, ...(JSON.parse(String(init.body)) as { status: FlowEvent["status"] }) });
});

it.each(["list", "calendar"] as const)("offers the event's own four statuses in the %s table, on internal and canceled events too", async (variant) => {
  const user = userEvent.setup();
  render(table({ variant, events: [
    event({ title: "Fall gala", leadId }),
    event({ id: "e0000000-0000-4000-8000-000000000002", title: "Harbor dinner", status: "canceled", leadId }),
    event({ id: "e0000000-0000-4000-8000-000000000003", title: "Server training", internal: true, eventType: "Internal", client: null }),
  ] }));
  for (const [title, value] of [["Fall gala", "preparation"], ["Harbor dinner", "canceled"], ["Server training", "preparation"]]) {
    const picker = await screen.findByLabelText(`Status for ${title}`);
    expect(picker).toHaveAttribute("data-value", value);
    // Outside any link to the event, so opening it never opens the event.
    expect(picker.closest("a")).toBeNull();
    expect(await optionTexts(user, picker)).toEqual(["Pending", "Confirmed", "Finished", "Canceled"]);
    await user.keyboard("{Escape}");
  }
  expect(screen.queryByText("Another page")).not.toBeInTheDocument();
});

it("shows the pill without a menu to someone who may not change the status", async () => {
  render(<TestAuth role="kitchen_lead"><MemoryRouter><EventTable allRows variant="calendar" events={[event({})]} /></MemoryRouter></TestAuth>);
  const row = (await screen.findByText("Fall gala")).closest("tr")!;
  expect(within(row).getByText("Confirmed").closest(".status-pill")).toHaveClass("status-pill--preparation");
  expect(screen.queryByLabelText("Status for Fall gala")).not.toBeInTheDocument();
});

it("saves the picked status at once, and says so when the event leaves the list", async () => {
  const user = userEvent.setup();
  const rows = [event({})];
  serve(rows);
  const onSaved = vi.fn();
  const { rerender } = render(table({ variant: "calendar", events: rows, onSaved, listed: ["preparation", "finished"] }));
  await choose(user, await screen.findByLabelText("Status for Fall gala"), "finished");
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/It left this list/)).not.toBeInTheDocument();
  rerender(table({ variant: "calendar", events: rows, onSaved, listed: ["preparation", "finished"] }));
  await choose(user, screen.getByLabelText("Status for Fall gala"), "pending");
  expect(await screen.findByText(/It left this list/)).toHaveTextContent("Fall gala is now Pending · It left this list.");
  expect(onSaved).toHaveBeenCalledTimes(2);
});

it("keeps the old status and says why when a save is refused", async () => {
  const user = userEvent.setup();
  const rows = [event({ leadId })];
  serve([{ ...rows[0], lead: { id: leadId, name: "Fall gala", status: "closed", contactName: "Maya Ortiz", email: "", phone: "", source: "Bark", receivedAt: now } }], "You can't change that lead.");
  const onSaved = vi.fn();
  render(table({ variant: "calendar", events: rows, onSaved }));
  await choose(user, await screen.findByLabelText("Status for Fall gala"), "canceled");
  const ask = await screen.findByRole("alertdialog", { name: "Cancel this event?" });
  expect(ask).toHaveTextContent("Its lead moves to Lost.");
  await user.type(within(ask).getByRole("textbox", { name: "Reason" }), "Date fell through");
  await user.click(within(ask).getByRole("button", { name: "Mark canceled" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("You can't change that lead.");
  expect(screen.getByLabelText("Status for Fall gala")).toHaveAttribute("data-value", "preparation");
  expect(onSaved).not.toHaveBeenCalled();
});
