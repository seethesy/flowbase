import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, Outlet, Route, RouterProvider, Routes, useLocation, type InitialEntry } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { Lead } from "../../shared/leads";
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
function mount(api: Api, at: InitialEntry = `/leads/${leadId}`) {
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
    <QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={createMemoryRouter([{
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

const glance = async () => within(await screen.findByRole("region", { name: "At a glance" }));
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
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent).filter((text) => text !== "At a glance"))
    .toEqual(["Notes", "Communication Log", "Details", "Proposals", "History"]);
  // No event yet: the back link goes to the leads.
  expect(screen.getByRole("link", { name: "← All leads" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Lead status" })).toHaveAttribute("data-value", "pitching");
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
  for (const gone of ["Inquiry", "Contact", "Source", "Channel", "Received", "First response", "Source lead"])
    expect(screen.queryByRole("heading", { name: gone })).not.toBeInTheDocument();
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
  await user.click((await tile("salespeople")).getByRole("combobox", { name: "Add salesperson" }));
  // Someone already on the lead isn't offered again.
  expect(screen.queryByRole("option", { name: "Sam Seller" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("option", { name: "Pat Partner" }));
  await waitFor(async () => expect((await tile("salespeople")).getByRole("link", { name: "Pat Partner" })).toBeInTheDocument());
  await user.click((await tile("salespeople")).getByRole("button", { name: "Remove Sam Seller" }));
  await waitFor(async () => expect((await tile("salespeople")).queryByRole("link", { name: "Sam Seller" })).not.toBeInTheDocument());
  expect(asked).toEqual([[sam.id, pat.id], [pat.id]]);
});

it("Edit changes the title, what At a glance shows and Details in one save", async () => {
  const user = userEvent.setup();
  const saved: Record<string, unknown>[] = [];
  mount({
    lead: () => Response.json(lead),
    proposals: [],
    update: (body) => { saved.push(body); return Response.json({ ...lead, ...body }); },
  });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  const type = async (label: string, value: string) => {
    const input = screen.getByRole("textbox", { name: label });
    await user.clear(input);
    await user.type(input, value);
  };
  await type("Event Name", "Ortiz gala");
  await type("Client Name", "Maya O.");
  await type("Address", "1 Example Street");
  await type("Client Notes", "Buffet now.");
  // Email waits until the edit is done.
  expect(screen.queryByRole("button", { name: "Email" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("heading", { name: "Ortiz gala", level: 1 })).toBeInTheDocument();
  expect(saved).toEqual([{ eventName: "Ortiz gala", name: "Maya O.", location: "1 Example Street", message: "Buffet now." }]);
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
  await user.click(screen.getByRole("button", { name: "Save changes" }));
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
  const status = await screen.findByRole("combobox", { name: "Lead status" });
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
  expect(within(card).queryByRole("link", { name: /Open proposal|New from template/ })).not.toBeInTheDocument();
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
  expect(screen.getByRole("link", { name: "← All leads" })).toHaveAttribute("href", "/leads");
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
