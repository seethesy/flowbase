import { describe, expect, it } from "vitest";
import {
  formatCents,
  lineTotalCents,
  parseDollars,
  parsePercent,
  parseQuantity,
  pricedFromMapping,
  pricingOf,
  pricingTotals,
  proposalGenerateSchema,
} from "../../shared/proposal-pricing";
import { legacyProposalRedirect, proposalPath, proposalUploadRefusal } from "../../shared/proposals";
import { draftTotals, lineDraftsOf, percentRowsOf, pricedLinesOf } from "../../src/features/sales/proposal-edit-fields";

// Priced line items with automatic totals; percentage rows.
describe("proposal pricing", () => {
  const line = (id: string, quantity: number | null, unitPriceCents: number | null) => ({ id, quantity, unitPriceCents });

  it("3 × $25.00 and 1 × $100.00 total $175.00", () => {
    const totals = pricingTotals([line("a", 3, 2500), line("b", 1, 10000)]);
    expect(totals.lineTotals.get("a")).toBe(7500);
    expect(totals.lineTotals.get("b")).toBe(10000);
    expect(totals.subtotalCents).toBe(17500);
    expect(totals.totalCents).toBe(17500);
    expect(formatCents(totals.totalCents)).toBe("$175.00");
  });

  it("counts a missing price as $0 and flags it; decimals round to the cent", () => {
    const totals = pricingTotals([line("a", 2, null), line("b", 1.5, 333), line("c", null, 1250)]);
    expect(totals.unpriced).toEqual(["a"]);
    expect(totals.lineTotals.get("a")).toBe(0);
    expect(lineTotalCents(line("b", 1.5, 333))).toBe(500);
    // No quantity counts as one.
    expect(totals.lineTotals.get("c")).toBe(1250);
    expect(totals.subtotalCents).toBe(1750);
  });

  it("percentage rows are worked out on the subtotal and added to the total", () => {
    const totals = pricingTotals([line("a", 1, 17500)], [{ id: "tax", percent: 8.875 }, { id: "fee", percent: 20 }]);
    expect(totals.percentTotals.get("tax")).toBe(1553);
    expect(totals.percentTotals.get("fee")).toBe(3500);
    expect(totals.totalCents).toBe(17500 + 1553 + 3500);
    expect(pricingOf([], [])).toEqual({ lines: [], percentRows: [], subtotalCents: 0, totalCents: 0 });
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

  it("totals the lines as typed and checks them before Save", () => {
    const drafts = lineDraftsOf([
      { id: "a", kind: "menu", section: "Mains", name: "Short rib", notes: "", quantity: 3, unitPriceCents: 2500 },
      { id: "b", kind: "service", section: "", name: "Chef station", notes: "", quantity: 1, unitPriceCents: 10000 },
    ]);
    expect(drafts[0]).toMatchObject({ quantity: "3", price: "25.00" });
    expect(draftTotals(drafts).totalCents).toBe(17500);
    expect(pricedLinesOf(drafts).lines.map((one) => one.unitPriceCents)).toEqual([2500, 10000]);
    expect(pricedLinesOf([{ ...drafts[0], price: "lots" }]).error).toContain("Enter a price");
    expect(pricedLinesOf([{ ...drafts[0], name: " " }]).error).toContain("needs a name");
    expect(percentRowsOf([{ id: "t", label: "Tax", percent: "" }]).error).toContain("percentage");
  });

  it("starts from the reviewed mapping's lines, unpriced", () => {
    expect(pricedFromMapping([{ id: "x", kind: "rental", section: "", name: "Chairs", notes: "", quantity: 100, sourceBlockId: null, catalogId: null, notTracked: false }]))
      .toEqual([{ id: "x", kind: "rental", section: "", name: "Chairs", notes: "", quantity: 100, unitPriceCents: null }]);
  });

  it("validates the Save body", () => {
    expect(proposalGenerateSchema.safeParse({ lines: [{ id: "a", kind: "menu", name: "", quantity: 1, unitPriceCents: 1 }] }).success).toBe(false);
    expect(proposalGenerateSchema.safeParse({ lines: [], percentRows: [{ id: "t", label: "Tax", percent: 150 }] }).success).toBe(false);
    expect(proposalGenerateSchema.parse({ lines: [] })).toEqual({ lines: [], percentRows: [], confirmReplace: false });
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

  it("keeps the upload refusal wording", () => {
    expect(proposalUploadRefusal("lost")).toBe("A Lost proposal takes no new versions.");
  });
});
