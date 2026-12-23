import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { EventHub } from "../../shared/event-hub";
import { queryClient } from "../../src/app/queryClient";
import { EventDetail } from "../../src/features/events/event-detail";
import { EventOperationsPage } from "../../src/features/events/event-operations";
import { ToastHost } from "../../src/components/shared/toast";
import { TestAuth } from "../auth-provider";
import { choose, optionTexts } from "../dropdown-helpers";

// An event and its lead on the event page: one read-only Lead card, the lead's
// proposals read-only, and one status picker, the same four on every event.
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
  id: proposalId, leadId, eventId, clientId: null, title: "Gala proposal", notes: "", stage: "negotiation", lostReason: "", active: true,
  currentVersion: null, assignedSalesperson: null, approvalStatus: null, unfinished: false, canDelete: true, createdAt: now, updatedAt: now,
};

function mount(hub: Pick<EventHub, "event"> & Partial<EventHub>, { operations = false, communications = [] as unknown[] } = {}) {
  const full: EventHub = { client: null, sections: ["details", "proposal"], canEdit: true, canChangeStatus: true, ...hub };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/events/${eventId}/hub`) return Response.json(full);
    if (path === `/api/events/${eventId}/status` && init?.method === "POST") {
      full.event = { ...full.event, status: (JSON.parse(String(init.body)) as Pick<FlowEvent, "status">).status };
      return Response.json(full.event);
    }
    if (path === `/api/events/${eventId}`) return Response.json(full.event);
    if (path === `/api/proposals?eventId=${eventId}`) return Response.json(full.event.leadId ? [proposal] : []);
    if (path.startsWith("/api/communications?")) return Response.json(communications);
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  render(
    <QueryClientProvider client={queryClient}><TestAuth><MemoryRouter initialEntries={[`/events/${eventId}`]}>
      <Routes><Route path="/events/:id" element={operations ? <EventOperationsPage /> : <EventDetail />} /></Routes>
      <ToastHost />
    </MemoryRouter></TestAuth></QueryClientProvider>,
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

it("shows one Lead card with Open lead on an event made from a lead, and none of the lead's own cards", async () => {
  mount({ event: withLead("preparation", "closed") });
  const card = (await screen.findByRole("heading", { name: "Lead" })).closest("section")!;
  expect(within(card).getByText("Closed")).toBeInTheDocument();
  expect(within(card).getByText(/Maya Ortiz · maya@example\.com/)).toBeInTheDocument();
  expect(within(card).getByText("Bark")).toBeInTheDocument();
  expect(within(card).getByRole("link", { name: "Open lead" })).toHaveAttribute("href", `/leads/${leadId}`);
  for (const name of ["Inquiry", "Contact", "Source", "Lead contact", "Lead source", "Possible duplicates"])
    expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
  // The lead's proposal, read-only: it opens from the lead.
  const proposals = (await screen.findByRole("heading", { name: "Proposals" })).closest("section")!;
  expect(await within(proposals).findByText("Gala proposal")).toBeInTheDocument();
  expect(within(proposals).getByRole("link", { name: "Open proposal" })).toHaveAttribute("href", `/leads/${leadId}/proposal`);
  for (const name of ["New proposal", "Delete", "Make active"])
    expect(within(proposals).queryByRole("button", { name: new RegExp(name) })).not.toBeInTheDocument();
  expect(within(proposals).queryByRole("link", { name: /New from template/ })).not.toBeInTheDocument();
});

it("shows no Lead card and no Proposals card on an event made without a lead", async () => {
  mount({ event });
  expect(await screen.findByRole("heading", { name: "Event details" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Lead" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Proposals" })).not.toBeInTheDocument();
});

it("moves a Pending event with a lead to Confirmed without asking anything", async () => {
  const user = userEvent.setup();
  mount({ event: withLead("pending", "closing") });
  const status = await statusPicker();
  await choose(user, status, "preparation");
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Event status" })).toHaveAttribute("data-value", "preparation"));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  const post = vi.mocked(fetch).mock.calls.find(([url, init]) => String(url) === `/api/events/${eventId}/status` && init?.method === "POST");
  expect(JSON.parse(String(post![1]!.body))).toEqual({ status: "preparation", reason: "" });
});

it("says why an event with a lead is Canceled, with Open lead and the picker, on both of its pages", async () => {
  for (const operations of [false, true]) {
    mount({ event: withLead("canceled", "lost") }, { operations });
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent("Its lead moved back or was lost");
    expect(within(note).getByRole("link", { name: "Open lead" })).toHaveAttribute("href", `/leads/${leadId}`);
    expect(screen.getByRole("combobox", { name: "Event status" })).toHaveAttribute("data-value", "canceled");
    document.body.innerHTML = "";
    queryClient.clear();
  }
});

it("shows no Lead card on an internal event for the lead it once had", async () => {
  mount({ event: { ...withLead("preparation", "closed"), internal: true, eventType: "Internal" }, sections: ["details"] });
  await statusPicker();
  expect(screen.queryByRole("heading", { name: "Lead" })).not.toBeInTheDocument();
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
  expect(within(toast.closest("[role='status']") as HTMLElement).getByRole("link", { name: "Open" })).toHaveAttribute("href", `/leads/${leadId}`);
});

it("has no lead cards and no Edit on Operations, and marks the lead's conversations On lead", async () => {
  const user = userEvent.setup();
  const entry = (id: string, summary: string, fromLead: boolean) => ({
    id, leadId: fromLead ? leadId : null, clientId: null, eventId: fromLead ? null : eventId, kind: "call", summary, occurredAt: now, loggedById: null,
    loggedByName: "Ash", followUpDate: null, followUpOpen: false, followUpTaskId: null, fromLead, createdAt: now,
  });
  mount({ event: withLead("preparation", "closed"), sections: ["details"] }, {
    operations: true,
    communications: [entry("a0000000-0000-4000-8000-0000000000c1", "Asked about parking", true), entry("a0000000-0000-4000-8000-0000000000c2", "Confirmed load-in", false)],
  });
  await user.click(await screen.findByRole("button", { name: "Unfold Communication log" }));
  const fromLead = (await screen.findByText("Asked about parking")).closest("li")!;
  expect(within(fromLead).getByText("On lead")).toBeInTheDocument();
  expect(within(screen.getByText("Confirmed load-in").closest("li")!).queryByText("On lead")).not.toBeInTheDocument();
  for (const name of ["Lead", "Lead contact", "Lead source", "Lead notes", "Salespeople", "Possible duplicates"])
    expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
});
