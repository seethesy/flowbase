import { expect, it } from "vitest";
import { fieldRegistry } from "../../shared/fields";
import { leadOpens, leadPath } from "../../shared/leads";
import { asksForLeadPage, leadPageState } from "../../src/features/leads/lead-page-state";

// The one rule for the page a lead opens.
const id = "b0000000-0000-4000-8000-000000000001";
const eventId = "e0000000-0000-4000-8000-000000000001";

it("opens the event of a lead that has one the person can open, else the lead page", () => {
  expect(leadOpens({ id, event: { id: eventId, opens: true } })).toBe(`/events/${eventId}`);
  expect(leadOpens({ id, event: { id: eventId, opens: false } })).toBe(`/leads/${id}`);
  expect(leadOpens({ id, event: null })).toBe(`/leads/${id}`);
  expect(leadOpens({ id })).toBe(`/leads/${id}`);
  expect(leadPath(id, eventId)).toBe(`/events/${eventId}`);
  expect(leadPath(id, null)).toBe(`/leads/${id}`);
});

it("holds for a lead's record link in a custom table", () => {
  const { recordRoute } = fieldRegistry.leads;
  expect(recordRoute!({ id, event: { id: eventId, opens: true } })).toBe(`/events/${eventId}`);
  expect(recordRoute!({ id })).toBe(`/leads/${id}`);
});

it("keeps the lead page only for an address that came from the Lead chip", () => {
  expect(asksForLeadPage(leadPageState)).toBe(true);
  // What the navigation trail adds beside it changes nothing.
  expect(asksForLeadPage({ ...leadPageState, navigationTrail: [] })).toBe(true);
  expect(asksForLeadPage({ navigationTrail: [] })).toBe(false);
  expect(asksForLeadPage(null)).toBe(false);
});
