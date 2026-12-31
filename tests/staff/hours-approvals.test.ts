import { describe, expect, it } from "vitest";
import { actorFor } from "../../shared/access";
import { mayApprove, onApprovalList, type ApprovalLine } from "../../shared/hours-approvals";

const captain = "captain", server = "server", manager = "manager";
const event = (of: Partial<ApprovalLine> = {}): ApprovalLine => ({ userId: server, eventId: "gala", captains: [captain], ...of });
const as = (userId: string, role = "part_time_staff") => actorFor(userId, role);

describe("who approves a line of hours", () => {
  it("is the event's captain for everyone else on it", () => {
    expect(mayApprove(as(captain), event())).toBe(true);
    expect(mayApprove(as(captain), event({ userId: null }))).toBe(true);
    expect(mayApprove(as("another server"), event())).toBe(false);
    expect(mayApprove(as(captain), event({ captains: ["someone else"] }))).toBe(false);
  });
  it("is either captain when the event has two", () => {
    expect(mayApprove(as("second"), event({ captains: [captain, "second"] }))).toBe(true);
  });
  it("is never the captain for their own hours, but a Sales Manager or an Admin", () => {
    const own = event({ userId: captain });
    expect(mayApprove(as(captain), own)).toBe(false);
    expect(mayApprove(as(manager, "sales_manager"), own)).toBe(true);
    expect(mayApprove(as("admin", "admin"), own)).toBe(true);
  });
  it("is a Sales Manager for hours with no event or no captain, and not for a captain's team", () => {
    expect(mayApprove(as(manager, "sales_manager"), event({ eventId: null, captains: [] }))).toBe(true);
    expect(mayApprove(as(manager, "sales_manager"), event({ captains: [] }))).toBe(true);
    expect(mayApprove(as(manager, "sales_manager"), event())).toBe(false);
  });
  it("is another Sales Manager or an Admin for a Sales Manager's own hours", () => {
    const own = event({ userId: manager, eventId: null, captains: [] });
    expect(mayApprove(as(manager, "sales_manager"), own)).toBe(false);
    expect(mayApprove(as("second", "sales_manager"), own)).toBe(true);
    expect(mayApprove(as("admin", "admin"), own)).toBe(true);
  });
  it("is an Admin or a Software Engineer for anything, their own hours too", () => {
    for (const role of ["admin", "software_engineer"]) expect(mayApprove(as("me", role), event({ userId: "me" }))).toBe(true);
  });
  it("is nobody of another role", () => {
    for (const role of ["technical", "salesperson", "kitchen_lead", "marketing"]) expect(mayApprove(as("me", role), event({ eventId: null, captains: [] }))).toBe(false);
  });
});

describe("whose list a line of hours is on", () => {
  it("is the captain's for their team, and not an Admin's or a Sales Manager's", () => {
    expect(onApprovalList(as(captain), event())).toBe(true);
    for (const role of ["admin", "software_engineer", "sales_manager"]) expect(onApprovalList(as("other", role), event())).toBe(false);
  });
  it("is the Admins' and Sales Managers' for a captain's own hours, no captain and no event", () => {
    for (const line of [event({ userId: captain }), event({ captains: [] }), event({ eventId: null, captains: [] })])
      for (const role of ["admin", "sales_manager"]) expect(onApprovalList(as("other", role), line)).toBe(true);
    expect(onApprovalList(as(captain), event({ userId: captain }))).toBe(false);
  });
  it("is an Admin's for their own hours, and never a Sales Manager's for theirs", () => {
    const own = event({ userId: "me", eventId: null, captains: [] });
    expect(onApprovalList(as("me", "admin"), own)).toBe(true);
    expect(onApprovalList(as("me", "sales_manager"), own)).toBe(false);
    // On a captain's event the captain approves the Admin's hours.
    expect(onApprovalList(as("me", "admin"), event({ userId: "me" }))).toBe(false);
  });
});
