import { describe, expect, it } from "vitest";
import {
  bookedEventStatuses,
  defaultEventStatus,
  eventStatusLabels,
  eventStatusSchema,
  eventStatuses,
  internalStatusLabels,
  internalEventStatuses,
  internalStatusFor,
  listedEventStatuses,
} from "../../shared/core-records";
import {
  eventStatusForLead,
  eventsHeadingStatuses,
  hasEventAt,
  leadStatusForEvent,
  leadStatusLabels,
  leadStatusSchema,
  leadStatusTransitions,
  leadStatuses,
  leadsHeadingDefaultStatuses,
  leadsHeadingStatuses,
  salesHeadingDefaultStatuses,
  salesHeadingStatuses,
} from "../../shared/leads";

// A lead and an event each have their own statuses, from one shared definition
// the UI and the endpoints both use.
describe("lead and event statuses", () => {
  it("a lead runs Inquiry to Closed, or Lost", () => {
    expect([...leadStatuses]).toEqual(["inquiry", "pitching", "p_creation", "p_sent", "negotiation", "closing", "closed", "lost"]);
    expect(leadStatuses.map((status) => leadStatusLabels[status])).toEqual(["Inquiry", "Pitching", "P Creation", "P Sent", "Negotiation", "Closing", "Closed", "Lost"]);
    expect(leadStatusSchema.safeParse("finished").success).toBe(false);
  });
  it("an event is Pending, Preparation or Finished, with Canceled kept out of lists", () => {
    expect([...eventStatuses]).toEqual(["pending", "preparation", "finished", "canceled"]);
    expect(eventStatuses.map((status) => eventStatusLabels[status])).toEqual(["Pending", "Preparation", "Finished", "Canceled"]);
    expect([...listedEventStatuses]).toEqual(["pending", "preparation", "finished"]);
    expect([...bookedEventStatuses]).toEqual(["preparation", "finished"]);
    expect([...eventsHeadingStatuses]).toEqual(["pending", "preparation", "finished"]);
    for (const old of ["inquiry", "closing", "closed", "lost"]) expect(eventStatusSchema.safeParse(old).success).toBe(false);
  });
  it("an event made without a lead starts at Preparation", () => {
    expect(defaultEventStatus).toBe("preparation");
  });
  it("an internal event reads Scheduled, Done or Canceled", () => {
    expect([...internalEventStatuses]).toEqual(["preparation", "finished", "canceled"]);
    expect(internalEventStatuses.map((status) => internalStatusLabels[status])).toEqual(["Scheduled", "Done", "Canceled"]);
    expect(internalStatusFor("pending")).toBe("preparation");
    expect(internalStatusFor("finished")).toBe("finished");
    expect(internalStatusFor("canceled")).toBe("canceled");
  });
  it("a lead has an event at Closing and Closed, and the two statuses follow each other", () => {
    expect(leadStatuses.filter(hasEventAt)).toEqual(["closing", "closed"]);
    expect(eventStatusForLead("closing")).toBe("pending");
    expect(eventStatusForLead("closed")).toBe("preparation");
    for (const status of ["inquiry", "negotiation", "lost"] as const) expect(eventStatusForLead(status)).toBe("canceled");
    expect(leadStatusForEvent("pending")).toBe("closing");
    expect(leadStatusForEvent("preparation")).toBe("closed");
    expect(leadStatusForEvent("finished")).toBeNull();
    expect(leadStatusForEvent("canceled")).toBeNull();
  });
  it("Closed comes only from Closing, and Closed and Lost are final in the lead lists", () => {
    for (const from of leadStatuses) expect(leadStatusTransitions[from].includes("closed")).toBe(from === "closing");
    expect(leadStatusTransitions.closed).toEqual([]);
    expect(leadStatusTransitions.lost).toEqual([]);
  });
});

describe("heading status sets", () => {
  it("Leads › Overview is Inquiry and Pitching only", () => {
    expect([...leadsHeadingStatuses]).toEqual(["inquiry", "pitching"]);
    expect([...leadsHeadingDefaultStatuses]).toEqual(["inquiry", "pitching"]);
  });
  it("Sales › Overview is everything else, with Lost behind the status filter", () => {
    expect([...salesHeadingStatuses]).toEqual(leadStatuses.filter((status) => status !== "inquiry" && status !== "pitching"));
    expect(salesHeadingStatuses).toContain("lost");
    expect([...salesHeadingDefaultStatuses]).toEqual(salesHeadingStatuses.filter((status) => status !== "lost"));
  });
  it("Leads and Sales between them cover every lead status once", () => {
    expect([...leadsHeadingStatuses, ...salesHeadingStatuses].sort()).toEqual([...leadStatuses].sort());
  });
});
