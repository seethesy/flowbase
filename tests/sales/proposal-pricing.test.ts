import { describe, expect, it } from "vitest";
import { formatCents, parseDollars, parsePercent, parseQuantity } from "../../shared/proposal-pricing";
import { legacyProposalRedirect, proposalPath } from "../../shared/proposals";

// Money, quantities and percentages as people type and read them.
describe("proposal pricing", () => {
  it("writes cents as dollars", () => {
    expect(formatCents(17500)).toBe("$175.00");
    expect(formatCents(-123456)).toBe("-$1,234.56");
  });

  it("reads typed prices, quantities and percentages", () => {
    expect(parseDollars("$1,250.5")).toBe(125050);
    expect(parseDollars("25")).toBe(2500);
    expect(parseDollars("")).toBeNull();
    expect(parseDollars("abc")).toBeUndefined();
    expect(parseDollars("1.234")).toBeUndefined();
    expect(parseQuantity("2.5")).toBe(2.5);
    expect(parseQuantity("-1")).toBeUndefined();
    expect(parsePercent("8.875%")).toBe(8.875);
    expect(parsePercent("101")).toBeUndefined();
  });
});

// Every proposal opens its own page; old drawer links land there.
describe("proposal page links", () => {
  it("maps ?proposal= to the proposal's page", () => {
    expect(proposalPath("p1")).toBe("/proposals/p1");
    expect(legacyProposalRedirect("?proposal=abc&tab=files")).toBe("/proposals/abc");
    expect(legacyProposalRedirect("?tab=files")).toBeNull();
    expect(legacyProposalRedirect("?proposal=")).toBeNull();
    expect(legacyProposalRedirect("")).toBeNull();
  });
});
