import { describe, expect, it } from "vitest";
import { costLineInputSchema, eventRevenueInputSchema, financialTotals, formatMargin } from "../../shared/event-financials";

const line = (amountCents: number) => ({ id: crypto.randomUUID(), category: "Food", note: "", amountCents });

describe("a Finished event's totals", () => {
  it("takes the costs from the invoice's total and works out the margin", () => {
    expect(financialTotals({ revenueCents: null, prefill: { source: "invoice", cents: 1_248_000 }, costs: [line(312_000), line(289_000)] })).toEqual({
      revenueCents: 1_248_000, revenueFrom: "invoice", costCents: 601_000, profitCents: 647_000, marginPercent: 51.8,
    });
  });
  it("uses a typed revenue in place of the invoice's, a typed zero too", () => {
    const prefill = { source: "proposal" as const, cents: 500_000 };
    expect(financialTotals({ revenueCents: 1_200_000, prefill, costs: [] })).toMatchObject({ revenueCents: 1_200_000, revenueFrom: null, marginPercent: 100 });
    expect(financialTotals({ revenueCents: 0, prefill, costs: [] })).toMatchObject({ revenueCents: 0, revenueFrom: null, marginPercent: null });
  });
  it("shows a loss, and no margin without revenue", () => {
    expect(financialTotals({ revenueCents: 100_000, prefill: null, costs: [line(125_000)] })).toMatchObject({ profitCents: -25_000, marginPercent: -25 });
    expect(financialTotals({ revenueCents: null, prefill: null, costs: [line(125_000)] })).toMatchObject({ profitCents: -125_000, revenueFrom: null, marginPercent: null });
    expect(formatMargin(36.6)).toBe("36.6%");
    expect(formatMargin(50)).toBe("50.0%");
  });
});

describe("what the card saves", () => {
  it("takes whole cents from 0 up, and null to follow the invoice again", () => {
    expect(eventRevenueInputSchema.parse({ revenueCents: null })).toEqual({ revenueCents: null });
    for (const revenueCents of [-1, 10.5, "100", undefined]) expect(eventRevenueInputSchema.safeParse({ revenueCents }).success).toBe(false);
    expect(costLineInputSchema.parse({})).toEqual({ category: "", note: "", amountCents: 0, newCategory: false });
    expect(costLineInputSchema.safeParse({ category: " ", newCategory: true }).success).toBe(false);
  });
});
