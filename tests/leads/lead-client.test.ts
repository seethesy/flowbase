import { describe, expect, it } from "vitest";
import { leadClientName, leadEventLabel, leadHasWarnings } from "../../src/features/leads/lead-client";

// The Leads and Sales tables' Client and Event columns.
const row = (overrides: { clientName?: string | null; name?: string; eventName?: string; eventType?: string; title?: string }) => ({
  clientName: overrides.clientName ?? null,
  name: overrides.name ?? "",
  eventName: overrides.eventName,
  eventType: overrides.eventType ?? "",
  latestEvent: overrides.title === undefined ? null : { id: "a0000000-0000-4000-8000-000000000001", title: overrides.title, startsAt: "2026-12-05T17:00:00.000Z" },
});

describe("Client column", () => {
  it("shows the event's client first", () => {
    expect(leadClientName(row({ clientName: "Juniper & Co.", name: "" }))).toBe("Juniper & Co.");
  });
  it("falls back to the contact's name, else nothing", () => {
    expect(leadClientName(row({ name: "Maya Ortiz" }))).toBe("Maya Ortiz");
    expect(leadClientName(row({ name: "  ", clientName: " " }))).toBeNull();
  });
});

describe("Row warnings", () => {
  it("marks a row only when the record has a warning not dismissed", () => {
    expect(leadHasWarnings({ warnings: [] })).toBe(false);
    expect(leadHasWarnings({})).toBe(false);
    expect(leadHasWarnings({ warnings: [{ kind: "needs_review", causes: ["no_date"] }] })).toBe(true);
  });
});

describe("Event column", () => {
  it("keeps a real event name", () => {
    expect(leadEventLabel(row({ name: "Maya Ortiz", title: "Ortiz wedding" }))).toBe("Ortiz wedding");
  });
  it("shows the event type or Inquiry (null) instead of the person's name", () => {
    expect(leadEventLabel(row({ name: "Maya Ortiz", title: "Maya Ortiz" }))).toBeNull();
    expect(leadEventLabel(row({ name: "maya ortiz ", title: "Maya Ortiz", eventType: "Wedding" }))).toBe("Wedding");
    expect(leadEventLabel(row({ name: "", title: "New inquiry" }))).toBeNull();
    expect(leadEventLabel(row({ name: "", eventName: "" }))).toBeNull();
  });
});
