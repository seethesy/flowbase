import { describe, expect, it } from "vitest";
import { leadClientName, leadLabel, leadHasWarnings } from "../../src/features/leads/lead-client";

// The Leads and Sales tables' Client and Lead columns.
const row = (overrides: { clientName?: string | null; name?: string; eventName?: string; eventType?: string }) => ({
  clientName: overrides.clientName ?? null,
  name: overrides.name ?? "",
  eventName: overrides.eventName,
  eventType: overrides.eventType ?? "",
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

describe("Lead column", () => {
  it("keeps a real event name", () => {
    expect(leadLabel(row({ name: "Maya Ortiz", eventName: "Ortiz wedding" }))).toBe("Ortiz wedding");
  });
  it("shows the event type or Inquiry (null) instead of the person's name", () => {
    expect(leadLabel(row({ name: "Maya Ortiz", eventName: "Maya Ortiz" }))).toBeNull();
    expect(leadLabel(row({ name: "maya ortiz ", eventName: "Maya Ortiz", eventType: "Wedding" }))).toBe("Wedding");
    expect(leadLabel(row({ name: "", eventName: "New inquiry" }))).toBeNull();
    expect(leadLabel(row({ name: "", eventName: "" }))).toBeNull();
  });
});
