import { describe, expect, it } from "vitest";
import { draftOf, isInternalDraft, withEventType } from "../../src/features/events/event-form";

// New event and the event page's Edit: the event type decides whether the
// event is internal, and the client follows it.
describe("choosing an event type", () => {
  const withClient = { ...draftOf(), eventType: "Wedding", clientId: "client-1", pocContactId: "contact-1" };

  it("Internal clears the client and point of contact", () => {
    const internal = withEventType(withClient, "Internal");
    expect(internal).toMatchObject({ eventType: "Internal", clientId: "", pocContactId: null });
    expect(isInternalDraft(internal)).toBe(true);
  });

  it("another type, or none, after Internal leaves Client empty for a pick", () => {
    const internal = withEventType(withClient, "Internal");
    expect(withEventType(internal, "Corporate")).toMatchObject({ eventType: "Corporate", clientId: "", pocContactId: null });
    expect(isInternalDraft(withEventType(internal, ""))).toBe(false);
  });

  it("between two client types keeps the client", () => {
    expect(withEventType(withClient, "Corporate")).toMatchObject({ eventType: "Corporate", clientId: "client-1", pocContactId: "contact-1" });
  });

  it("a draft carries no separate Internal flag", () => {
    expect(draftOf()).not.toHaveProperty("internal");
  });
});
