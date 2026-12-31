import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../../src/app/queryClient";
import { EventOperationsPage } from "../../src/features/events/event-operations";
import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, RouterProvider, createMemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { EventDetail } from "../../src/features/events/event-detail";
import type { Client, FlowEvent } from "../../shared/core-records";
import type { EventHub } from "../../shared/event-hub";
import type { EventActivity } from "../../shared/event-activity";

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
const history: EventActivity[] = [
  {
    id: "f0000000-0000-4000-8000-000000000002", kind: "details", record: "event", action: "update", automatic: false,
    actorId: "a0000000-0000-4000-8000-000000000001", actorName: "Ash", at: "2026-10-23T14:30:00.000Z",
    subject: "", amountCents: null, reason: "",
    changes: { title: { before: "Gala", after: "Fall gala" }, productionLeadId: { before: null, after: "a0000000-0000-4000-8000-000000000003" } },
  },
  {
    id: "f0000000-0000-4000-8000-000000000001", kind: "details", record: "event", action: "create", automatic: true,
    actorId: null, actorName: null, at: now, subject: "", amountCents: null, reason: "", changes: {},
  },
];

function mountHub(hub: EventHub, operations = false, search = "") {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (path === `/api/events/${eventId}/hub`) return Response.json(hub);
    if (path === `/api/events/${eventId}/activity?filter=all`) return Response.json(history);
    if (path === `/api/clients/${clientId}` && hub.client) return Response.json(hub.client);
    if (path.startsWith("/api/attachments?")) return Response.json([]);
    if (path.startsWith("/api/communications?")) return Response.json([]);
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  render(
    <QueryClientProvider client={queryClient}><TestAuth><MemoryRouter initialEntries={[`/events/${eventId}${search}`]}>
      <Routes>
        <Route path="/events/:id" element={operations ? <EventOperationsPage /> : <EventDetail />} />
      </Routes>
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
}

const glance = async () => within(await screen.findByRole("region", { name: "At a Glance" }));

it("shows the client with how to reach them at a glance, and no card for the event's other facts", async () => {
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
  const facts = await glance();
  expect(facts.getByRole("link", { name: "Juniper & Co." })).toHaveAttribute("href", `/clients/${clientId}`);
  expect(await facts.findByRole("link", { name: "olivia@juniper.example" })).toHaveAttribute("href", "mailto:olivia@juniper.example");
  expect(facts.getByText("6:00 PM")).toBeInTheDocument();
  expect(facts.getByText("100 Garden Way")).toBeInTheDocument();
  for (const name of ["Event Details", "Client", "Venue", "Event Files"])
    expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
  expect(screen.queryByText("120 guests")).not.toBeInTheDocument();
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

it("leaves out contact details the API leaves out", async () => {
  mountHub({
    event,
    client: client(null),
    sections: ["details", "client", "files"],
    canEdit: true,
    canChangeStatus: false,
  });
  const facts = await glance();
  expect(facts.getByRole("link", { name: "Juniper & Co." })).toBeInTheDocument();
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === `/api/clients/${clientId}`)).toBe(true));
  expect(facts.queryByRole("link", { name: /@|555/ })).not.toBeInTheDocument();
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
      return Response.json({ eventId, revenueCents: null, prefill: null, costs: [], costsComplete: false, canEdit: true });
    return base(input, init);
  });
  const status = await screen.findByRole("combobox", { name: "Event Status" });
  expect(status).toHaveAttribute("data-value", "preparation");
  expect(screen.queryByRole("button", { name: "Change Status" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Status" })).not.toBeInTheDocument();
  await choose(user, status, "finished");
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Event Status" })).toHaveAttribute("data-value", "finished"));
  const post = fetched.mock.calls.find(([url, init]) => String(url) === `/api/events/${eventId}/status` && init?.method === "POST");
  expect(JSON.parse(String(post![1]!.body))).toEqual({ status: "finished", reason: "" });
  // What the new status brings to the Financials card shows without reopening the page.
  expect(await screen.findByRole("heading", { name: "Revenue" })).toBeInTheDocument();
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
  expect(await screen.findByText("Balance Due $3,500.00")).toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: "Record Payment" }));
  const form = within(await screen.findByRole("dialog"));
  await user.type(form.getByLabelText("Amount ($)", { exact: false }), "3500");
  await user.click(form.getByRole("button", { name: "Record Payment" }));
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
  expect(within(heading as HTMLElement).getByText("Confirmed")).toBeInTheDocument();
});

it("has Edit, Operations and More in the header, and Cards, Invoice and Archive in More", async () => {
  const user = userEvent.setup();
  mountHub({ event, client: client(null), sections: ["details"], canEdit: true, canChangeStatus: false });
  const base = vi.mocked(fetch).getMockImplementation()!;
  const none = { allowed: false, url: null, external: false };
  vi.mocked(fetch).mockImplementation(async (input, init) => String(input) === `/api/events/${eventId}/docs`
    ? Response.json({ proposal: none, contract: none, payment: none, beo: none, invoice: { allowed: true, url: "/sales/invoices/i1", external: false, version: "INV-1", at: now } })
    : String(input) === `/api/events/${eventId}/cards` ? Response.json({ choices: {}, hidden: [], tabs: [], canEdit: true })
    : base(input, init));
  await screen.findByRole("heading", { name: "Fall gala", level: 1 });
  const actions = [...document.querySelectorAll("[data-header-action]")].map((action) => action.getAttribute("data-header-action"));
  expect(actions).toEqual(["events.detail.edit", "events.detail.operations", "record-header.more"]);
  expect(screen.getByRole("link", { name: "Operations" })).toHaveAttribute("href", `/events/${eventId}/operations`);
  expect(screen.queryByRole("combobox", { name: "Documents" })).not.toBeInTheDocument();
  await waitFor(async () => {
    await user.click(screen.getByRole("combobox", { name: "More" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Cards", "Email", "Invoice", "Show on Marketing", "Archive"]);
  });
});

it("opens History from More with the changes grouped by day, narrowed by part", async () => {
  const user = userEvent.setup();
  mountHub({ event, client: null, sections: ["details", "history"], canEdit: false, canChangeStatus: false });
  await user.click(await screen.findByRole("combobox", { name: "More" }));
  await user.click(await screen.findByRole("option", { name: "History" }));
  const dialog = await screen.findByRole("dialog", { name: "History" });
  expect(await within(dialog).findByRole("heading", { name: "Fri, Oct 23, 2026" })).toBeInTheDocument();
  const rows = within(dialog).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent("Ash changed Name from Gala to Fall gala, changed Production Lead");
  // Ids mean nothing on screen: the change is named without them.
  expect(dialog).not.toHaveTextContent("a0000000");
  expect(rows[1]).toHaveTextContent("Ace CRM created the event · Automatic");
  await user.click(within(dialog).getByRole("radio", { name: "Staffing" }));
  expect(await within(dialog).findByText("No changes recorded yet.")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByRole("combobox", { name: "More" })).toHaveFocus();
});

it("shows the event on Marketing and hides it again from More, saved on its own", async () => {
  const user = userEvent.setup();
  const hub = { event: { ...event, marketing: false }, client: null, sections: ["details"], canEdit: true, canChangeStatus: false } satisfies EventHub;
  mountHub(hub);
  const base = vi.mocked(fetch).getMockImplementation()!;
  const asked: { marketing: boolean }[] = [];
  const saved = () => ({ ...hub.event, ...asked.at(-1), updatedAt: "2026-10-22T10:00:00.000Z" });
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    // The page may load again after a save, and then has what was saved.
    if (String(input) === `/api/events/${eventId}/hub` && asked.length) return Response.json({ ...hub, event: saved() });
    if (String(input) !== `/api/events/${eventId}/marketing`) return base(input, init);
    asked.push(JSON.parse(String(init?.body)) as { marketing: boolean });
    return Response.json(saved());
  });
  await user.click(await screen.findByRole("combobox", { name: "More" }));
  await user.click(await screen.findByRole("option", { name: "Show on Marketing" }));
  await waitFor(() => expect(asked).toEqual([{ marketing: true }]));
  await user.click(screen.getByRole("combobox", { name: "More" }));
  await user.click(await screen.findByRole("option", { name: "Hide From Marketing" }));
  await waitFor(() => expect(asked).toEqual([{ marketing: true }, { marketing: false }]));
});

it.each([
  ["someone who can't edit the event", event, false],
  ["an archived event", { ...event, archivedAt: now }, true],
])("has no Marketing item for %s", async (_, shown, canEdit) => {
  mountHub({ event: shown, client: null, sections: ["details"], canEdit, canChangeStatus: false });
  await userEvent.setup().click(await screen.findByRole("combobox", { name: "More" }));
  expect(await screen.findByRole("option", { name: "Email" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /Marketing/ })).not.toBeInTheDocument();
});

it("opens History from ?tab=history only when the API lists it", async () => {
  const mounted = (sections: EventHub["sections"]) => mountHub({ event, client: null, sections, canEdit: false, canChangeStatus: false }, false, "?tab=history");
  mounted(["details", "files"]);
  expect(await screen.findByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/activity"))).toBe(false);
  cleanup();
  queryClient.clear();
  mounted(["details", "history"]);
  expect(await screen.findByRole("dialog", { name: "History" })).toBeInTheDocument();
});

it("leaves History out of More when the API doesn't list it", async () => {
  mountHub({ event, client: null, sections: ["details", "files"], canEdit: false, canChangeStatus: false });
  expect(await screen.findByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("combobox", { name: "More" }));
  expect(await screen.findByRole("option", { name: "Email" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "History" })).not.toBeInTheDocument();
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
    return Response.json([]);
  });
  const router = createMemoryRouter([{ path: "/events/:id", element: <EventDetail /> }], { initialEntries: [`/events/${eventId}`] });
  render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
}

// One Edit for the page: it turns the name and the Client, Date and Venue of At a
// glance into boxes; no card has its own. Notes aren't part of it: their card
// saves by itself. A value the page doesn't show goes back as it was.
it("edits the name, client, date and venue from the page's one Edit, and keeps every value it doesn't show", async () => {
  const user = userEvent.setup();
  const saved: unknown[] = [];
  mountHubForEdit({
    event: { ...event, servingsCount: 90, dressCode: "Black tie", arrivalTime: "15:00", timeNote: "Doors at 5", paymentMethod: "ach", planningStaleAt: now, eventNotes: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Van at 3" }] }] } },
    client: client("olivia@juniper.example"),
    sections: ["details", "client"],
    canEdit: true,
    canChangeStatus: false,
  }, saved);
  await screen.findByRole("heading", { name: "Fall gala", level: 1 });
  // One Edit, in the header; no card has its own.
  const edit = screen.getByRole("button", { name: "Edit" });
  expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
  expect(edit.closest("[data-page-header]")).not.toBeNull();

  await user.click(edit);
  // No drawer: the inputs are on the page.
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Fall gala");
  expect(screen.getByLabelText("Date")).toHaveValue("2026-11-14");
  // Hour and minute boxes with AM/PM.
  const start = screen.getByRole("group", { name: "Start Time" });
  expect(within(start).getByRole("combobox", { name: "Start Time Hour" })).toHaveValue("6");
  expect(within(start).getByRole("combobox", { name: "Start Time Minute" })).toHaveValue("00");
  expect(within(start).getByRole("button", { name: "PM" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("combobox", { name: "Address" })).toHaveValue("100 Garden Way");
  const facts = within(screen.getByRole("region", { name: "At a Glance" }));
  expect(facts.getByRole("combobox", { name: "Client Record or Name" })).toBeInTheDocument();
  expect(facts.getByRole("combobox", { name: "Point of Contact" })).toBeInTheDocument();
  expect(facts.getByRole("combobox", { name: "Venue Record or Name" })).toBeInTheDocument();
  // The facts the page doesn't show have no box in Edit either.
  for (const name of ["Event Type", "Service Type", "Food Service Style", "Servings", "Arrival At Venue", "Dress Code", "Areas, one per line", "Production Lead", "Assistants", "Guests", "Time Note", "Salespeople", "Show on Marketing › Events"])
    expect(screen.queryByLabelText(name)).not.toBeInTheDocument();
  // Status stays in the header; other cards remain read-only.
  expect(document.querySelector(".record-heading-meta")).toHaveTextContent("Confirmed");
  expect(screen.queryByText("Planning outputs")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();

  // Cancel puts the page back as it was, without saving.
  await user.clear(screen.getByRole("textbox", { name: "Event Name" }));
  await user.type(screen.getByRole("textbox", { name: "Event Name" }), "Winter gala");
  await user.clear(screen.getByRole("combobox", { name: "Address" }));
  await user.type(screen.getByRole("combobox", { name: "Address" }), "1 Elm St");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  // Asked in the app's dialog.
  await user.click(within(await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" })).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("combobox", { name: "Address" })).not.toBeInTheDocument());
  expect(screen.getByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
  expect(screen.getAllByText(/100 Garden Way/).length).toBeGreaterThan(0);
  expect(saved).toEqual([]);

  // One Save Changes sends the name and everything else with the version it loaded.
  await user.click(screen.getByRole("button", { name: "Edit" }));
  await user.clear(screen.getByRole("textbox", { name: "Event Name" }));
  await user.type(screen.getByRole("textbox", { name: "Event Name" }), "Winter gala");
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toMatchObject({
    title: "Winter gala", address: "100 Garden Way", updatedAt: now, clientId, pocContactId: event.pocContactId,
    guestCount: 120, servingsCount: 90, dressCode: "Black tie", arrivalTime: "15:00", timeNote: "Doors at 5", eventType: "Gala",
  });
  // The Financials card and More save them on their own.
  for (const own of ["paymentMethod", "marketing"]) expect(saved[0]).not.toHaveProperty(own);
  expect(saved[0]).not.toHaveProperty("areas");
  expect(saved[0]).not.toHaveProperty("eventNotes");
});

it("offers no Edit to a user the API says can't edit", async () => {
  mountHubForEdit({ event, client: client("olivia@juniper.example"), sections: ["details"], canEdit: false, canChangeStatus: false });
  expect(await screen.findByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument();
});
