import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, Outlet, Route, RouterProvider, Routes, useLocation, type InitialEntry } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { Lead } from "../../shared/leads";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { queryClient } from "../../src/app/queryClient";
import { ToastHost } from "../../src/components/shared/toast";
import { EventDetail } from "../../src/features/events/event-detail";
import { LeadDetail } from "../../src/features/leads/lead-detail";
import { leadPageState } from "../../src/features/leads/lead-page-state";
import { LeadProposalRedirect } from "../../src/features/leads/lead-proposal-redirect";
import { TestAuth } from "../auth-provider";
import { choose, optionTexts } from "../dropdown-helpers";

// The lead page, /leads/:id: the lead's cards, its status picker, its proposal
// and the link to its event.
const leadId = "b0000000-0000-4000-8000-000000000001";
const eventId = "e0000000-0000-4000-8000-000000000001";
const proposalId = "d0000000-0000-4000-8000-000000000001";
const olderProposalId = "d0000000-0000-4000-8000-000000000002";
const lead: Lead = {
  id: leadId,
  receivedAt: "2026-10-20T14:30:00.000Z",
  channel: "webhook",
  source: "Bark",
  sourceLeadId: "bark-1001",
  sourceLeadUrl: "https://bark.example/leads/1001",
  socialHandle: "",
  purchased: false,
  name: "Maya Ortiz",
  email: "maya@example.com",
  phone: "2025550142",
  eventDate: "2026-11-14",
  eventTime: "17:30",
  guestCount: 80,
  location: "Brooklyn, NY",
  eventType: "Wedding",
  budget: "$12,000",
  message: "Plated dinner for 80.",
  status: "pitching",
  eventName: "Ortiz wedding",
  event: null,
  notes: null,
  lostReason: "",
  firstRespondedAt: null,
  firstResponseSeconds: null,
  assignedSalespersonId: null,
  salespeople: [],
  convertedClientId: null,
  convertedEventId: null,
  needsReview: false,
  warnings: [],
  duplicates: [],
  rawPayload: null,
  mergedIntoLeadId: null,
  archivedAt: null,
  createdAt: "2026-10-20T14:30:00.000Z",
  updatedAt: "2026-10-20T14:30:00.000Z",
};
const proposal = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  leadId,
  eventId: null,
  clientId: null,
  title: "Ortiz wedding proposal",
  notes: "",
  leadStatus: "p_creation",
  active: false,
  currentVersion: null,
  totalCents: null,
  assignedSalesperson: null,
  unfinished: false,
  canDelete: false,
  createdAt: "2026-10-21T10:00:00.000Z",
  updatedAt: "2026-10-21T10:00:00.000Z",
  ...extra,
});

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

// What the API answers; a test replaces the parts it cares about.
type Api = {
  lead: () => Response;
  proposals: unknown[];
  status?: (body: Record<string, unknown>) => Response;
  update?: (body: Record<string, unknown>) => Response;
  assign?: (body: Record<string, unknown>) => Response;
  owners?: unknown[];
};
function mount(api: Api, at: InitialEntry = `/leads/${leadId}`, role: Role = "admin") {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/leads/${leadId}` && init?.method !== "PUT") return api.lead();
    if (path === `/api/leads/${leadId}/status` && init?.method === "POST" && api.status) return api.status(JSON.parse(String(init.body)) as Record<string, unknown>);
    if (path === `/api/leads/${leadId}` && init?.method === "PUT" && api.update) return api.update(JSON.parse(String(init.body)) as Record<string, unknown>);
    if (path === `/api/leads/${leadId}/assign` && api.assign) return api.assign(JSON.parse(String(init?.body)) as Record<string, unknown>);
    if (path === "/api/leads/owners") return Response.json(api.owners ?? []);
    if (path === `/api/proposals?leadId=${leadId}`) return Response.json(api.proposals);
    if (path === `/api/events/${leadId}/hub`)
      return Response.json({ error: { code: "NOT_FOUND", message: "Event not found.", requestId: "a0000000-0000-4000-8000-00000000000f" }, leadId }, { status: 404 });
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  render(
    <QueryClientProvider client={queryClient}><TestAuth role={role}><RouterProvider router={createMemoryRouter([{
      element: <><Where /><ToastHost /><Outlet /></>,
      children: [
        { path: "/leads/:id", element: <LeadDetail /> },
        { path: "/leads/:id/proposal", element: <LeadProposalRedirect /> },
        { path: "/events/:id", element: <EventDetail /> },
        { path: "*", element: null },
      ],
    }], { initialEntries: [at] })} /></TestAuth></QueryClientProvider>,
  );
}
const where = () => screen.getByTestId("where").textContent;

const glance = async () => within(await screen.findByRole("region", { name: "At a Glance" }));
const tile = async (key: string) => {
  await glance();
  return within(document.querySelector<HTMLElement>(`[data-glance="${key}"]`)!);
};

it("titles the page with the lead's Event Name and shows its six facts, then its cards in order", async () => {
  mount({ lead: () => Response.json(lead), proposals: [] });
  expect(await screen.findByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeInTheDocument();
  expect(where()).toBe(`/leads/${leadId}`);
  await glance();
  expect([...document.querySelectorAll("[data-glance] .field-label")].map((label) => label.textContent))
    .toEqual(["Client", "Date", "Venue", "Source", "Active Proposal", "Salesperson"]);
  const client = await tile("name");
  expect(client.getByText("Maya Ortiz")).toBeInTheDocument();
  expect(client.queryByRole("link", { name: "Maya Ortiz" })).not.toBeInTheDocument();
  expect(client.getByRole("link", { name: "maya@example.com" })).toHaveAttribute("href", "mailto:maya@example.com");
  expect((await tile("eventDate")).getByText("5:30 PM")).toBeInTheDocument();
  expect((await tile("location")).getByText("Brooklyn, NY")).toBeInTheDocument();
  const source = (await tile("source")).getByRole("link", { name: "Open in Bark" });
  expect(source).toHaveAttribute("href", lead.sourceLeadUrl);
  expect(source).toHaveAttribute("target", "_blank");
  await screen.findByRole("heading", { name: "Proposals" });
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent).filter((text) => text !== "At a Glance"))
    .toEqual(["Notes", "Communication Log", "Emails", "Details", "Proposals", "History"]);
  // No event yet: the back link goes to the leads.
  expect(screen.getByRole("link", { name: "← All Leads" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Lead Status" })).toHaveAttribute("data-value", "pitching");
});

it("names the page after the person when the lead has no Event Name", async () => {
  mount({ lead: () => Response.json({ ...lead, eventName: "" }), proposals: [] });
  expect(await screen.findByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeInTheDocument();
});

it("shows Guests, Budget, Event Type, Service Style and Client Notes on Details, and nothing else", async () => {
  mount({ lead: () => Response.json({ ...lead, foodServiceStyle: "Plated" }), proposals: [] });
  const details = (await screen.findByRole("heading", { name: "Details" })).closest("section")!;
  expect([...details.querySelectorAll(".info-grid small")].map((label) => label.textContent))
    .toEqual(["Guests", "Budget", "Event Type", "Service Style", "Client Notes"]);
  for (const text of ["80", "$12,000", "Wedding", "Plated", "Plated dinner for 80."])
    expect(within(details).getByText(text)).toBeInTheDocument();
  for (const gone of ["Inquiry", "Contact", "Source", "Channel", "Received", "First Response", "Source Lead"])
    expect(screen.queryByRole("heading", { name: gone })).not.toBeInTheDocument();
});

it("a lost lead's Details adds what is known of the loss, changed with the rest in Edit", async () => {
  const user = userEvent.setup();
  const saved: Record<string, unknown>[] = [];
  const lost = { ...lead, status: "lost", lostCategory: "Retired Reason", lostCompetitor: "Example Catering", lostBudgetCents: 500_000, lostReason: "Wanted a buffet." };
  mount({ lead: () => Response.json(lost), proposals: [], update: (body) => { saved.push(body); return Response.json({ ...lost, ...body }); } });
  const details = (await screen.findByRole("heading", { name: "Details" })).closest("section")!;
  expect([...details.querySelectorAll(".lead-lost-grid small")].map((label) => label.textContent))
    .toEqual(["Lost Reason", "Competitor", "Budget When Lost", "Lost Note"]);
  for (const text of ["Retired Reason", "Example Catering", "$5,000.00", "Wanted a buffet."])
    expect(within(details).getByText(text)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  const budget = screen.getByRole("textbox", { name: "Budget When Lost" });
  await user.clear(budget);
  await user.type(budget, "a lot");
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  expect(await screen.findByText("Enter the budget in dollars, like 5,000.")).toBeInTheDocument();
  expect(budget).toHaveAttribute("aria-invalid", "true");
  await user.clear(budget);
  await user.type(budget, "6000");
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  expect(await within(details).findByText("$6,000.00")).toBeInTheDocument();
  expect(saved).toEqual([{ lostBudgetCents: 600_000, was: { lostBudgetCents: 500_000 } }]);
});

it("a lead marked Lost, or taken up again, while the page is in Edit keeps the page's edits and saves only what it shows", async () => {
  const user = userEvent.setup();
  const saved: Record<string, unknown>[] = [];
  let now: Lead = { ...lead, status: "pitching" };
  mount({
    lead: () => Response.json(now), proposals: [],
    status: ({ status, lost = {} }) => { now = { ...now, status: status as Lead["status"], ...(lost as Partial<Lead>) }; return Response.json(now); },
    update: ({ was, ...body }) => { saved.push({ ...body, was }); now = { ...now, ...body }; return Response.json(now); },
  });
  const status = () => screen.findByRole("combobox", { name: "Lead Status" });
  const competitor = () => screen.findByRole("combobox", { name: "Competitor" });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  const guests = () => screen.getByRole("spinbutton", { name: "Guests" });
  await user.clear(guests());
  await user.type(guests(), "90");
  await choose(user, await status(), "lost");
  await user.type(await competitor(), "Example Catering");
  await user.click(screen.getByRole("button", { name: "Mark Lost" }));
  // What was entered in the dialog is in the page's box, beside what was typed before.
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(await competitor()).toHaveValue("Example Catering");
  expect(guests()).toHaveValue(90);
  await user.type(await competitor(), " Two");
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(saved).toEqual([
    { guestCount: 90, lostCompetitor: "Example Catering Two", was: { guestCount: 80, lostCompetitor: "Example Catering" } },
  ]));

  // Taken up again, the lead has no boxes for the loss: what was typed in them is no part of the save.
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.type(await screen.findByRole("textbox", { name: "Budget When Lost" }), "a lot");
  await user.type(guests(), "0");
  await choose(user, await status(), "pitching");
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Budget When Lost" })).toBeNull());
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(saved[1]).toEqual({ guestCount: 900, was: { guestCount: 90 } }));
});

it("shows the Active proposal's chip, or Create Proposal when there is none", async () => {
  mount({ lead: () => Response.json({ ...lead, activeProposal: { id: proposalId, title: "Ortiz wedding proposal" } }), proposals: [] });
  expect((await tile("activeProposal")).getByRole("link", { name: "Ortiz wedding proposal" })).toHaveAttribute("href", `/proposals/${proposalId}`);
});

it("opens Create Proposal from At a glance and from the Proposals card", async () => {
  const user = userEvent.setup();
  mount({ lead: () => Response.json({ ...lead, activeProposal: null }), proposals: [] });
  await user.click((await tile("activeProposal")).getByRole("button", { name: "Create Proposal" }));
  const dialog = await screen.findByRole("dialog", { name: "Create Proposal" });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  const card = (await screen.findByRole("heading", { name: "Proposals" })).closest("section")!;
  await user.click(within(card).getByRole("button", { name: "Create Proposal" }));
  expect(await screen.findByRole("dialog", { name: "Create Proposal" })).toBeInTheDocument();
});

it("adds and removes a salesperson at once, without Edit", async () => {
  const user = userEvent.setup();
  const sam = { id: "a1000000-0000-4000-8000-000000000001", name: "Sam Seller" };
  const pat = { id: "a1000000-0000-4000-8000-000000000002", name: "Pat Partner" };
  const people = [sam, pat];
  const asked: unknown[] = [];
  mount({
    lead: () => Response.json({ ...lead, assignedSalespersonId: sam.id, salespeople: [sam] }),
    proposals: [],
    owners: people.map((person) => ({ ...person, role: "salesperson" })),
    assign: (body) => {
      asked.push(body.salespeopleIds);
      const ids = body.salespeopleIds as string[];
      return Response.json({ ...lead, assignedSalespersonId: ids[0] ?? null, salespeople: ids.map((id) => people.find((person) => person.id === id)) });
    },
  });
  await user.click((await tile("salespeople")).getByRole("combobox", { name: "Add Salesperson" }));
  // Someone already on the lead isn't offered again.
  expect(screen.queryByRole("option", { name: "Sam Seller" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("option", { name: "Pat Partner" }));
  await waitFor(async () => expect((await tile("salespeople")).getByRole("link", { name: "Pat Partner" })).toBeInTheDocument());
  await user.click((await tile("salespeople")).getByRole("button", { name: "Remove Sam Seller" }));
  await waitFor(async () => expect((await tile("salespeople")).queryByRole("link", { name: "Sam Seller" })).not.toBeInTheDocument());
  expect(asked).toEqual([[sam.id, pat.id], [pat.id]]);
});

it("Edit turns the title, At a glance and Details into boxes, saved together with the values they started from", async () => {
  const user = userEvent.setup();
  const saved: Record<string, unknown>[] = [];
  mount({
    lead: () => Response.json(lead),
    proposals: [],
    update: (body) => { saved.push(body); return Response.json({ ...lead, ...body }); },
  });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  const type = async (label: string, value: string) => {
    const input = screen.getByLabelText(label);
    await user.clear(input);
    await user.type(input, value);
  };
  await type("Event Name", "Ortiz gala");
  await type("Phone", "2025550199");
  await type("Address", "1 Example Street");
  await type("Client Notes", "Buffet now.");
  // The header's buttons wait until the edit is done.
  for (const name of ["Edit", "Email"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  expect(await screen.findByRole("heading", { name: "Ortiz gala", level: 1 })).toBeInTheDocument();
  expect(saved).toEqual([{ eventName: "Ortiz gala", phone: "2025550199", location: "1 Example Street", message: "Buffet now.",
    was: { eventName: "Ortiz wedding", phone: "2025550142", location: "Brooklyn, NY", message: "Plated dinner for 80." } }]);
});

it("names its boxes and says where the other two fields are changed", async () => {
  const user = userEvent.setup();
  mount({ lead: () => Response.json({ ...lead, activeProposal: { id: proposalId, title: "Ortiz wedding proposal" } }), proposals: [] });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  const boxes = (key: string) => [...document.querySelectorAll(`[data-glance="${key}"] .edit-box__label`)].map((label) => label.textContent);
  expect(boxes("name")).toEqual(["Client Record or Name", "Phone", "Email"]);
  expect(boxes("eventDate")).toEqual(["Date", "Start", "End"]);
  expect(boxes("location")).toEqual(["Venue Record or Name", "Address"]);
  expect(boxes("source")).toEqual(["Source", "Link to the Inquiry"]);
  expect(boxes("activeProposal")).toEqual([]);
  expect((await tile("activeProposal")).getByRole("link", { name: "Ortiz wedding proposal" })).toBeInTheDocument();
  expect((await tile("activeProposal")).getByText("Set in the Proposals card")).toBeInTheDocument();
  expect((await tile("salespeople")).getByRole("combobox", { name: "Add Salesperson" })).toBeInTheDocument();
  expect((await tile("salespeople")).getByText("Saves on its own")).toBeInTheDocument();
  expect(document.querySelector(".page-edit-note")).toHaveTextContent(
    "Editing. Every boxed field can be changed, and nothing is saved until Save Changes. Notes, the Communication Log and Proposals save on their own, as always.");
});

it("keeps what was typed when a salesperson is added during Edit", async () => {
  const user = userEvent.setup();
  const pat = { id: "a1000000-0000-4000-8000-000000000002", name: "Pat Partner" };
  mount({
    lead: () => Response.json(lead), proposals: [], owners: [{ ...pat, role: "salesperson" }],
    assign: () => Response.json({ ...lead, assignedSalespersonId: pat.id, salespeople: [pat], updatedAt: "2026-10-20T15:00:00.000Z" }),
  });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.clear(screen.getByLabelText("Address"));
  await user.type(screen.getByLabelText("Address"), "1 Example Street");
  await user.click((await tile("salespeople")).getByRole("combobox", { name: "Add Salesperson" }));
  await user.click(await screen.findByRole("option", { name: "Pat Partner" }));
  expect(await (await tile("salespeople")).findByRole("link", { name: "Pat Partner" })).toBeInTheDocument();
  expect(screen.getByLabelText("Address")).toHaveValue("1 Example Street");
});

it("keeps what the lead shares with its event as values for someone who can't change events", async () => {
  const user = userEvent.setup();
  setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, events: "read" } });
  try {
    mount({ lead: linked(), proposals: [] }, { pathname: `/leads/${leadId}`, state: leadPageState }, "salesperson");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Link to the Inquiry")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Budget" })).toBeInTheDocument();
    for (const name of ["Event Name", "Client Record or Name", "Phone", "Date", "Venue Record or Name", "Address", "Guests", "Event Type", "Service Style"])
      expect(screen.queryByLabelText(name)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeInTheDocument();
  } finally {
    setPolicyMatrix(null);
  }
});

it("takes the keyboard to the name in Edit and back to Edit after", async () => {
  const user = userEvent.setup();
  mount({ lead: () => Response.json(lead), proposals: [], update: (body) => Response.json({ ...lead, ...body }) });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toHaveFocus());
  await user.click(screen.getByRole("button", { name: "Edit" }));
  await user.type(screen.getByRole("textbox", { name: "Event Name" }), " dinner");
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toHaveFocus());
});

it("asks about unsaved changes before Create Proposal opens", async () => {
  const user = userEvent.setup();
  mount({ lead: () => Response.json(lead), proposals: [] });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.type(screen.getByRole("textbox", { name: "Client Notes" }), " More.");
  const create = screen.getAllByRole("button", { name: "Create Proposal" })[0];
  await user.click(create);
  await user.click(await screen.findByRole("button", { name: "Keep Editing" }));
  expect(screen.queryByRole("heading", { name: "Create Proposal" })).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Client Notes" })).toHaveValue("Plated dinner for 80. More.");
  await user.click(create);
  await user.click(await screen.findByRole("button", { name: "Discard" }));
  expect(await screen.findByRole("heading", { name: "Create Proposal" })).toBeInTheDocument();
});

it("keeps Edit open and says why when a save fails", async () => {
  const user = userEvent.setup();
  mount({
    lead: () => Response.json(lead),
    proposals: [],
    update: () => Response.json({ error: { code: "INVALID_REQUEST", message: "Choose an existing venue.", requestId: "a0000000-0000-4000-8000-00000000000d" } }, { status: 400 }),
  });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.type(screen.getByRole("textbox", { name: "Client Notes" }), " More.");
  await user.click(screen.getByRole("button", { name: "Save Changes" }));
  expect(await screen.findByText(/Choose an existing venue\./)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Client Notes" })).toHaveValue("Plated dinner for 80. More.");
});

it("has Email right after Edit", async () => {
  mount({ lead: () => Response.json(lead), proposals: [] });
  const edit = await screen.findByRole("button", { name: "Edit" });
  const buttons = screen.getAllByRole("button");
  expect(buttons[buttons.indexOf(edit) + 1]).toHaveAccessibleName("Email");
});

it("offers every lead status, and Closing makes the event: a toast with Open, then the back link to it", async () => {
  const user = userEvent.setup();
  const asked: Record<string, unknown>[] = [];
  mount({
    lead: () => Response.json({ ...lead, status: "negotiation" }),
    proposals: [],
    status: (body) => {
      asked.push(body);
      const event = { id: eventId, name: "Ortiz wedding", status: "pending", canceled: false, opens: true, startsAt: "2026-11-14T22:30:00.000Z" };
      return Response.json({ ...lead, status: "closing", event, eventCreated: { id: eventId, name: "Ortiz wedding" } });
    },
  });
  const status = await screen.findByRole("combobox", { name: "Lead Status" });
  expect(await optionTexts(user, status)).toEqual(["Inquiry", "Pitching", "P Creation", "P Sent", "Negotiation", "Closing", "Closed", "Lost"]);
  await user.keyboard("{Escape}");
  await choose(user, status, "closing");
  // Closing asks for an optional payment method first.
  await user.click(await screen.findByRole("button", { name: "Confirm" }));
  const toast = await screen.findByRole("status");
  expect(toast).toHaveTextContent("Event created");
  expect(within(toast).getByRole("link", { name: "Open" })).toHaveAttribute("href", `/events/${eventId}`);
  expect(asked).toEqual([{ status: "closing", paymentMethod: null, override: true }]);
  expect(await screen.findByRole("link", { name: "← Ortiz wedding" })).toHaveAttribute("href", `/events/${eventId}`);
});

const linked = (extra: Record<string, unknown> = {}) => () => Response.json({ ...lead, status: "closed",
  event: { id: eventId, name: "Ortiz wedding", status: "preparation", canceled: false, opens: true, startsAt: "2026-11-14T22:30:00.000Z", ...extra } });

it.each([["Confirmed", {}], ["Canceled", { status: "canceled", canceled: true }]])("the lead's address opens its %s event", async (_, extra) => {
  mount({ lead: linked(extra), proposals: [] });
  await waitFor(() => expect(where()).toBe(`/events/${eventId}`));
});

it("a lead whose event the person can't open stays on its own page", async () => {
  mount({ lead: linked({ opens: false }), proposals: [] });
  expect(await screen.findByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeInTheDocument();
  expect(where()).toBe(`/leads/${leadId}`);
});

it("opened from its event's Lead chip, the lead page shows, with the back link to the event", async () => {
  mount({ lead: linked({ status: "canceled", canceled: true }), proposals: [] }, { pathname: `/leads/${leadId}`, state: leadPageState });
  expect(await screen.findByRole("link", { name: "← Ortiz wedding" })).toHaveAttribute("href", `/events/${eventId}`);
});

it("a lead's proposal address opens the editor of its active proposal", async () => {
  mount({
    lead: () => Response.json({ ...lead, status: "p_creation" }),
    proposals: [proposal(olderProposalId, { createdAt: "2026-10-22T10:00:00.000Z" }), proposal(proposalId, { active: true })],
  }, `/leads/${leadId}/proposal`);
  await waitFor(() => expect(where()).toBe(`/proposals/${proposalId}/edit`));
});

it("a lead with no proposal says so, and its proposal address goes back to the lead", async () => {
  mount({ lead: () => Response.json(lead), proposals: [] }, `/leads/${leadId}/proposal`);
  await waitFor(() => expect(where()).toBe(`/leads/${leadId}`));
  const card = (await screen.findByRole("heading", { name: "Proposals" })).closest("section")!;
  expect(await within(card).findByText("No proposal yet.")).toBeInTheDocument();
});

it("lists the lead's proposals: title, salesperson, Active or Make Active, Budget and the trash can, and nothing else", async () => {
  const user = userEvent.setup();
  const api: Api = {
    lead: () => Response.json(lead),
    proposals: [
      proposal(proposalId, { title: "Stations menu", active: true, currentVersion: 3, totalCents: 1_840_000, unfinished: true, assignedSalesperson: { id: "a0000000-0000-4000-8000-000000000002", name: "Alex Chen" }, canDelete: true }),
      proposal(olderProposalId, { title: "Buffet menu", currentVersion: 1 }),
    ],
  };
  mount(api);
  const card = (await screen.findByRole("heading", { name: "Proposals" })).closest("section")!;
  const [active, other] = await within(card).findAllByRole("listitem");
  expect(active.textContent).toBe("Stations menuAlex ChenActiveBudget: $18,400.00");
  expect(other.textContent).toBe("Buffet menuUnassignedMake ActiveBudget: Not Set");
  // The trash can has no text, and is there only for whoever may delete the proposal.
  expect(within(active).getByRole("button", { name: "Delete Proposal" })).toHaveAttribute("title", "Delete Proposal");
  expect(within(other).queryByRole("button", { name: "Delete Proposal" })).not.toBeInTheDocument();
  expect(within(card).queryByRole("link", { name: /Open Proposal|New From Template/ })).not.toBeInTheDocument();
  // Deleting asks first and doesn't open the proposal.
  await user.click(within(active).getByRole("button", { name: "Delete Proposal" }));
  expect(await screen.findByRole("dialog", { name: "Delete proposal?" })).toHaveTextContent("Stations menu");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(where()).toBe(`/leads/${leadId}`);
  await user.click(other);
  expect(where()).toBe(`/proposals/${olderProposalId}`);
});

it("an event address that names a lead lands on the lead's page", async () => {
  mount({ lead: () => Response.json(lead), proposals: [] }, `/events/${leadId}`);
  expect(await screen.findByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeInTheDocument();
  expect(where()).toBe(`/leads/${leadId}`);
});

it("says the lead wasn't found to someone who can't see it", async () => {
  mount({
    lead: () => Response.json({ error: { code: "NOT_FOUND", message: "Lead not found.", requestId: "a0000000-0000-4000-8000-00000000000e" } }, { status: 404 }),
    proposals: [],
  });
  expect(await screen.findByText(/Lead not found\./)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "← All Leads" })).toHaveAttribute("href", "/leads");
  expect(screen.queryByRole("heading", { name: "Details" })).not.toBeInTheDocument();
});

it("shows the plain status pill to someone who is neither Admin nor one of the lead's salespeople", async () => {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (path === `/api/leads/${leadId}`) return Response.json(lead);
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  render(
    <QueryClientProvider client={queryClient}><TestAuth role="sales_manager"><MemoryRouter initialEntries={[`/leads/${leadId}`]}>
      <Routes><Route path="/leads/:id" element={<LeadDetail />} /></Routes>
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Ortiz wedding", level: 1 });
  const meta = document.querySelector(".record-heading-meta") as HTMLElement;
  expect(within(meta).queryByRole("combobox")).not.toBeInTheDocument();
  expect(within(meta).getByText("Pitching")).toBeInTheDocument();
});
