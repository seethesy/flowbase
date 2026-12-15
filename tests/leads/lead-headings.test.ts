import { describe, expect, it } from "vitest";
import { eventStatuses } from "../../shared/core-records";
import {
  eventsHeadingStatuses,
  leadsHeadingDefaultStatuses,
  leadsHeadingStatuses,
  salesHeadingDefaultStatuses,
  salesHeadingStatuses,
} from "../../shared/leads";

// Each heading lists its own statuses, from one shared definition the
// UI and the list endpoints both use.
describe("heading status sets", () => {
  it("Leads › Overview is Inquiry and Pitching only", () => {
    expect([...leadsHeadingStatuses]).toEqual(["inquiry", "pitching"]);
    expect([...leadsHeadingDefaultStatuses]).toEqual(["inquiry", "pitching"]);
  });
  it("Sales › Overview is everything else, with Lost behind the status filter", () => {
    expect([...salesHeadingStatuses]).toEqual(eventStatuses.filter((status) => status !== "inquiry" && status !== "pitching"));
    expect(salesHeadingStatuses).toContain("lost");
    expect(salesHeadingDefaultStatuses).not.toContain("lost");
    expect([...salesHeadingDefaultStatuses]).toEqual(salesHeadingStatuses.filter((status) => status !== "lost"));
  });
  it("the Events heading is Negotiation onward", () => {
    expect([...eventsHeadingStatuses]).toEqual(["negotiation", "closing", "closed", "finished"]);
  });
  it("Leads and Sales between them cover every status once", () => {
    expect([...leadsHeadingStatuses, ...salesHeadingStatuses].sort()).toEqual([...eventStatuses].sort());
  });
});
