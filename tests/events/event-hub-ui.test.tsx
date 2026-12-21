import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../../src/app/queryClient";
import { EventOperationsPage } from "../../src/features/events/event-operations";
import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, RouterProvider, createMemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { EventDetail } from "../../src/features/events/event-detail";
import type { Client, FlowEvent } from "../../shared/core-records";
import type { EventHub } from "../../shared/event-hub";
import type { HistoryEntry } from "../../shared/audit";

// The event hub screen: it shows only the sections the API lists.
const now = "2026-10-22T09:00:00.000Z";
const eventId = "e0000000-0000-4000-8000-000000000001";
const clientId = "c0000000-0000-4000-8000-000000000001";
const event: FlowEvent = {
  id: eventId,
  title: "Fall gala",
  date: "2026-11-14",
  startTime: "18:00",
  endTime: null,
  startsAt: "2026-11-14T23:00:00.000Z",
  endsAt: null,
  client: { id: clientId, name: "Juniper & Co." },
  pocContactId: "c0000000-0000-4000-8000-0000000000a1",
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
const client = (email: string | null): Client => ({
  id: clientId,
  name: "Juniper & Co.",
  kind: "organization",
  assignedSalespersonId: null,
  notes: "",
  tags: ["corporate"],
  contacts: [
    {
      id: "c0000000-0000-4000-8000-0000000000a1",
      name: "Olivia Bennett",
      role: "primary_poc",
      email,
      phone: email && "202-555-0101",
      notes: "",
    },
  ],
  possibleDuplicateOf: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
});

// The event's history, as the API returns it.
const history: HistoryEntry[] = [
  {
    id: "f0000000-0000-4000-8000-000000000002",
    action: "update",
    actorId: "a0000000-0000-4000-8000-000000000001",
    actorName: "Ash",
    at: "2026-10-23T14:30:00.000Z",
    changes: {
      title: { before: "Gala", after: "Fall gala" },
      status: { before: "inquiry", after: "closed" },
      assignedSalespersonId: {
        before: null,
        after: "a0000000-0000-4000-8000-000000000003",
      },
    },
  },
  {
    id: "f0000000-0000-4000-8000-000000000001",
    action: "create",
    actorId: null,
    actorName: null,
    at: now,
    changes: {},
  },
];

function mountHub(hub: EventHub, operations = false) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (path === `/api/events/${eventId}/hub`) return Response.json(hub);
    if (path === `/api/events/${eventId}/history`) return Response.json(history);
    if (path.startsWith("/api/attachments?")) return Response.json([]);
    if (path.startsWith("/api/communications?")) return Response.json([]);
    if (path === `/api/events/${eventId}/status-history`) return Response.json([]);
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  render(
    <QueryClientProvider client={queryClient}><TestAuth><MemoryRouter initialEntries={[`/events/${eventId}`]}>
      <Routes>
        <Route path="/events/:id" element={operations ? <EventOperationsPage /> : <EventDetail />} />
      </Routes>
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
}

it("loads details and client and omits the relocated files card", async () => {
  mountHub({
    event,
    client: client("olivia@juniper.example"),
    sections: ["details", "client", "files"],
    canEdit: true,
    canChangeStatus: false,
  });
  expect(
    await screen.findByRole("heading", { name: "Fall gala", level: 1 }),
  ).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Event details" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Client" })).toBeInTheDocument();
  expect(screen.getByText("Olivia Bennett (point of contact)")).toBeInTheDocument();
  expect(screen.getByText(/olivia@juniper\.example/)).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Event files" })).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Edit" }).length).toBeGreaterThan(0);
});

it("shows a part-time user only the sections and fields the API allows", async () => {
  mountHub({
    event,
    client: null,
    sections: ["details", "files"],
    canEdit: false,
    canChangeStatus: false,
  });
  expect(
    await screen.findByRole("heading", { name: "Fall gala", level: 1 }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Client" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open client" })).not.toBeInTheDocument();
  expect(screen.queryByText("Olivia Bennett", { exact: false })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
});

it("shows contact details as hidden when the API leaves them out", async () => {
  mountHub({
    event,
    client: client(null),
    sections: ["details", "client", "files"],
    canEdit: true,
    canChangeStatus: false,
  });
  expect(await screen.findByText("Olivia Bennett (point of contact)")).toBeInTheDocument();
  expect(screen.getByText(/Primary POC · Hidden · Hidden/)).toBeInTheDocument();
});

// The status changes in the dropdown under the title, for whoever
// may change it; the Status card is gone.
it("changes the status from the dropdown under the title", async () => {
  const user = userEvent.setup();
  const hub: EventHub = { event, client: null, sections: ["details", "files"], canEdit: true, canChangeStatus: true };
  mountHub(hub);
  const fetched = vi.mocked(fetch);
  const base = fetched.getMockImplementation()!;
  fetched.mockImplementation(async (input, init) => {
    if (String(input) === `/api/events/${eventId}/status` && init?.method === "POST") {
      // A Finished event has the Financials card too.
      hub.event = { ...event, status: "finished" };
      hub.sections = [...hub.sections, "financials"];
      return Response.json(hub.event);
    }
    if (String(input) === `/api/events/${eventId}/financials`)
      return Response.json({ eventId, revenueCents: null, prefill: null, costs: [], canEdit: true });
    return base(input, init);
  });
  const status = await screen.findByRole("combobox", { name: "Event status" });
  expect(status).toHaveAttribute("data-value", "preparation");
  expect(screen.queryByRole("button", { name: "Change status" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Status" })).not.toBeInTheDocument();
  await choose(user, status, "finished");
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Event status" })).toHaveAttribute("data-value", "finished"));
  const post = fetched.mock.calls.find(([url, init]) => String(url) === `/api/events/${eventId}/status` && init?.method === "POST");
  expect(JSON.parse(String(post![1]!.body))).toEqual({ status: "finished", reason: "" });
  // The card the new status brings shows without reopening the page.
  expect(await screen.findByRole("heading", { name: "Financials" })).toBeInTheDocument();
});

it("drops the balance due once a payment covers it, without reopening the page", async () => {
  const hub: EventHub = {
    event: { ...event, status: "finished", balanceDueCents: 350_000 },
    client: null, sections: ["details", "payments"], canEdit: true, canChangeStatus: false,
  };
  const payment = { id: "f0000000-0000-4000-8000-00000000000a", method: "check", amountCents: 350_000, receivedOn: "2026-11-20", reference: "", note: "", recordedBy: null, recordedAt: now };
  const payments = {
    eventId, schedule: [], payments: [payment], totalCents: 350_000, paidCents: 350_000, balanceCents: 0,
    overdueCount: 0, overdueCents: 0, today: "2026-11-20", reminderDays: 3, suggestions: [], canEdit: true,
  };
  mountHub(hub);
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (!String(input).startsWith(`/api/events/${eventId}/payments`)) return base(input, init);
    if ((init?.method ?? "GET") === "GET") return Response.json({ ...payments, payments: [], paidCents: 0, balanceCents: 350_000 });
    hub.event = { ...hub.event, balanceDueCents: 0 };
    return Response.json(payments);
  });
  const user = userEvent.setup();
  expect(await screen.findByText("Balance due $3,500.00")).toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: "Record payment" }));
  const form = within(await screen.findByRole("dialog"));
  await user.type(form.getByLabelText("Amount ($)", { exact: false }), "3500");
  await user.click(form.getByRole("button", { name: "Record payment" }));
  await waitFor(() => expect(screen.queryByText(/Balance due/)).not.toBeInTheDocument());
});

it("shows a plain status pill to everyone else", async () => {
  mountHub({
    event,
    client: null,
    sections: ["details", "files"],
    canEdit: true,
    canChangeStatus: false,
  });
  await screen.findByRole("heading", { name: "Fall gala", level: 1 });
  const heading = document.querySelector(".record-heading-meta")!;
  expect(within(heading as HTMLElement).queryByRole("combobox")).not.toBeInTheDocument();
  expect(within(heading as HTMLElement).getByText("Preparation")).toBeInTheDocument();
});

it("links the client's name to the client's page outside Edit mode", async () => {
  mountHub({
    event,
    client: client("olivia@juniper.example"),
    sections: ["details", "client", "files"],
    canEdit: true,
    canChangeStatus: false,
  });
  // Event details and the Client card.
  for (const title of ["Event details", "Client"]) {
    const card = (await screen.findByRole("heading", { name: title })).closest("section")!;
    expect(within(card).getByRole("link", { name: "Juniper & Co." })).toHaveAttribute("href", `/clients/${clientId}`);
  }
});

it("opens Event details, Notes and Client and folds the other cards", async () => {
  const user = userEvent.setup();
  window.localStorage.clear();
  mountHub({
    event,
    client: client(null),
    sections: ["details", "client", "files", "history"],
    canEdit: true,
    canChangeStatus: false,
  });
  // Notes starts open too, so its empty box says what to do.
  for (const title of ["Event details", "Notes", "Client"])
    expect(await screen.findByRole("button", { name: `Fold ${title}` })).toHaveAttribute("aria-expanded", "true");
  expect(await screen.findByRole("button", { name: "Unfold Venue" })).toHaveAttribute("aria-expanded", "false");
  await user.click(screen.getByRole("button", { name: "Unfold Venue" }));
  expect(screen.getByRole("button", { name: "Fold Venue" })).toHaveAttribute("aria-expanded", "true");
});

it("loads the history section from the API", async () => {
  window.localStorage.clear();
  mountHub({
    event,
    client: null,
    sections: ["details", "files", "history"],
    canEdit: false,
    canChangeStatus: false,
  }, true);
  // The History card starts folded.
  await userEvent.setup().click(await screen.findByRole("button", { name: "Unfold History" }));
  const changes = await screen.findByRole("list", { name: "Event history" });
  expect(changes).toHaveTextContent("Changed");
  expect(changes).toHaveTextContent("Ash · Oct 23, 2026, 10:30 AM");
  expect(changes).toHaveTextContent("Title: Gala → Fall gala");
  expect(changes).toHaveTextContent("Status: Inquiry → Closed");
  // Ids mean nothing on screen: the change is named without them.
  expect(changes).toHaveTextContent("Salesperson changed");
  expect(changes).not.toHaveTextContent("a0000000");
  expect(changes).toHaveTextContent("Created");
  expect(changes).toHaveTextContent("Flowbase");
});

it("leaves out the history section when the API doesn't list it", async () => {
  mountHub({
    event,
    client: null,
    sections: ["details", "files"],
    canEdit: false,
    canChangeStatus: false,
  });
  expect(
    await screen.findByRole("heading", { name: "Fall gala", level: 1 }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "History" })).not.toBeInTheDocument();
});

// Edit turns the event's own fields into inputs in place, in their
// cards, with one Save / Cancel; Status and calculated values stay text.
// A data router: the page guards leaving with unsaved edits (useBlocker).
function mountHubForEdit(hub: EventHub, saved: unknown[] = []) {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/events/${eventId}/hub`) return Response.json(hub);
    if (path === `/api/events/${eventId}` && init?.method === "PUT") {
      saved.push(JSON.parse(String(init.body)));
      return Response.json({ ...hub.event, ...(JSON.parse(String(init.body)) as object), updatedAt: "2026-10-22T10:00:00.000Z" });
    }
    if (path.startsWith("/api/clients?")) return Response.json([hub.client]);
    if (path.startsWith("/api/venues")) return Response.json([]);
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    if (path.startsWith("/api/settings")) return Response.json({}, { status: 404 });
    if (path.startsWith("/api/attachments?")) return Response.json([]);
    if (path.startsWith("/api/communications?")) return Response.json([]);
    if (path === `/api/events/${eventId}/status-history`) return Response.json([]);
    return Response.json([]);
  });
  const router = createMemoryRouter([{ path: "/events/:id", element: <EventDetail /> }], { initialEntries: [`/events/${eventId}`] });
  render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
}

// One Edit for the page, left of Documents: it turns the name, the
// line under it, Event details and Notes into one form; no card has its own.
it("edits the name, the header line, Event details and Notes from the page's one Edit", async () => {
  const user = userEvent.setup();
  const saved: unknown[] = [];
  mountHubForEdit({
    event: { ...event, planningStaleAt: now, eventNotes: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Van at 3" }] }] } },
    client: client("olivia@juniper.example"),
    sections: ["details", "client"],
    canEdit: true,
    canChangeStatus: false,
  }, saved);
  await screen.findByRole("heading", { name: "Fall gala", level: 1 });
  // One Edit, in the header, before Documents; no card has its own.
  const edit = screen.getByRole("button", { name: "Edit" });
  expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
  expect(edit.closest("[data-page-header]")).not.toBeNull();
  const actions = [...document.querySelectorAll("[data-header-action]")].map((action) => action.getAttribute("data-header-action"));
  expect(actions.indexOf("events.detail.edit")).toBeLessThan(actions.indexOf("events.docs.menu"));
  for (const title of ["Event details", "Notes", "Client"])
    expect(within(screen.getByRole("heading", { name: title }).closest("section")!).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  // The line under the name, and "Not set" for an empty field.
  const basics = screen.getByRole("list", { name: "Event basics" });
  expect(basics).toHaveTextContent("6:00 PM");
  expect(basics).toHaveTextContent("100 Garden Way");
  expect(basics).toHaveTextContent("120 guests");
  const details = screen.getByRole("heading", { name: "Event details" }).closest("section")!;
  expect(within(details).getAllByText("Not set").length).toBeGreaterThan(0);
  expect(within(details).getByText("Olivia Bennett")).toBeInTheDocument();

  await user.click(edit);
  // No drawer: the inputs are on the page.
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Event name" })).toHaveValue("Fall gala");
  expect(screen.getByLabelText("Date")).toHaveValue("2026-11-14");
  // Hour and minute boxes with AM/PM.
  const start = screen.getByRole("group", { name: "Start time" });
  expect(within(start).getByRole("combobox", { name: "Start time hour" })).toHaveValue("6");
  expect(within(start).getByRole("combobox", { name: "Start time minute" })).toHaveValue("00");
  expect(within(start).getByRole("button", { name: "PM" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("combobox", { name: "Address" })).toHaveValue("100 Garden Way");
  expect(screen.getByRole("spinbutton", { name: "Guests" })).toHaveValue(120);
  // Event details: client, point of contact and the rest as inputs.
  expect(within(details).getByRole("combobox", { name: "Client" })).toBeInTheDocument();
  expect(within(details).getByRole("combobox", { name: "Point of contact" })).toBeInTheDocument();
  expect(within(details).getByRole("combobox", { name: "Dress code" })).toBeInTheDocument();
  // Notes edits with the page too (rich text).
  expect(screen.getByRole("textbox", { name: "Event notes" })).toBeInTheDocument();
  // Status stays in the header; other cards remain read-only.
  expect(document.querySelector(".record-heading-meta")).toHaveTextContent("Preparation");
  expect(screen.queryByText("Planning outputs")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();

  // Cancel puts the page back as it was, without saving.
  await user.clear(screen.getByRole("textbox", { name: "Event name" }));
  await user.type(screen.getByRole("textbox", { name: "Event name" }), "Winter gala");
  await user.clear(screen.getByRole("combobox", { name: "Address" }));
  await user.type(screen.getByRole("combobox", { name: "Address" }), "1 Elm St");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  // Asked in the app's dialog.
  await user.click(within(await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" })).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("combobox", { name: "Address" })).not.toBeInTheDocument());
  expect(screen.getByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
  expect(screen.getAllByText(/100 Garden Way/).length).toBeGreaterThan(0);
  expect(saved).toEqual([]);

  // One Save changes sends the name and the header line with the version it loaded.
  await user.click(screen.getByRole("button", { name: "Edit" }));
  await user.clear(screen.getByRole("textbox", { name: "Event name" }));
  await user.type(screen.getByRole("textbox", { name: "Event name" }), "Winter gala");
  await user.clear(screen.getByRole("spinbutton", { name: "Guests" }));
  await user.type(screen.getByRole("spinbutton", { name: "Guests" }), "150");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toMatchObject({ guestCount: 150, title: "Winter gala", address: "100 Garden Way", updatedAt: now });
  expect(saved[0]).not.toHaveProperty("areas");
});

it("offers no Edit to a user the API says can't edit", async () => {
  mountHubForEdit({ event, client: client("olivia@juniper.example"), sections: ["details"], canEdit: false, canChangeStatus: false });
  expect(await screen.findByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument();
});
