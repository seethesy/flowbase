import { describe, expect, it } from "vitest";
import { blanksOnly, changesForEvent, changesForLead, sharedChanges, sharedOfEvent, sharedOfLead, type SharedDetails } from "../../worker/records/leads/shared-details";

// The details a lead and its event hold together, and what a save of one writes
// to the other.
const clientId = "c0000000-0000-4000-8000-000000000001";
const contactId = "c0000000-0000-4000-8000-0000000000a1";
const venueId = "f0000000-0000-4000-8000-000000000001";
const details: SharedDetails = {
  title: "Ortiz wedding", clientId, pocContactId: contactId, date: "2026-11-14", startTime: "17:30", endTime: "22:00",
  venueId, address: "1 Example Street", guestCount: 80, eventType: "Wedding", foodServiceStyle: "Plated",
};
const client = { internal: false };
const internal = { internal: true };
const changed = (values: Partial<SharedDetails>): SharedDetails => ({ ...details, ...values });

describe("the details a lead and its event share", () => {
  it("are the name, client, date, times, venue, address, guests, type and service style, read alike from either", () => {
    const lead = {
      eventName: "Ortiz wedding", name: "Maya Ortiz", clientId, pocContactId: contactId, eventDate: "2026-11-14", startTime: "17:30", endTime: "22:00",
      venueId, location: "1 Example Street", guestCount: 80, eventType: "Wedding", foodServiceStyle: "Plated",
    };
    const event = {
      title: "Ortiz wedding", clientId, pocContactId: contactId, startsAt: new Date("2026-11-14T22:30:00Z"), endsAt: new Date("2026-11-15T03:00:00Z"),
      dateTbd: false, venueId, address: "1 Example Street", guestCount: 80, eventType: "Wedding", foodServiceStyle: "Plated",
    };
    expect(sharedOfLead(lead)).toEqual(details);
    expect(sharedOfEvent(event)).toEqual(details);
    // An event with no date yet has a stand-in one, which is nobody's.
    expect(sharedOfEvent({ ...event, dateTbd: true }).date).toBeNull();
  });

  it("only what a save changed is written, a client always with its point of contact", () => {
    expect(sharedChanges(details, details)).toEqual({});
    expect(sharedChanges(details, changed({ guestCount: 120 }))).toEqual({ guestCount: 120 });
    expect(sharedChanges(details, changed({ pocContactId: null }))).toEqual({ clientId, pocContactId: null });
  });

  it("the event takes the lead's changes, but keeps the date and start time cleared on the lead", () => {
    expect(changesForEvent(details, changed({ date: "2026-12-01", guestCount: 120 }), client)).toEqual({ date: "2026-12-01", guestCount: 120 });
    expect(changesForEvent(details, changed({ date: null, startTime: null, endTime: null }), client)).toEqual({});
    expect(changesForEvent(details, changed({ endTime: null }), client)).toEqual({ endTime: null });
  });

  it("the lead takes the event's changes in its own fields", () => {
    expect(changesForLead(details, changed({ title: "Ortiz gala", date: "2026-12-01", address: "2 Example Street" }), client, { startTime: "17:30" }))
      .toEqual({ eventName: "Ortiz gala", eventDate: "2026-12-01", location: "2 Example Street" });
    // An end time needs a start: a lead with none yet takes both.
    expect(changesForLead(details, changed({ endTime: "23:00" }), client, { startTime: null })).toEqual({ startTime: "17:30", endTime: "23:00" });
  });

  it("a merge gives the event only what it has nothing of: no date yet, no guests, no client", () => {
    const event = {
      title: "Maya Ortiz", clientId: null, pocContactId: null, startsAt: new Date("2026-11-14T17:00:00Z"), endsAt: null,
      dateTbd: true, venueId: null, address: "1 Example Street", guestCount: null, eventType: "Wedding", foodServiceStyle: "",
    };
    const before = changed({ title: "Maya Ortiz", clientId: null, pocContactId: null, date: null, startTime: null, endTime: null, venueId: null, guestCount: null, eventType: "", address: "" });
    const wanted = { title: "Ortiz wedding", clientId, pocContactId: contactId, date: "2026-12-01", startTime: "17:30", address: "2 Example Street", guestCount: 80, eventType: "Gala", foodServiceStyle: "Plated" };
    expect(blanksOnly(wanted, before, event)).toEqual({ title: "Ortiz wedding", clientId, pocContactId: contactId, date: "2026-12-01", startTime: "17:30", guestCount: 80, foodServiceStyle: "Plated" });
    // An event with its own name, date and client keeps them.
    expect(blanksOnly(wanted, before, { ...event, title: "Autumn dinner", dateTbd: false, clientId })).toEqual({ guestCount: 80, foodServiceStyle: "Plated" });
  });

  it("an internal event shares no client and no type", () => {
    const after = changed({ clientId: null, pocContactId: null, eventType: "Internal", venueId: null });
    expect(changesForLead(details, after, internal, { startTime: "17:30" })).toEqual({ venueId: null });
    expect(changesForEvent(details, changed({ clientId: null, pocContactId: null, eventType: "Gala", venueId: null }), internal)).toEqual({ venueId: null });
  });
});
