import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, createRoutesFromElements, Outlet, Route, RouterProvider, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { EventHub } from "../../shared/event-hub";
import { queryClient } from "../../src/app/queryClient";
import { EventDetail } from "../../src/features/events/event-detail";
import { EventOperationsPage } from "../../src/features/events/event-operations";
import { ToastHost } from "../../src/components/shared/toast";
import { TestAuth } from "../auth-provider";
import { choose, optionTexts } from "../dropdown-helpers";

// An event and its lead on the event page: chips in At a glance that open the
// lead and its Active proposal, and one status picker, the same four on every event.
const now = "2026-10-22T09:00:00.000Z";
const eventId = "e0000000-0000-4000-8000-000000000001";
const leadId = "e0000000-0000-4000-9000-000000000001";
const proposalId = "d0000000-0000-4000-8000-000000000001";
const event: FlowEvent = {
  id: eventId,
  title: "Fall gala",
  date: "2026-11-14",
  startTime: "18:00",
  endTime: null,
  startsAt: "2026-11-14T23:00:00.000Z",
  endsAt: null,
  client: null,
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
};
const withLead = (status: FlowEvent["status"], leadStatus: NonNullable<FlowEvent["lead"]>["status"]): FlowEvent => ({
  ...event,
  status,
  leadId,
  lead: { id: leadId, name: "Fall gala", status: leadStatus, contactName: "Maya Ortiz", email: "maya@example.com", phone: "2025550142", source: "Bark", receivedAt: "2026-10-20T14:30:00.000Z" },
});
const proposal = {
  id: proposalId, leadId, eventId, clientId: null, title: "Gala proposal", leadStatus: "negotiation", active: true,
  currentVersion: null, totalCents: null, assignedSalesperson: null, unfinished: false, canDelete: true, createdAt: now, updatedAt: now,
};

// What the link to the lead page left on its history entry.
function LeadState() {
  return <p data-testid="lead-page">{JSON.stringify(useLocation().state)}</p>;
}
function mount(hub: Pick<EventHub, "event"> & Partial<EventHub>, { operations = false, communications = [] as unknown[], proposals = [proposal] as unknown[], docs = {} as Record<string, unknown> } = {}) {
  const none = { allowed: true, url: null, external: false };
  const links = { proposal: none, contract: none, payment: none, beo: none, invoice: none, ...docs } as Record<string, unknown>;
  const full: EventHub = { client: null, sections: ["details", "proposal"], canEdit: true, canChangeStatus: true, ...hub };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/events/${eventId}/hub`) return Response.json(full);
    if (path === `/api/events/${eventId}/status` && init?.method === "POST") {
      full.event = { ...full.event, status: (JSON.parse(String(init.body)) as Pick<FlowEvent, "status">).status };
      return Response.json(full.event);
    }
    if (path === `/api/events/${eventId}`) return Response.json(full.event);
    if (path === `/api/proposals?eventId=${eventId}`) return Response.json(full.event.leadId ? proposals : []);
    if (path === `/api/events/${eventId}/docs`) return Response.json(links);
    if (path === `/api/events/${eventId}/docs/beo/ensure`) {
      links.beo = { ...none, url: `/events/${eventId}/beo/b2` };
      return Response.json(links.beo);
    }
    if (path.startsWith("/api/communications?")) return Response.json(communications);
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  const router = createMemoryRouter(createRoutesFromElements(
    <Route element={<><Outlet /><ToastHost /></>}>
      <Route path="/events/:id" element={operations ? <EventOperationsPage /> : <EventDetail />} />
      <Route path="/leads/:id" element={<LeadState />} />
    </Route>,
  ), { initialEntries: [`/events/${eventId}`] });
  render(
    <QueryClientProvider client={queryClient}><TestAuth>
      <RouterProvider router={router} />
    </TestAuth></QueryClientProvider>,
  );
}
const statusPicker = () => screen.findByRole("combobox", { name: "Event status" });

it.each([
  ["with a lead", withLead("pending", "closing")],
  ["made without a lead", event],
  ["that is internal", { ...event, internal: true, eventType: "Internal" }],
])("offers Pending, Confirmed, Finished and Canceled on an event %s", async (_, shown) => {
  const user = userEvent.setup();
  mount({ event: shown });
  expect(await optionTexts(user, await statusPicker())).toEqual(["Pending", "Confirmed", "Finished", "Canceled"]);
});

const glance = async () => within(await screen.findByRole("region", { name: "At a glance" }));
const tiles = () => [...document.querySelectorAll("[data-glance] .field-label")].map((label) => label.textContent);

it("opens the lead, its Active proposal and the BEO from At a glance, in the page's order", async () => {
  mount({ event: withLead("preparation", "closed") }, { docs: { beo: { allowed: true, url: `/events/${eventId}/beo/b1`, external: false } } });
  const facts = await glance();
  expect(tiles()).toEqual(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]);
  expect(facts.getByRole("link", { name: "Fall gala" })).toHaveAttribute("href", `/leads/${leadId}`);
  expect(await facts.findByRole("link", { name: "Gala proposal" })).toHaveAttribute("href", `/proposals/${proposalId}`);
  expect(await facts.findByRole("link", { name: "BEO" })).toHaveAttribute("href", `/events/${eventId}/beo/b1`);
  // With no client yet, whoever inquired.
  expect(facts.getByText("Maya Ortiz")).toBeInTheDocument();
  for (const name of ["Lead", "Proposals", "Client", "Venue", "Event details", "Production list"])
    expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
});

it.each([["the event page", false], ["Operations", true]])("opens the lead page itself from the Lead chip on %s", async (_, operations) => {
  const user = userEvent.setup();
  mount({ event: withLead("preparation", "closed") }, { operations });
  await user.click(await (await glance()).findByRole("link", { name: "Fall gala" }));
  expect(screen.getByTestId("lead-page")).toHaveTextContent('{"leadPage":true}');
});

it("offers Create Proposal and Create BEO where there is none, and makes the BEO right there", async () => {
  const user = userEvent.setup();
  mount({ event: withLead("preparation", "closed") }, { proposals: [], docs: { beo: { allowed: true, url: null, external: false, creatable: true } } });
  const facts = await glance();
  expect(await facts.findByRole("button", { name: "Create Proposal" })).toBeInTheDocument();
  await user.click(await facts.findByRole("button", { name: "Create BEO" }));
  expect(await facts.findByRole("link", { name: "BEO" })).toHaveAttribute("href", `/events/${eventId}/beo/b2`);
  expect(screen.getByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
});

it("says None for the lead and the proposal of an event made without a lead", async () => {
  mount({ event });
  await glance();
  expect(document.querySelector('[data-glance="lead"]')).toHaveTextContent("LeadNone");
  expect(document.querySelector('[data-glance="proposal"]')).toHaveTextContent("ProposalNone");
});

it("moves a Pending event to Confirmed, asking nothing when its lead can't be read", async () => {
  const user = userEvent.setup();
  mount({ event: withLead("pending", "closing") });
  const status = await statusPicker();
  await choose(user, status, "preparation");
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Event status" })).toHaveAttribute("data-value", "preparation"));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  const post = vi.mocked(fetch).mock.calls.find(([url, init]) => String(url) === `/api/events/${eventId}/status` && init?.method === "POST");
  expect(JSON.parse(String(post![1]!.body))).toEqual({ status: "preparation", reason: "" });
});

it("says why an event with a lead is Canceled, with the picker, on both of its pages", async () => {
  for (const operations of [false, true]) {
    mount({ event: withLead("canceled", "lost") }, { operations });
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent("Its lead moved back or was lost");
    // The lead opens from its chip only.
    expect(within(note).queryByRole("link")).not.toBeInTheDocument();
    expect(document.querySelectorAll(`a[href="/leads/${leadId}"]`)).toHaveLength(1);
    expect(screen.getByRole("combobox", { name: "Event status" })).toHaveAttribute("data-value", "canceled");
    document.body.innerHTML = "";
    queryClient.clear();
  }
});

it("shows only the date, the venue and the BEO at a glance on an internal event, whatever lead it once had", async () => {
  mount({ event: { ...withLead("preparation", "closed"), internal: true, eventType: "Internal" }, sections: ["details"] });
  await glance();
  expect(tiles()).toEqual(["Date", "Venue", "BEO"]);
});

const statusPosts = () => vi.mocked(fetch).mock.calls
  .filter(([url, init]) => String(url) === `/api/events/${eventId}/status` && init?.method === "POST")
  .map(([, init]) => JSON.parse(String(init!.body)));

it("asks for the reason before canceling an event with a lead, and changes nothing when backed out of", async () => {
  const user = userEvent.setup();
  mount({ event: withLead("preparation", "closed") });
  await choose(user, await statusPicker(), "canceled");
  let ask = await screen.findByRole("alertdialog", { name: "Cancel this event?" });
  expect(ask).toHaveTextContent("Its lead moves to Lost.");
  expect(within(ask).getByRole("button", { name: "Mark canceled" })).toBeDisabled();
  await user.click(within(ask).getByRole("button", { name: "Keep it" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(statusPosts()).toEqual([]);
  expect(await statusPicker()).toHaveAttribute("data-value", "preparation");

  await choose(user, await statusPicker(), "canceled");
  ask = await screen.findByRole("alertdialog", { name: "Cancel this event?" });
  await user.type(within(ask).getByRole("textbox", { name: "Reason" }), "Client moved away");
  await user.click(within(ask).getByRole("button", { name: "Mark canceled" }));
  await waitFor(async () => expect(await statusPicker()).toHaveAttribute("data-value", "canceled"));
  expect(statusPosts()).toEqual([{ status: "canceled", reason: "Client moved away" }]);
});

it.each([
  ["made without a lead", event],
  ["whose lead is already Lost", withLead("finished", "lost")],
])("asks only about the event when canceling one %s", async (_, shown) => {
  const user = userEvent.setup();
  mount({ event: shown });
  await choose(user, await statusPicker(), "canceled");
  const ask = await screen.findByRole("alertdialog", { name: "Cancel this event?" });
  expect(ask).not.toHaveTextContent("lead");
  expect(within(ask).queryByRole("textbox")).not.toBeInTheDocument();
  await user.click(within(ask).getByRole("button", { name: "Mark canceled" }));
  await waitFor(() => expect(statusPosts()).toEqual([{ status: "canceled", reason: "" }]));
});

it("says a canceled event brought back leaves its lead Lost", async () => {
  const user = userEvent.setup();
  mount({ event: withLead("canceled", "lost") });
  await choose(user, await statusPicker(), "preparation");
  const toast = await screen.findByText(/Its lead is still/);
  expect(toast).toHaveTextContent("Fall gala is now Confirmed · Its lead is still Lost.");
  // The event is on show already, so the message has nothing to open.
  expect(within(toast.closest("[role='status']") as HTMLElement).queryByRole("link", { name: "Open" })).not.toBeInTheDocument();
});

it("shows the lead's and the event's conversations on Operations as one log, with no mark on either", async () => {
  const entry = (id: string, summary: string, on: "lead" | "event") => ({
    id, leadId: on === "lead" ? leadId : null, clientId: null, eventId: on === "event" ? eventId : null, kind: "call", summary, occurredAt: now, loggedById: null,
    loggedByName: "Ash", followUpDate: null, followUpOpen: false, followUpTaskId: null, createdAt: now,
  });
  mount({ event: withLead("preparation", "closed"), sections: ["details"] }, {
    operations: true,
    communications: [entry("a0000000-0000-4000-8000-0000000000c1", "Asked about parking", "lead"), entry("a0000000-0000-4000-8000-0000000000c2", "Confirmed load-in", "event")],
  });
  const heads = [await screen.findByText("Asked about parking"), screen.getByText("Confirmed load-in")]
    .map((summary) => within(summary.closest("li")!).getByText("Call").closest("p")!.textContent!.replace(/^Call/, ""));
  expect(heads[0]).toBe(heads[1]);
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith("/api/communications?")).map(([url]) => String(url))).toEqual([`/api/communications?eventId=${eventId}`]);
});

it("has the event page's facts, Edit and Open Event on Operations, and no Documents or More", async () => {
  mount({ event: withLead("preparation", "closed"), sections: ["details", "tasks", "timeline", "files", "trucks", "closeout", "inventory", "staff", "beo", "history"] }, { operations: true });
  await glance();
  await waitFor(() => expect(tiles()).toEqual(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]));
  const actions = [...document.querySelectorAll("[data-header-action]")].map((action) => action.getAttribute("data-header-action"));
  expect(actions).toEqual(["events.operations.edit", "events.operations.open-event"]);
  expect(screen.getByRole("link", { name: "Open Event" })).toHaveAttribute("href", `/events/${eventId}`);
  for (const name of ["Notes", "Communication Log", "Tasks", "Timeline"]) expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
  for (const name of ["BEO", "Staffing", "Equipment holds", "Vendor rental requests", "Consumable needs", "Truck log", "Closeout and returns", "History", "Lead", "Salespeople"])
    expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
});

// What Save Changes found missing, as shown under the boxes.
const problems = () => [...document.querySelectorAll(".record-title-error[role=alert], .edit-box__error[role=alert]")].map((line) => line.textContent);

it("says what an empty name or date needs, each under its own box, and starts at the first", async () => {
  const user = userEvent.setup();
  mount({ event: withLead("preparation", "closed"), sections: ["details"] });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  const name = screen.getByRole("textbox", { name: "Event name" });
  expect(name).toHaveFocus();
  await user.clear(name);
  await user.clear(screen.getByLabelText("Date"));
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  expect(problems()).toEqual(["Enter the event's name.", "Choose the event's date."]);
  expect(name).toHaveAttribute("aria-invalid", "true");
  expect(name).toHaveFocus();
  expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toEqual([]);
  // A name answers its own error only.
  await user.type(name, "Autumn gala");
  expect(problems()).toEqual(["Choose the event's date."]);
});

it("Cancel puts the keyboard back on Edit", async () => {
  const user = userEvent.setup();
  mount({ event: withLead("preparation", "closed"), sections: ["details"] });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toHaveFocus());
});

it("shows no Edit on Operations to someone who may not change the event", async () => {
  mount({ event: withLead("preparation", "closed"), sections: ["details"], canEdit: false }, { operations: true });
  await glance();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open Event" })).toBeInTheDocument();
});
