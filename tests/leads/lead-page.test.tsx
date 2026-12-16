import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { Lead } from "../../shared/leads";
import { queryClient } from "../../src/app/queryClient";
import { ToastHost } from "../../src/components/shared/toast";
import { EventDetail } from "../../src/features/events/event-detail";
import { LeadDetail } from "../../src/features/leads/lead-detail";
import { LeadProposalRedirect } from "../../src/features/leads/lead-proposal-redirect";
import { TestAuth } from "../auth-provider";
import { choose, optionTexts } from "../dropdown-helpers";

// The lead page, /leads/:id: the lead's cards, its status picker, its proposal
// and the banner to its event.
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
  stage: "p_creation",
  lostReason: "",
  active: false,
  currentVersion: null,
  assignedSalesperson: null,
  approvalStatus: null,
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
type Api = { lead: () => Response; proposals: unknown[]; status?: (body: Record<string, unknown>) => Response };
function mount(api: Api, at = `/leads/${leadId}`) {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/leads/${leadId}`) return api.lead();
    if (path === `/api/leads/${leadId}/status` && init?.method === "POST" && api.status) return api.status(JSON.parse(String(init.body)) as Record<string, unknown>);
    if (path === `/api/proposals?leadId=${leadId}`) return Response.json(api.proposals);
    if (path === `/api/events/${leadId}/hub`)
      return Response.json({ error: { code: "NOT_FOUND", message: "Event not found.", requestId: "a0000000-0000-4000-8000-00000000000f" }, leadId }, { status: 404 });
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
  render(
    <QueryClientProvider client={queryClient}><TestAuth><MemoryRouter initialEntries={[at]}>
      <Where />
      <ToastHost />
      <Routes>
        <Route path="/leads/:id" element={<LeadDetail />} />
        <Route path="/leads/:id/proposal" element={<LeadProposalRedirect />} />
        <Route path="/events/:id" element={<EventDetail />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
}
const where = () => screen.getByTestId("where").textContent;

it("shows the lead's own page with its Inquiry, Contact and Source cards", async () => {
  mount({ lead: () => Response.json(lead), proposals: [] });
  expect(await screen.findByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeInTheDocument();
  expect(where()).toBe(`/leads/${leadId}`);
  for (const name of ["Inquiry", "Contact", "Source", "Salesperson", "Notes"])
    expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  const inquiry = screen.getByRole("heading", { name: "Inquiry" }).closest("section")!;
  for (const text of ["Ortiz wedding", "Wedding", "5:30 PM", "80", "Brooklyn, NY", "$12,000", "Plated dinner for 80."])
    expect(within(inquiry).getByText(text)).toBeInTheDocument();
  // No event yet: no banner.
  expect(screen.queryByRole("note", { name: "The lead's event" })).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Lead status" })).toHaveAttribute("data-value", "pitching");
});

it("offers every lead status, and Closing makes the event: a toast with Open, then the banner", async () => {
  const user = userEvent.setup();
  const asked: Record<string, unknown>[] = [];
  mount({
    lead: () => Response.json({ ...lead, status: "negotiation" }),
    proposals: [],
    status: (body) => {
      asked.push(body);
      const event = { id: eventId, name: "Ortiz wedding", status: "pending", canceled: false, startsAt: "2026-11-14T22:30:00.000Z" };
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
  const banner = await screen.findByRole("note", { name: "The lead's event" });
  expect(banner).toHaveTextContent("Event: Ortiz wedding");
  expect(banner).toHaveTextContent("Pending");
  expect(within(banner).getByRole("link", { name: "Open event" })).toHaveAttribute("href", `/events/${eventId}`);
});

it("says Event canceled, with Open event, once the lead's event is canceled", async () => {
  mount({
    lead: () => Response.json({ ...lead, status: "lost", event: { id: eventId, name: "Ortiz wedding", status: "canceled", canceled: true, startsAt: "2026-11-14T22:30:00.000Z" } }),
    proposals: [],
  });
  const banner = await screen.findByRole("note", { name: "The lead's event" });
  expect(banner).toHaveTextContent("Event canceled");
  expect(banner).not.toHaveTextContent("Ortiz wedding");
  expect(within(banner).getByRole("link", { name: "Open event" })).toHaveAttribute("href", `/events/${eventId}`);
});

it("Open proposal opens the proposal editor for the lead's active proposal", async () => {
  const user = userEvent.setup();
  mount({
    lead: () => Response.json({ ...lead, status: "p_creation" }),
    proposals: [proposal(olderProposalId, { createdAt: "2026-10-22T10:00:00.000Z" }), proposal(proposalId, { active: true })],
  });
  const card = (await screen.findByRole("heading", { name: "Proposal" })).closest("section")!;
  expect(within(card).getByRole("button", { name: "New proposal" })).toBeInTheDocument();
  await user.click(await within(card).findByRole("link", { name: "Open proposal" }));
  await waitFor(() => expect(where()).toBe(`/proposals/${proposalId}/edit`));
});

it("a lead with no proposal has no Open proposal, and its proposal address goes back to the lead", async () => {
  mount({ lead: () => Response.json(lead), proposals: [] }, `/leads/${leadId}/proposal`);
  await waitFor(() => expect(where()).toBe(`/leads/${leadId}`));
  const card = (await screen.findByRole("heading", { name: "Proposal" })).closest("section")!;
  expect(await within(card).findByText("No proposal yet.")).toBeInTheDocument();
  expect(within(card).queryByRole("link", { name: "Open proposal" })).not.toBeInTheDocument();
});

it("an event address that names a lead lands on the lead's page", async () => {
  mount({ lead: () => Response.json(lead), proposals: [] }, `/events/${leadId}`);
  expect(await screen.findByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeInTheDocument();
  expect(where()).toBe(`/leads/${leadId}`);
});

it("says the lead wasn't found to someone who can't see it", async () => {
  mount({
    lead: () => Response.json({ error: { code: "NOT_FOUND", message: "Lead not found.", requestId: "a0000000-0000-4000-8000-00000000000e" } }, { status: 404 }),
    proposals: [],
  });
  expect(await screen.findByText(/Lead not found\./)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "← All leads" })).toHaveAttribute("href", "/leads");
  expect(screen.queryByRole("heading", { name: "Inquiry" })).not.toBeInTheDocument();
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
  await screen.findByRole("heading", { name: "Maya Ortiz", level: 1 });
  const meta = document.querySelector(".record-heading-meta") as HTMLElement;
  expect(within(meta).queryByRole("combobox")).not.toBeInTheDocument();
  expect(within(meta).getByText("Pitching")).toBeInTheDocument();
});
