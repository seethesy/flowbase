// @vitest-environment node
import { describe, expect, it } from "vitest";
import { draftMissing, draftUnfinished, placeholderKey } from "../../shared/proposal-drafts";

// The details a template's [placeholders] stand for, and when a Word draft is
// still Unfinished.
describe("proposal template placeholders", () => {
  it("knows the template's wordings", () => {
    expect(placeholderKey("# of Guests")).toBe("guestCount");
    expect(placeholderKey("Client Name:")).toBe("clientName");
    expect(placeholderKey("EVENT DATE")).toBe("date");
    expect(placeholderKey("Menu option")).toBeUndefined();
    // The record's event type, budget and salesperson too.
    expect(placeholderKey("Event Type")).toBe("eventType");
    expect(placeholderKey("Budget:")).toBe("budget");
    expect(placeholderKey("Sales Rep")).toBe("salesperson");
  });

  it("is Unfinished while a detail or a placeholder is missing", () => {
    const complete = { clientName: "O", phone: "1", email: "e", location: "l", date: "d", duration: "4 hours", guestCount: "120" };
    expect(draftMissing({ eventTitle: "Fall gala", clientName: "Olivia & Co.", guestCount: "120", date: "November 14, 2026" }))
      .toEqual(["phone", "email", "location", "duration"]);
    expect(draftUnfinished({ values: complete, unfilled: [] })).toBe(false);
    expect(draftUnfinished({ values: complete, unfilled: ["Menu option"] })).toBe(true);
    expect(draftUnfinished({ values: { ...complete, phone: " " }, unfilled: [] })).toBe(true);
  });
});
