import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import { queryClient } from "../../src/app/queryClient";
import { BeoPage } from "../../src/features/beo/beo-page";
import { ProposalPage } from "../../src/features/sales/proposal-page";
import { TestAuth } from "../auth-provider";
import { BEO_IDS, beoView } from "../fixtures/beo/beo-view";

// The BEO and Proposal pages before anyone saves a layout for them: their cards
// are full rows of the page's grid, one under another.
const now = "2026-10-22T09:00:00.000Z";
const proposalId = "d0000000-0000-4000-8000-000000000001";
const event: FlowEvent = {
  id: BEO_IDS.event, title: "Sample Harbor Reunion", date: "2027-05-08", startTime: "18:00", endTime: null, startsAt: "2027-05-08T22:00:00.000Z", endsAt: null,
  client: null, pocContactId: null, venue: null, address: "", areas: [], eventType: "", serviceType: "", foodServiceStyle: "", guestCount: 64, servingsCount: null,
  assignedSalespersonId: null, productionLeadId: null, assistantLeadIds: [], dressCode: "", arrivalTime: null, eventNotes: null, status: "preparation",
  bookedAt: now, planningStaleAt: null, archivedAt: null, createdAt: now, updatedAt: now,
};
const proposal = {
  id: proposalId, leadId: "b0000000-0000-4000-8000-000000000001", eventId: null, clientId: null, title: "Sample dinner", leadStatus: "p_creation", active: false,
  currentVersion: null, assignedSalesperson: null, unfinished: false, canDelete: true, createdAt: now, updatedAt: now,
  versions: [], history: [], sentAt: null, sentMethod: null, changeLog: [], urlsExpireAt: null,
};

function mount(path: string, at: string, page: ReactElement, state?: unknown) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = String(input);
    if (url === `/api/events/${BEO_IDS.event}`) return Response.json(event);
    if (url === `/api/events/${BEO_IDS.event}/beo`) return Response.json(beoView());
    if (url === `/api/proposals/${proposalId}`) return Response.json(proposal);
    if (url.startsWith("/api/layout/")) return Response.json(null);
    if (url === "/api/layout-palette") return Response.json({ palette: null });
    if (/\/(docs|structured)$/.test(url) || url.startsWith("/api/leads/")) return new Promise<Response>(() => {});
    return Response.json([]);
  });
  render(
    <QueryClientProvider client={queryClient}><TestAuth><MemoryRouter initialEntries={[{ pathname: at, state }]}>
      <Routes><Route path={path} element={page} /></Routes>
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
}
const cards = () => [...document.querySelectorAll(".page-grid .grid-line > [data-block-id]")].map((card) => card.getAttribute("data-block-id"));

it("lays the BEO page's cards out on its grid", async () => {
  mount("/events/:id/beo/:beoId", `/events/${BEO_IDS.event}/beo/${BEO_IDS.beo}`, <BeoPage />);
  expect(await screen.findByRole("heading", { name: /^Sample Harbor Reunion/, level: 1 })).toHaveTextContent("Sample Harbor Reunion · BEO");
  await waitFor(() => expect(cards()).toEqual(["at-a-glance", "document", "change-log"]));
});

it("lays the Proposal page's cards out on its grid", async () => {
  mount("/proposals/:id", `/proposals/${proposalId}`, <ProposalPage />);
  expect(await screen.findByRole("heading", { name: "Sample dinner", level: 1 })).toBeInTheDocument();
  await waitFor(() => expect(cards()).toEqual(["at-a-glance", "notes", "document"]));
});

it("says on a new copy's page what it was made without, until that is dismissed", async () => {
  mount("/proposals/:id", `/proposals/${proposalId}`, <ProposalPage />, { retired: ["Synthetic arch", "Synthetic tart"] });
  const notice = await screen.findByText("Left out of this copy because they are retired: Synthetic arch, Synthetic tart.");
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(notice).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Sample dinner", level: 1 })).toBeInTheDocument();
});
