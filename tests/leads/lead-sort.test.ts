import { expect, it } from "vitest";
import { sortLeads } from "../../src/features/leads/lead-sort";
import type { Lead } from "../../shared/leads";

// The Leads and Sales tables hold every matching lead, so a
// header click sorts them in the browser, the way the API's sort did.
const lead = (id: string, overrides: Partial<Lead>): Lead => ({
  id, name: "", email: "", phone: "", source: "", status: "inquiry", receivedAt: "2026-10-01T14:00:00.000Z",
  updatedAt: "2026-10-01T14:00:00.000Z", createdAt: "2026-10-01T14:00:00.000Z", guestCount: null, eventDate: null,
  location: "", eventType: "", budget: "", message: "", socialHandle: "", lostReason: "", firstRespondedAt: null, assignedSalespersonId: null,
  needsReview: false, ...overrides,
} as Lead);
const ids = (list: Lead[]) => list.map((entry) => entry.id);

const amy = lead("a1", { name: "amy", status: "negotiation", guestCount: 80, receivedAt: "2026-10-03T14:00:00.000Z", latestProposal: { id: "a0000000-0000-4000-8000-000000000001", leadId: "a0000000-0000-4000-8000-0000000000a1", eventId: "a0000000-0000-4000-8000-000000000002", title: "Wedding" } });
const zed = lead("a2", { name: "Zed", status: "inquiry", guestCount: null, receivedAt: "2026-10-01T14:00:00.000Z" });
const mid = lead("a3", { name: "Middle", status: "pitching", guestCount: 40, receivedAt: "2026-10-02T14:00:00.000Z", latestProposal: { id: "a0000000-0000-4000-8000-000000000003", leadId: "a0000000-0000-4000-8000-0000000000a3", eventId: "a0000000-0000-4000-8000-000000000004", title: "brunch" } });

it("sorts text ignoring case, both ways", () => {
  expect(ids(sortLeads([zed, amy, mid], "name", "asc"))).toEqual(["a1", "a3", "a2"]);
  expect(ids(sortLeads([zed, amy, mid], "name", "desc"))).toEqual(["a2", "a3", "a1"]);
});

it("sorts dates, numbers (missing lowest), pipeline order and derived columns", () => {
  expect(ids(sortLeads([zed, amy, mid], "receivedAt", "desc"))).toEqual(["a1", "a3", "a2"]);
  expect(ids(sortLeads([amy, zed, mid], "guestCount", "asc"))).toEqual(["a2", "a3", "a1"]);
  expect(ids(sortLeads([amy, zed, mid], "status", "asc"))).toEqual(["a2", "a3", "a1"]);
  expect(ids(sortLeads([amy, zed, mid], "latestProposal", "asc"))).toEqual(["a2", "a3", "a1"]);
});

it("breaks ties newest id first and sorts an added field by its value, without changing the input", () => {
  const list = [lead("b1", { name: "Same" }), lead("b2", { name: "Same" })];
  expect(ids(sortLeads(list, "name", "asc"))).toEqual(["b2", "b1"]);
  expect(ids(list)).toEqual(["b1", "b2"]);
  const custom = [lead("c1", { ["field_tier" as never]: "Gold" }), lead("c2", { ["field_tier" as never]: "bronze" })];
  expect(ids(sortLeads(custom, "field_tier", "asc"))).toEqual(["c2", "c1"]);
});

it("sorts by the lead's event and by its proposal total, a lead with neither first", () => {
  const event = (name: string) => ({ id: "e0000000-0000-4000-8000-000000000001", name, status: "pending" as const, canceled: false, opens: true, startsAt: "2026-12-05T17:00:00.000Z" });
  const rows = [lead("d1", { event: event("Park Ave gala"), proposalTotalCents: 0 }), lead("d2", { event: null, proposalTotalCents: null }), lead("d3", { event: event("brightside brunch"), proposalTotalCents: 250_000 })];
  expect(ids(sortLeads(rows, "event", "asc"))).toEqual(["d2", "d3", "d1"]);
  expect(ids(sortLeads(rows, "proposalTotal", "asc"))).toEqual(["d2", "d1", "d3"]);
});
