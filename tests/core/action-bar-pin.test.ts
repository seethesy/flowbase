import { describe, expect, it } from "vitest";
import { activeRow, isPinnedPage, pageRecord, pinTargetSchema, shortPinName } from "../../shared/action-bar-pin";

// Which record a page belongs to, which menu row it is, and the bar's
// short name for the pinned record.
const lead = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const proposal = "33333333-3333-4333-8333-333333333333";
const beo = "44444444-4444-4444-8444-444444444444";
const other = "55555555-5555-4555-8555-555555555555";
const pin = { leadId: lead, eventId: event, proposalIds: [proposal] };

describe("pageRecord", () => {
  it("names the lead, event or proposal a page belongs to", () => {
    expect(pageRecord(`/leads/${lead}`)).toEqual({ kind: "lead", id: lead });
    expect(pageRecord(`/leads/${lead}/proposal`)).toEqual({ kind: "lead", id: lead });
    expect(pageRecord(`/events/${event}`)).toEqual({ kind: "event", id: event });
    expect(pageRecord(`/events/${event}/operations`)).toEqual({ kind: "event", id: event });
    expect(pageRecord(`/events/${event}/beo/${beo}/edit`)).toEqual({ kind: "event", id: event });
    expect(pageRecord(`/kitchen/events/${event}`)).toEqual({ kind: "event", id: event });
    expect(pageRecord(`/proposals/${proposal}/edit`)).toEqual({ kind: "proposal", id: proposal });
  });
  it("is null on any other page", () => {
    for (const path of ["/", "/leads", "/leads/contracts", "/leads/payment", "/events/overview", "/events/beos", "/tasks/all", "/proposals", `/clients/${lead}`])
      expect(pageRecord(path)).toBeNull();
  });
});

describe("activeRow and isPinnedPage", () => {
  it("highlights the row for the page being viewed", () => {
    expect(activeRow(pin, `/leads/${lead}`)).toBe("lead");
    expect(activeRow(pin, `/proposals/${proposal}`)).toBe("proposal");
    expect(activeRow(pin, `/events/${event}`)).toBe("event");
    expect(activeRow(pin, `/events/${event}/beo/${beo}`)).toBe("beo");
    expect(activeRow(pin, `/kitchen/events/${event}`)).toBe("kitchen_menu");
  });
  it("highlights nothing on the operations page, which no row opens", () => {
    expect(activeRow(pin, `/events/${event}/operations`)).toBeNull();
  });
  it("highlights nothing on another record's page or an unrelated page", () => {
    expect(activeRow(pin, `/events/${other}`)).toBeNull();
    expect(activeRow(pin, "/tasks/all")).toBeNull();
  });
  it("treats a lead and the event made from it as one pin", () => {
    expect(isPinnedPage(pin, { kind: "lead", id: lead })).toBe(true);
    expect(isPinnedPage(pin, { kind: "event", id: event })).toBe(true);
    expect(isPinnedPage(pin, { kind: "proposal", id: proposal })).toBe(true);
    expect(isPinnedPage(pin, { kind: "event", id: other })).toBe(false);
    expect(isPinnedPage({ leadId: null, eventId: event, proposalIds: [] }, { kind: "lead", id: lead })).toBe(false);
  });
});

describe("shortPinName", () => {
  it("keeps a short name and cuts a long one with an ellipsis", () => {
    expect(shortPinName("Fall gala")).toBe("Fall gala");
    expect(shortPinName("  Fall gala  ")).toBe("Fall gala");
    const cut = shortPinName("Harbor View anniversary dinner");
    expect(cut.endsWith("…")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(18);
  });
});

describe("pinTargetSchema", () => {
  it("takes a lead, event or proposal id and nothing else", () => {
    expect(pinTargetSchema.safeParse({ kind: "event", id: event }).success).toBe(true);
    expect(pinTargetSchema.safeParse({ kind: "client", id: event }).success).toBe(false);
    expect(pinTargetSchema.safeParse({ kind: "lead", id: "not-a-uuid" }).success).toBe(false);
    expect(pinTargetSchema.safeParse({ kind: "lead", id: lead, extra: 1 }).success).toBe(false);
  });
});
