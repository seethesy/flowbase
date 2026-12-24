import { describe, expect, it } from "vitest";
import { leadUpdateSchema, type Lead } from "../../shared/leads";
import { badLostBudget, leadChanges, leadDraft, leadSave } from "../../src/features/leads/lead-edit";

// The lead page's Edit mode sends only what changed, as the update API takes
// it; the API takes every editable field and refuses calculated ones.
const lead: Lead = {
  id: "b0000000-0000-4000-8000-000000000001",
  receivedAt: "2026-10-20T14:30:00.000Z",
  channel: "webhook",
  source: "Bark",
  sourceLeadId: "bark-1001",
  sourceLeadUrl: "https://bark.example/leads/1001",
  socialHandle: "",
  purchased: true,
  name: "Maya Ortiz",
  email: "maya@example.com",
  phone: "(202) 555-0142",
  eventDate: "2026-11-14",
  guestCount: 80,
  location: "Brooklyn, NY",
  eventType: "Wedding",
  budget: "$12,000",
  message: "Plated dinner for 80.",
  status: "lost",
  eventName: "Ortiz wedding",
  latestEvent: { id: "e0000000-0000-4000-8000-000000000001", title: "Ortiz wedding", startsAt: "2026-11-14T22:00:00.000Z" },
  notes: null,
  lostReason: "Went elsewhere",
  firstRespondedAt: null,
  firstResponseSeconds: null,
  assignedSalespersonId: null,
  convertedClientId: null,
  convertedEventId: null,
  needsReview: false,
  mergedIntoLeadId: null,
  archivedAt: null,
  createdAt: "2026-10-20T14:30:00.000Z",
  updatedAt: "2026-10-20T14:30:00.000Z",
};

describe("the lead page's Edit mode", () => {
  it("starts from the stored values", () => {
    expect(leadDraft(lead)).toMatchObject({
      budget: "$12,000",
      sourceLeadUrl: "https://bark.example/leads/1001",
      foodServiceStyle: "",
      venueId: "",
      eventName: "Ortiz wedding",
      eventType: "Wedding",
      eventDate: "2026-11-14",
      eventTime: "",
      eventEndTime: "",
      guestCount: "80",
      location: "Brooklyn, NY",
    });
  });

  it("sends the event's details; an emptied date, time or count clears it", () => {
    const before = leadDraft({ ...lead, eventTime: "17:30" });
    const changes = leadChanges(before, { ...before, eventName: " Ortiz gala ", eventType: "Gala", eventDate: "2026-12-01", eventTime: "18:00", guestCount: "120", location: " Queens " });
    expect(changes).toEqual({ eventName: "Ortiz gala", eventType: "Gala", eventDate: "2026-12-01", eventTime: "18:00", guestCount: 120, location: "Queens" });
    expect(leadUpdateSchema.safeParse(changes).success).toBe(true);
    const cleared = leadChanges(before, { ...before, eventDate: "", eventTime: "", guestCount: "" });
    expect(cleared).toEqual({ eventDate: null, eventTime: null, guestCount: null });
    expect(leadUpdateSchema.safeParse(cleared).success).toBe(true);
  });

  it("clears the end time with the start time, and sends a venue, its address and the service style", () => {
    const venueId = "f0000000-0000-4000-8000-000000000001";
    const before = leadDraft({ ...lead, eventTime: "17:30", eventEndTime: "22:00" });
    expect(leadChanges(before, { ...before, eventTime: "" })).toEqual({ eventTime: null, eventEndTime: null });
    expect(leadChanges(before, { ...before, eventEndTime: "23:00" })).toEqual({ eventEndTime: "23:00" });
    const changes = leadChanges(before, { ...before, venueId, location: "1 Example Street", foodServiceStyle: "Plated" });
    expect(changes).toEqual({ venueId, location: "1 Example Street", foodServiceStyle: "Plated" });
    expect(leadUpdateSchema.safeParse(changes).success).toBe(true);
    expect(leadChanges({ ...before, venueId }, { ...before, venueId: "" })).toEqual({ venueId: null });
  });

  it("sends nothing when nothing changed", () => {
    expect(leadChanges(leadDraft(lead), leadDraft(lead))).toEqual({});
  });

  it("sends the changed fields with the values they had, and nothing at all when none changed", () => {
    const before = leadDraft({ ...lead, eventTime: "17:30", eventEndTime: "22:00" });
    expect(leadSave(before, before)).toBeNull();
    const save = leadSave(before, { ...before, guestCount: "120", eventTime: "", source: "Referral" });
    expect(save).toEqual({
      guestCount: 120, eventTime: null, eventEndTime: null, source: "Referral",
      was: { guestCount: 80, eventTime: "17:30", eventEndTime: "22:00", source: "Bark" },
    });
    expect(leadUpdateSchema.safeParse(save).success).toBe(true);
  });

  it("sends a picked client, and a phone typed over the client's as the client's", () => {
    const clientId = "c0000000-0000-4000-8000-000000000001";
    const before = leadDraft(lead);
    expect(leadSave(before, { ...before, clientId })).toEqual({ clientId, was: { clientId: null } });
    const contact = { phone: "2025550199", was: { phone: "2025550142" } };
    const save = leadSave(before, { ...before, contact });
    expect(save).toEqual({ clientContact: contact });
    expect(leadUpdateSchema.safeParse(save).success).toBe(true);
  });

  it("sends each changed field in the API's shape, and the API accepts them", () => {
    const before = leadDraft(lead);
    const after = {
      ...before,
      name: " Maya O. ",
      budget: " $3–5k ",
      message: "Buffet now.",
      source: "Referral",
      sourceLeadUrl: "https://bark.example/leads/2002",
    };
    const changes = leadChanges(before, after);
    expect(changes).toEqual({
      name: "Maya O.",
      // The budget as typed (trimmed).
      budget: "$3–5k",
      message: "Buffet now.",
      source: "Referral",
      sourceLeadUrl: "https://bark.example/leads/2002",
    });
    expect(leadUpdateSchema.safeParse(changes).success).toBe(true);
  });

  it("sends what changed of a loss: its budget in cents, an emptied field as nothing", () => {
    const before = leadDraft({ ...lead, lostCategory: "Price", lostCompetitor: "Example Catering", lostBudgetCents: 500_000 });
    expect(before).toMatchObject({ lostCategory: "Price", lostCompetitor: "Example Catering", lostBudget: "$5,000.00", lostReason: "Went elsewhere" });
    const save = leadSave(before, { ...before, lostCategory: "", lostBudget: "7,250.50", lostReason: " Chose a buffet. " });
    expect(save).toEqual({
      lostCategory: "", lostBudgetCents: 725_050, lostReason: "Chose a buffet.",
      was: { lostCategory: "Price", lostBudgetCents: 500_000, lostReason: "Went elsewhere" },
    });
    expect(leadUpdateSchema.safeParse(save).success).toBe(true);
    expect(leadChanges(before, { ...before, lostBudget: "" })).toEqual({ lostBudgetCents: null });
    expect(["", "5,000", "$5,000.25"].some((lostBudget) => badLostBudget({ ...before, lostBudget }))).toBe(false);
    expect(["five", "-5", "1.234"].every((lostBudget) => badLostBudget({ ...before, lostBudget }))).toBe(true);
  });

  it("takes any budget text up to 200 characters", () => {
    expect(leadUpdateSchema.safeParse({ budget: "around $40/person" }).success).toBe(true);
    expect(leadUpdateSchema.safeParse({ budget: "" }).success).toBe(true);
    expect(leadUpdateSchema.safeParse({ budget: "x".repeat(201) }).success).toBe(false);
    expect(leadUpdateSchema.safeParse({ budgetCents: 100 }).success).toBe(false);
  });

  it("refuses calculated values and unknown fields", () => {
    for (const calculated of [{ firstResponseSeconds: 60 }, { firstRespondedAt: lead.receivedAt }, { needsReview: true }, { latestEvent: null }, { status: "pitching" }])
      expect(leadUpdateSchema.safeParse(calculated).success).toBe(false);
    expect(leadUpdateSchema.safeParse({ sourceLeadUrl: "not a link" }).success).toBe(false);
    expect(leadUpdateSchema.safeParse({ sourceLeadUrl: "" }).success).toBe(true);
    expect(leadUpdateSchema.safeParse({ source: " " }).success).toBe(false);
  });
});
