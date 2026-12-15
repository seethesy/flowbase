import { describe, expect, it } from "vitest";
import {
  eventStatusLabelFor,
  internalArchiveText,
  internalArchiveTotal,
  internalStatusFor,
  isInternalStatus,
} from "../../shared/core-records";

// An internal event's statuses and the sales records that archive
// when Internal is turned on.
describe("internal event statuses", () => {
  it("shows Scheduled, Done and Canceled for an internal event only", () => {
    expect(eventStatusLabelFor({ internal: true, status: "closed" })).toBe("Scheduled");
    expect(eventStatusLabelFor({ internal: true, status: "finished" })).toBe("Done");
    expect(eventStatusLabelFor({ internal: true, status: "lost" })).toBe("Canceled");
    expect(eventStatusLabelFor({ internal: false, status: "closed" })).toBe("Closed");
  });

  it("moves any other status to Scheduled when Internal is turned on", () => {
    expect(internalStatusFor("inquiry")).toBe("closed");
    expect(internalStatusFor("negotiation")).toBe("closed");
    expect(internalStatusFor("finished")).toBe("finished");
    expect(internalStatusFor("lost")).toBe("lost");
    expect(isInternalStatus("closing")).toBe(false);
  });
});

describe("internal archive confirm text", () => {
  it("names each kind with its count", () => {
    const none = { proposals: 0, invoices: 0, paymentScheduleItems: 0, payments: 0 };
    expect(internalArchiveTotal(none)).toBe(0);
    expect(internalArchiveText({ ...none, proposals: 1, payments: 1 })).toBe("1 proposal and 1 payment");
    expect(internalArchiveText({ proposals: 2, invoices: 1, paymentScheduleItems: 3, payments: 0 }))
      .toBe("2 proposals, 1 invoice and 3 scheduled payments");
  });
});
