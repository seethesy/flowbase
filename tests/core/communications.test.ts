import { describe, expect, it } from "vitest";
import { communicationInputSchema, followUpOverdue, followUpStart } from "../../shared/communications";

describe("where the next follow-up starts", () => {
  it("is tomorrow at the current New York time, to the nearest 15 minutes", () => {
    expect(followUpStart(new Date("2026-12-22T20:22:00Z"))).toEqual({ date: "2026-12-23", time: "15:15" });
    expect(followUpStart(new Date("2026-12-22T20:23:00Z"))).toEqual({ date: "2026-12-23", time: "15:30" });
    expect(followUpStart(new Date("2026-12-31T14:00:00Z"))).toEqual({ date: "2027-01-01", time: "09:00" });
  });

  it("stays on tomorrow just before midnight", () => {
    expect(followUpStart(new Date("2026-12-23T04:58:00Z"))).toEqual({ date: "2026-12-23", time: "23:45" });
  });

  it("moves an hour on from a time the clocks skip", () => {
    // 2:30 AM on Saturday; Sunday jumps from 2:00 to 3:00.
    expect(followUpStart(new Date("2026-03-07T07:30:00Z"))).toEqual({ date: "2026-03-08", time: "03:30" });
  });
});

describe("the follow-up sent to the API", () => {
  const input = { leadId: "a0000000-0000-4000-8000-000000000001", kind: "call", summary: "Call back" };
  it("is due at 5 PM when a date comes without a time", () => {
    expect(communicationInputSchema.parse({ ...input, followUpDate: "2026-12-23" }).followUpTime).toBe("17:00");
  });
  it("refuses a time that day doesn't have", () => {
    expect(communicationInputSchema.safeParse({ ...input, followUpDate: "2026-03-08", followUpTime: "02:30" }).success).toBe(false);
    expect(communicationInputSchema.safeParse({ ...input, followUpDate: "2026-03-08", followUpTime: "25:00" }).success).toBe(false);
  });
});

it("a follow-up is overdue once its time has passed with its task still open", () => {
  const due = { state: "due", taskId: null, dueAt: "2026-12-22T20:30:00.000Z", dueHasTime: true, people: [] } as const;
  expect(followUpOverdue({ ...due, people: [] }, new Date("2026-12-22T20:29:00Z"))).toBe(false);
  expect(followUpOverdue({ ...due, people: [] }, new Date("2026-12-22T20:31:00Z"))).toBe(true);
  expect(followUpOverdue({ ...due, dueAt: null, people: [] }, new Date("2026-12-22T20:31:00Z"))).toBe(false);
  expect(followUpOverdue({ state: "done", taskId: null, doneAt: null, doneBy: "" }, new Date("2026-12-22T20:31:00Z"))).toBe(false);
});
