import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { Lead } from "../../shared/leads";
import { queryClient } from "../../src/app/queryClient";
import { useRecordFacts, type RecordFact } from "../../src/features/common/record-facts";
import { TestAuth } from "../auth-provider";

// The facts At a glance shows of an event, or of a lead with no event yet.
const clientId = "c0000000-0000-4000-8000-000000000001";
const now = "2026-10-22T09:00:00.000Z";
const contact = (id: string, phone: string | null, email: string | null) =>
  ({ id, name: "Sam Reed", role: "primary_poc", email, phone, notes: "" });
let contacts = [contact("a0000000-0000-4000-8000-000000000001", "2025550101", "sam@example.com")];
const lead = {
  id: "e0000000-0000-4000-9000-000000000001", name: "Maya Ortiz", email: "maya@example.com", phone: "2025550142",
  clientId: null, pocContactId: null, venueId: null, location: "12 Pier Road", eventDate: "2026-11-14", eventTime: "18:00", eventEndTime: "22:00", guestCount: 80,
} as unknown as Lead;

beforeEach(() => {
  queryClient.clear();
  contacts = [contact("a0000000-0000-4000-8000-000000000001", "2025550101", "sam@example.com")];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost").pathname;
    if (path !== `/api/clients/${clientId}`) return new Response("[]", { headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ id: clientId, kind: "organization", name: "Juniper Foundation", tags: [], notes: "", contacts,
      possibleDuplicateOf: null, assignedSalespersonId: null, archivedAt: null, createdAt: now, updatedAt: now }), { headers: { "Content-Type": "application/json" } });
  }));
});

function Facts({ of, ...record }: { of: RecordFact; event?: FlowEvent; lead?: Lead }) {
  const fact = useRecordFacts({ event: record.event, lead: record.lead })[of];
  return <div data-testid="fact"><strong>{fact.value}</strong><span>{fact.subline}</span></div>;
}
const show = (of: RecordFact, record: { event?: FlowEvent; lead?: Lead }) => render(
  <QueryClientProvider client={queryClient}><MemoryRouter><TestAuth role="admin"><Facts of={of} {...record} /></TestAuth></MemoryRouter></QueryClientProvider>,
);
const fact = () => screen.getByTestId("fact");

it("links a client's record with its own phone and email under it", async () => {
  show("client", { lead: { ...lead, clientId } });
  expect(await screen.findByRole("link", { name: "Juniper Foundation" })).toHaveAttribute("href", `/clients/${clientId}`);
  expect(screen.getByRole("link", { name: "(202) 555-0101" })).toHaveAttribute("href", "tel:2025550101");
  expect(screen.getByRole("link", { name: "sam@example.com" })).toHaveAttribute("href", "mailto:sam@example.com");
  expect(fact()).not.toHaveTextContent("maya@example.com");
});

it("names a client with no record in plain text, with the lead's phone and email", () => {
  show("client", { lead });
  expect(fact().querySelector("strong")).toHaveTextContent("Maya Ortiz");
  expect(screen.queryByRole("link", { name: "Maya Ortiz" })).toBeNull();
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["tel:2025550142", "mailto:maya@example.com"]);
});

it("leaves out a missing phone or email, and details the viewer may not see", () => {
  const { unmount } = show("client", { lead: { ...lead, email: "" } });
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["tel:2025550142"]);
  unmount();
  show("client", { lead: { ...lead, email: null, phone: null } as unknown as Lead });
  expect(fact()).toHaveTextContent(/^Maya Ortiz$/);
});

it("shows an event's client the same way, and who inquired while it has none", async () => {
  const event = { id: "e0000000-0000-4000-8000-000000000001", title: "Fall gala", client: { id: clientId, name: "Juniper Foundation" }, pocContactId: null, venue: null, address: "" } as unknown as FlowEvent;
  const { unmount } = show("client", { event });
  expect(screen.getByRole("link", { name: "Juniper Foundation" })).toBeInTheDocument();
  expect(await screen.findByRole("link", { name: "sam@example.com" })).toBeInTheDocument();
  unmount();
  show("client", { event: { ...event, client: null, lead: { id: lead.id, name: "Fall gala", contactName: "Maya Ortiz", email: "maya@example.com", phone: "" } } as unknown as FlowEvent });
  expect(fact()).toHaveTextContent("Maya Ortiz" + "maya@example.com");
});

it("reads Not set with no client, date or venue", () => {
  const bare = { ...lead, name: "", eventDate: null, location: "" } as unknown as Lead;
  for (const of of ["client", "date", "venue"] as const) {
    const { unmount } = show(of, { lead: bare });
    expect(fact()).toHaveTextContent(/^Not set$/);
    unmount();
  }
});

it("puts the times under the date and falls back to the address with no venue", () => {
  const { unmount } = show("date", { lead });
  expect(fact().querySelector("span")).toHaveTextContent("6:00 PM–10:00 PM");
  unmount();
  show("venue", { lead });
  expect(fact().querySelector("strong")).toHaveTextContent("12 Pier Road");
});
