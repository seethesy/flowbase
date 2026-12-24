import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { Client, FlowEvent, Venue } from "../../shared/core-records";
import type { EventHub } from "../../shared/event-hub";
import { layoutDocSchema, type SavedLayout } from "../../shared/layout";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { queryClient } from "../../src/app/queryClient";
import { listNames } from "../../src/components/shared/page-edit";
import { typedOver, withVenue, withVenueName } from "../../src/features/common/record-boxes";
import { EventDetail } from "../../src/features/events/event-detail";
import { afterCardSave, editDraftOf, leadContactOf, type OpenEdit } from "../../src/features/events/event-edit";
import { EventOperationsPage } from "../../src/features/events/event-operations";
import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";

// The boxes of the Client, Date and Venue fields while an event's page or its
// Operations page is in Edit, and what Save Changes sends.
const now = "2026-10-22T09:00:00.000Z";
const later = "2026-10-22T10:00:00.000Z";
const eventId = "e0000000-0000-4000-8000-000000000001";
const leadId = "b0000000-0000-4000-8000-000000000001";
const clientId = "c0000000-0000-4000-8000-000000000001";
const contactId = "c0000000-0000-4000-8000-0000000000a1";
const event: FlowEvent = {
  id: eventId, title: "Fall gala", date: "2026-11-14", startTime: "18:00", endTime: null,
  startsAt: "2026-11-14T23:00:00.000Z", endsAt: null, client: null, pocContactId: null, venue: null, address: "100 Garden Way", areas: [],
  eventType: "Gala", serviceType: "", foodServiceStyle: "", guestCount: 120, servingsCount: null, assignedSalespersonId: null,
  productionLeadId: null, assistantLeadIds: [], dressCode: "", arrivalTime: null, eventNotes: null, status: "preparation",
  bookedAt: now, planningStaleAt: null, archivedAt: null, createdAt: now, updatedAt: now, leadId,
  lead: { id: leadId, name: "Fall gala", status: "closed", contactName: "Maya Ortiz", email: "maya@example.com", phone: "2025550142", source: "Bark", receivedAt: now },
};
const client: Client = {
  id: clientId, name: "Juniper & Co.", kind: "organization", assignedSalespersonId: null, notes: "", tags: [],
  contacts: [{ id: contactId, name: "Olivia Bennett", role: "primary_poc", email: "olivia@juniper.example", phone: "2025550101", notes: "" }],
  possibleDuplicateOf: null, archivedAt: null, createdAt: now, updatedAt: now,
};
const withClient: FlowEvent = { ...event, client: { id: clientId, name: client.name }, pocContactId: contactId };

type Saves = { asked: Record<string, unknown>[]; answer?: (body: Record<string, unknown>) => Response };
function mount(hub: Partial<EventHub> & { event: FlowEvent }, { operations = false, saves = { asked: [] }, current = hub.event, role = "admin", layout = null }: { operations?: boolean; saves?: Saves; current?: FlowEvent; role?: Role; layout?: SavedLayout } = {}) {
  const full: EventHub = { client: null, sections: ["details", "kitchen_menu", "staff", "tasks", "timeline", "files"], canEdit: true, canChangeStatus: true, leadAccess: "change", ...hub };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/events/${eventId}/hub`) return Response.json(full);
    if (path === `/api/events/${eventId}` && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      saves.asked.push(body);
      return saves.answer?.(body) ?? Response.json({ ...full.event, title: body.title, updatedAt: later });
    }
    if (path === `/api/events/${eventId}`) return Response.json(current);
    if (path.startsWith(`/api/events/${eventId}?fields=`)) return Response.json({ id: eventId, salespeople: [], assignedSalespersonId: null });
    if (path === `/api/clients/${clientId}`) return Response.json(client);
    if (path.startsWith("/api/clients?")) return Response.json([client]);
    if (path === `/api/events/${eventId}/cards`) return Response.json({ choices: {}, hidden: [], tabs: [], canEdit: true });
    if (path.startsWith("/api/layout/")) return Response.json(layout);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  const router = createMemoryRouter([{ path: "/events/:id", element: operations ? <EventOperationsPage /> : <EventDetail /> }], { initialEntries: [`/events/${eventId}`] });
  render(<QueryClientProvider client={queryClient}><TestAuth role={role}><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
  return saves;
}
const boxes = (key: string) => [...document.querySelectorAll(`[data-glance="${key}"] .edit-box__label`)].map((label) => label.textContent);
const tile = (key: string) => within(document.querySelector<HTMLElement>(`[data-glance="${key}"]`)!);
const startEdit = async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  return user;
};
const retype = async (user: ReturnType<typeof userEvent.setup>, label: string, value: string) => {
  await user.clear(screen.getByLabelText(label));
  await user.type(screen.getByLabelText(label), value);
};
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Save Changes" }));

// The event page with At a glance over an Admin's card of one field.
const withFieldCard = (field: string): SavedLayout => {
  const row = (height: number) => ({ height, cols: [10000], merges: [], stacks: [] });
  return {
    pageKey: "events.detail", updatedAt: now, updatedBy: null,
    layout: layoutDocSchema.parse({
      version: 5, tables: {}, fieldBoxes: {}, grid: { rows: [row(1500), row(3000)] },
      blocks: [
        { kind: "builtin", id: "at-a-glance", x: 0, y: 0, w: 1, h: 1 },
        { kind: "card", id: "card-1", x: 0, y: 1, w: 1, h: 1, card: {
          title: "People", source: { type: "record" }, limit: 1, filters: [],
          display: { type: "boxes", grid: { rows: [row(600)] }, boxes: [{ id: "field-1", kind: "field", field, x: 0, y: 0, w: 1, h: 1 }] },
        } },
      ],
    }),
  };
};

afterEach(() => setPolicyMatrix(null));

it.each(["salespeople", "assignedSalespersonId"])("an Admin's card of the event's %s has the salespeople picker in Edit", async (field) => {
  mount({ event: withClient, client }, { layout: withFieldCard(field) });
  await startEdit();
  const card = document.querySelector<HTMLElement>('[data-card-id="card-1"]')!;
  expect(await within(card).findByRole("combobox", { name: "Salespeople" })).toBeInTheDocument();
});

it("a salesperson's Edit leaves the event's salespeople as they are", async () => {
  mount({ event: withClient, client }, { layout: withFieldCard("salespeople"), role: "salesperson" });
  await startEdit();
  const card = document.querySelector<HTMLElement>('[data-card-id="card-1"]')!;
  expect(card).toHaveTextContent("Salespeople");
  expect(within(card).queryByRole("combobox")).toBeNull();
});

describe.each([["the event page", false], ["Operations", true]])("Edit on %s", (_, operations) => {
  it("boxes the name, client, date and venue, and leaves the lead, the proposal and the BEO", async () => {
    mount({ event: withClient, client }, { operations });
    await startEdit();
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Fall gala");
    await waitFor(() => expect(boxes("client")).toEqual(["Client Record or Name", "Point of Contact", "Phone", "Email"]));
    expect(boxes("date")).toEqual(["Date", "Start", "End"]);
    expect(boxes("venue")).toEqual(["Venue Record or Name", "Address"]);
    for (const key of ["lead", "proposal", "beo"]) expect(boxes(key)).toEqual([]);
    expect(tile("lead").getByRole("link", { name: "Fall gala" })).toBeInTheDocument();
    expect(tile("lead").getByText("Opens the lead")).toBeInTheDocument();
    expect(tile("proposal").getByText("Set on the lead")).toBeInTheDocument();
    // Cancel and Save Changes are the header's only buttons.
    expect([...document.querySelectorAll(".page-header-right button, .page-header-right a")].map((button) => button.textContent)).toEqual(["Cancel", "Save Changes"]);
    expect(document.querySelector(".page-edit-note")).toHaveTextContent(operations
      ? "Notes, the Communication Log, Tasks, Timeline, and Content and Files save on their own, as always."
      : "Notes, Guest Restrictions, Menu, Staffing and Financials save on their own, as always.");
  });
});

it("has no client boxes on an internal event", async () => {
  mount({ event: { ...event, internal: true, eventType: "Internal", lead: null, leadId: null }, leadAccess: undefined });
  await startEdit();
  expect([...document.querySelectorAll(".edit-box__label")].map((label) => label.textContent)).toEqual(["Date", "Start", "End", "Venue Record or Name", "Address"]);
});

it("saves a phone typed with no client record on the lead", async () => {
  const saves = mount({ event });
  const user = await startEdit();
  expect(boxes("client")).toEqual(["Client Record or Name", "Phone", "Email"]);
  expect(screen.getByRole("combobox", { name: "Client Record or Name" })).toHaveTextContent("Maya Ortiz");
  expect(screen.queryByText("Saved to the client's record")).not.toBeInTheDocument();
  await retype(user, "Phone", "2025550199");
  await save(user);
  await waitFor(() => expect(saves.asked).toHaveLength(1));
  expect(saves.asked[0]).toMatchObject({ clientId: null, leadContact: { phone: "2025550199", was: { phone: "2025550142" } } });
  expect(saves.asked[0]).not.toHaveProperty("clientContact");
});

it("takes the name of someone with no client record", async () => {
  const saves = mount({ event });
  const user = await startEdit();
  await user.click(screen.getByRole("combobox", { name: "Client Record or Name" }));
  await user.type(await screen.findByRole("searchbox"), "Sam Rivera");
  await user.click(await screen.findByRole("option", { name: "Use “Sam Rivera”" }));
  expect(screen.getByRole("combobox", { name: "Client Record or Name" })).toHaveTextContent("Sam Rivera");
  await save(user);
  await waitFor(() => expect(saves.asked).toHaveLength(1));
  expect(saves.asked[0]).toMatchObject({ clientId: null, leadContact: { name: "Sam Rivera", was: { name: "Maya Ortiz" } } });
});

it("takes a client record only on an event with no lead", async () => {
  mount({ event: { ...event, lead: null, leadId: null }, leadAccess: undefined });
  const user = await startEdit();
  expect(boxes("client")).toEqual(["Client Record or Name"]);
  await user.click(screen.getByRole("combobox", { name: "Client Record or Name" }));
  await user.type(await screen.findByRole("searchbox"), "Sam Rivera");
  await waitFor(() => expect(screen.queryByRole("option")).not.toBeInTheDocument());
});

it("saves a phone typed with a client record on the client's record, and drops it with the client", async () => {
  const saves = mount({ event: withClient, client });
  const user = await startEdit();
  await waitFor(() => expect(screen.getByLabelText("Phone")).toHaveValue("2025550101"));
  expect(screen.getByText("Saved to the client's record")).toBeInTheDocument();
  await retype(user, "Phone", "2025550199");
  await save(user);
  await waitFor(() => expect(saves.asked).toHaveLength(1));
  expect(saves.asked[0]).toMatchObject({ clientId, clientContact: { phone: "2025550199", was: { phone: "2025550101" } } });
  expect(saves.asked[0]).not.toHaveProperty("leadContact");

  await startEdit();
  await waitFor(() => expect(screen.getByLabelText("Phone")).toHaveValue("2025550101"));
  await retype(user, "Phone", "2025550188");
  await choose(user, screen.getByRole("combobox", { name: "Client Record or Name" }), "");
  // The lead's own phone again.
  expect(screen.getByLabelText("Phone")).toHaveValue("2025550142");
  await save(user);
  await waitFor(() => expect(saves.asked).toHaveLength(2));
  expect(saves.asked[1]).toMatchObject({ clientId: null, pocContactId: null });
  expect(saves.asked[1]).not.toHaveProperty("clientContact");
});

it("shows the client's phone and email as values to someone who may not change clients", async () => {
  setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, clients: "read" } });
  mount({ event: withClient, client }, { role: "salesperson" });
  await startEdit();
  expect(await tile("client").findByText("olivia@juniper.example")).toBeInTheDocument();
  expect(boxes("client")).toEqual(["Client Record or Name", "Point of Contact", "Phone", "Email"]);
  for (const name of ["Phone", "Email"]) expect(screen.queryByLabelText(name)).not.toBeInTheDocument();
});

it("keeps the shared fields as values for someone who may open its lead but not change it", async () => {
  mount({ event, leadAccess: "refused" });
  await startEdit();
  expect(document.querySelectorAll(".edit-box")).toHaveLength(0);
  expect(screen.getByRole("heading", { name: "Fall gala", level: 1 })).toBeInTheDocument();
  expect(tile("client").getByText("Maya Ortiz")).toBeInTheDocument();
});

const stale = () => Response.json({ error: { code: "STALE", message: "This event changed.", requestId: "a0000000-0000-4000-8000-00000000000d" } }, { status: 409 });
it("saves again on the current version when only that moved", async () => {
  const saves: Saves = { asked: [], answer: (body) => (body.updatedAt === now ? stale() : Response.json({ ...event, title: body.title, updatedAt: "2026-10-22T11:00:00.000Z" })) };
  mount({ event }, { saves, current: { ...event, updatedAt: later } });
  const user = await startEdit();
  await retype(user, "Event Name", "Winter gala");
  await save(user);
  await waitFor(() => expect(saves.asked.map((body) => body.updatedAt)).toEqual([now, later]));
  expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
});

it("a status, payment method or Marketing flag saved since doesn't stop the page's save", async () => {
  const saves: Saves = { asked: [], answer: (body) => (body.updatedAt === now ? stale() : Response.json({ ...event, title: body.title, updatedAt: "2026-10-22T11:00:00.000Z" })) };
  mount({ event }, { saves, current: { ...event, status: "finished", paymentMethod: "zelle", marketing: true, updatedAt: later } });
  const user = await startEdit();
  await retype(user, "Event Name", "Winter gala");
  await save(user);
  await waitFor(() => expect(saves.asked.map((body) => body.updatedAt)).toEqual([now, later]));
  // Sent on its own, so the save doesn't put the old one back.
  for (const own of ["paymentMethod", "marketing"]) expect(saves.asked[1]).not.toHaveProperty(own);
});

it("Staffing Notes saved during Edit keep what was typed, and the page's save goes through at once", async () => {
  const roster = {
    eventId, productionLead: null, assistantLeads: [], breakdown: [], openSlots: 0, notes: "", canEdit: true, canNameLeads: true, availability: null, shifts: [],
  };
  const saves = mount({ event });
  const base = vi.mocked(fetch).getMockImplementation()!;
  const notes: unknown[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) === `/api/events/${eventId}/roster`) return Response.json(roster);
    if (String(input) !== `/api/events/${eventId}/staffing/notes`) return base(input, init);
    notes.push(JSON.parse(String(init?.body)));
    return Response.json({ ...roster, notes: "Doors at 6." });
  });
  const user = await startEdit();
  await retype(user, "Event Name", "Winter gala");
  await user.type(await screen.findByRole("textbox", { name: "Staffing Notes" }), "Doors at 6.");
  await user.tab();
  await waitFor(() => expect(notes).toEqual([{ notes: "Doors at 6." }]));
  expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Winter gala");
  await save(user);
  await waitFor(() => expect(saves.asked).toMatchObject([{ title: "Winter gala", updatedAt: now }]));
  expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
});

it("says the event changed when someone else changed one of its values", async () => {
  const saves: Saves = { asked: [], answer: stale };
  mount({ event }, { saves, current: { ...event, address: "2 Elm St", updatedAt: later } });
  const user = await startEdit();
  await retype(user, "Event Name", "Winter gala");
  await save(user);
  expect(await screen.findByText(/This event changed since you opened it/)).toBeInTheDocument();
  expect(saves.asked).toHaveLength(1);
  expect(screen.getByLabelText("Address")).toHaveValue("2 Elm St");
  expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Fall gala");
});

it("keeps an event's missing date missing until one is given", async () => {
  const saves = mount({ event: { ...event, dateTbd: true } });
  const user = await startEdit();
  expect(screen.getByLabelText("Date")).toHaveValue("");
  await retype(user, "Address", "2 Elm St");
  await save(user);
  await waitFor(() => expect(saves.asked).toHaveLength(1));
  expect(saves.asked[0]).toMatchObject({ date: "2026-11-14", startTime: "18:00", address: "2 Elm St" });
  expect(saves.asked[0]).not.toHaveProperty("dated");
});

it("says the date was filled in on an event with none yet, with the day it stands in on too", async () => {
  const saves = mount({ event: { ...event, dateTbd: true } });
  const user = await startEdit();
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-11-14" } });
  await save(user);
  await waitFor(() => expect(saves.asked).toHaveLength(1));
  expect(saves.asked[0]).toMatchObject({ date: "2026-11-14", dated: true });
});

describe("the boxes' values", () => {
  it("a value typed back to the client's own is no change", () => {
    const typed = typedOver(null, "phone", "2", "1");
    expect(typed).toEqual({ phone: "2", was: { phone: "1" } });
    expect(typedOver(typed, "email", "a@b.example", "")).toEqual({ phone: "2", email: "a@b.example", was: { phone: "1", email: "" } });
    expect(typedOver(typed, "phone", "1", "1")).toBeNull();
  });

  it("a picked venue brings its address, unless one was typed for the record", () => {
    const venues = [{ id: "v1", address: "1 Hall St" }, { id: "v2", address: "2 Loft Ave" }] as Venue[];
    expect(withVenue({ venueId: "", address: "" }, "v1", venues)).toEqual({ venueId: "v1", address: "1 Hall St" });
    expect(withVenue({ venueId: "v1", address: "1 Hall St" }, "v2", venues)).toEqual({ venueId: "v2", address: "2 Loft Ave" });
    expect(withVenue({ venueId: "v1", address: "Side door" }, "v2", venues)).toEqual({ venueId: "v2", address: "Side door" });
    expect(withVenueName({ venueId: "v1", address: "1 Hall St" }, "The Barn", venues)).toEqual({ venueId: "", address: "The Barn" });
    expect(withVenueName({ venueId: "", address: "9 Farm Rd" }, "The Barn", venues)).toEqual({ venueId: "", address: "The Barn, 9 Farm Rd" });
  });

  it("what a card saved during Edit is taken in, and what was typed stays", () => {
    const edit: OpenEdit = { base: event, draft: { ...editDraftOf(event), title: "Winter gala" }, leads: { productionLeadId: null, assistantLeadIds: [] } };
    const saved: FlowEvent = { ...event, status: "finished", address: "2 Elm St", updatedAt: later };
    expect(afterCardSave(edit, saved)).toEqual({ ...edit, base: saved, draft: { ...editDraftOf(saved), title: "Winter gala" } });
  });

  it("a card's save that brings someone else's change of a typed value leaves Edit on the version it had, so the page's save is refused", () => {
    const edit: OpenEdit = { base: event, draft: { ...editDraftOf(event), title: "Winter gala" }, leads: { productionLeadId: null, assistantLeadIds: [] } };
    expect(afterCardSave(edit, { ...event, title: "Spring gala", paymentMethod: "zelle", updatedAt: later })).toBe(edit);
    // Someone else typing the same is no clash.
    expect(afterCardSave(edit, { ...event, title: "Winter gala", updatedAt: later }).base.updatedAt).toBe(later);
  });

  it("sends only what was typed about whoever inquired", () => {
    const who = { name: "Maya Ortiz", phone: "", email: "" };
    expect(leadContactOf(who, who)).toBeUndefined();
    expect(leadContactOf(who, { ...who, email: "maya@example.com" })).toEqual({ email: "maya@example.com", was: { email: "" } });
  });

  it("names the cards in one line", () => {
    expect(listNames(["Notes"])).toBe("Notes");
    expect(listNames(["Notes", "Menu", "Staffing"])).toBe("Notes, Menu and Staffing");
    expect(listNames(["Tasks", "Timeline", "Content and Files"])).toBe("Tasks, Timeline, and Content and Files");
  });
});
