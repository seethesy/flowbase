import { describe, expect, it } from "vitest";
import { pricedSectionLabels, type Adjustment } from "../../shared/document-template";
import {
  breakdownRows,
  cateringCents,
  estimatedBreakdown,
  sectionTotals,
  structuredDocumentSchema,
  structuredPricing,
  type StructuredDocumentInput,
} from "../../shared/structured-document";

// The priced sections' totals and the estimated breakdown, in exact
// cents. The invented event: 45 guests, 4 hours.
const GUESTS = 45;
const labels = { ...pricedSectionLabels, catering_quote: "Food" };
const doc = (change: Partial<StructuredDocumentInput> = {}) => structuredDocumentSchema.parse({
  templateId: "5a5a0000-0000-4000-8000-000000000002",
  templateVersionId: "5a5a0000-0000-4000-8000-000000000001",
  templateVersion: 1,
  ...change,
});
const menu = Array.from({ length: 8 }, (_, index) => ({ id: `m${index}`, name: `Synthetic dish ${index + 1}`, group: "Entrées" }));
const catering = {
  perGuestCents: 4_500,
  menuItems: menu,
  customItems: [{ id: "cocoa", name: "Hot Cocoa Bar", priceCents: 25_000, details: "marshmallows, whipped cream, crushed peppermint" }],
};
const staffing = [
  { id: "prep", position: "Prep staff", hourlyRateCents: 5_000, hours: 2.5, count: 2 },
  { id: "servers", position: "Servers", hourlyRateCents: 6_000, hours: 4, count: 1 },
  { id: "bar", position: "Bartenders", hourlyRateCents: 8_000, hours: 4, count: 1 },
];
const rental = (id: string, item: string, unitPriceCents: number, quantity: number) => ({ id, item, unitPriceCents, quantity });
const rentals = [
  rental("buffet", "Premium buffet", 60_000, 1),
  rental("chafing", "Chafing dish", 2_000, 2),
  rental("lamps", "Heat lamps", 3_500, 2),
  rental("ice", "Ice and coolers", 15_000, 1),
  rental("dispensers", "Beverage dispensers", 1_500, 3),
];
// The Drinks ticket fills Drinks; a fixed value until then.
const drinks = [{ id: "d1", name: "Synthetic bar package", alcoholic: true, lines: [], priceCents: 291_000 }];
const fees = [{ id: "delivery", name: "Delivery fee", amountCents: 15_000 }];
const adjustments: Adjustment[] = [
  { id: "service", label: "Service fee", type: "fee", mode: "percent", amount: 20, appliesTo: "all" },
  { id: "discount", label: "Discount", type: "discount", mode: "percent", amount: 5, appliesTo: "all" },
  { id: "sales-tax", label: "Sales tax", type: "tax", mode: "percent", amount: 6, appliesTo: "all" },
  { id: "meal-tax", label: "Meal tax", type: "tax", mode: "percent", amount: 4, appliesTo: ["catering_quote", "drinks", "staffing"] },
];
const full = doc({ catering, staffing, rentals, drinks, fees });

describe("structured proposal pricing", () => {
  it("gives Food $2,275.00: $45 × 45 guests plus the custom item", () => {
    expect(cateringCents(full.catering, GUESTS)).toBe(227_500);
    // Menu items carry no price.
    expect(cateringCents({ ...full.catering, menuItems: [] }, GUESTS)).toBe(227_500);
    expect(cateringCents(full.catering, null)).toBe(25_000);
  });

  it("counts a custom item with no price as $0 and still lists it", () => {
    const sliders = { id: "sliders", name: "Late-night sliders", priceCents: null, details: "Served at 10 PM" };
    const withSliders = doc({ catering: { ...catering, customItems: [...catering.customItems, sliders] } });
    expect(withSliders.catering.customItems.at(-1)?.priceCents).toBeNull();
    expect(cateringCents(withSliders.catering, GUESTS)).toBe(227_500);
    expect(sectionTotals(withSliders, GUESTS).catering_quote).toBe(227_500);
    const line = structuredPricing(withSliders, [], GUESTS).lines.find((one) => one.id === "catering:sliders");
    expect(line).toMatchObject({ name: "Late-night sliders", unitPriceCents: 0, notes: "Served at 10 PM" });
  });

  it("gives Staffing $810.00 and Rentals $905.00", () => {
    const totals = sectionTotals(full, GUESTS);
    expect(totals.staffing).toBe(81_000);
    expect(totals.rentals).toBe(90_500);
  });

  it("gives Total before fees $7,050.00 with Drinks $2,910.00 and a $150 delivery fee", () => {
    expect(estimatedBreakdown(full, [], labels, GUESTS).beforeFeesCents).toBe(705_000);
  });

  it("works out the fee, discount and taxes on the sections they apply to, and Total Cost $8,770.30", () => {
    const breakdown = estimatedBreakdown(full, adjustments, labels, GUESTS);
    expect(breakdown.sections.map((row) => [row.label, row.cents])).toEqual([
      ["Food", 227_500], ["Drinks", 291_000], ["Staffing", 81_000], ["Rentals", 90_500], ["Fees", 15_000],
    ]);
    expect(breakdown.adjustments.map((row) => [row.label, row.cents])).toEqual([
      ["Service fee", 141_000], ["Discount", -35_250], ["Sales tax", 42_300], ["Meal tax", 23_980],
    ]);
    expect(breakdown.totalCents).toBe(877_030);
  });

  it("updates the section total and the breakdown when any line is removed", () => {
    const fewer = doc({ catering, staffing: staffing.slice(1), rentals: rentals.slice(1), drinks, fees: [] });
    const breakdown = estimatedBreakdown(fewer, adjustments, labels, GUESTS);
    expect(breakdown.sections.find((row) => row.section === "staffing")?.cents).toBe(56_000);
    expect(breakdown.sections.find((row) => row.section === "rentals")?.cents).toBe(30_500);
    expect(breakdown.sections.some((row) => row.section === "fees")).toBe(false);
    expect(breakdown.beforeFeesCents).toBe(227_500 + 291_000 + 56_000 + 30_500);
  });

  it("takes fixed adjustments as cents, keeps a discount negative and rounds percent rows to the cent", () => {
    const small = doc({ fees: [{ id: "f", name: "Fee", amountCents: 333 }] });
    const breakdown = estimatedBreakdown(small, [
      { id: "a", label: "Odd tax", type: "tax", mode: "percent", amount: 6.5, appliesTo: "all" },
      { id: "b", label: "Flat discount", type: "discount", mode: "fixed", amount: 100, appliesTo: "all" },
    ], labels, GUESTS);
    // 6.5% of $3.33 = 21.645¢ → 22¢.
    expect(breakdown.adjustments).toEqual([
      { id: "b", label: "Flat discount", type: "discount", cents: -100 },
      { id: "a", label: "Odd tax", type: "tax", cents: 22 },
    ]);
    expect(breakdown.totalCents).toBe(333 - 100 + 22);
  });

  it("counts a custom section's priced lines as their own row, in 'all' but not in a listed set", () => {
    const withCustom = doc({ catering, customSections: [{ id: "trio", title: "String trio", content: { type: "doc", content: [] }, lines: [{ id: "l", name: "Trio", amountCents: 120_000 }] }] });
    const breakdown = estimatedBreakdown(withCustom, [
      { id: "all", label: "All", type: "fee", mode: "percent", amount: 10, appliesTo: "all" },
      { id: "food", label: "Food only", type: "fee", mode: "percent", amount: 10, appliesTo: ["catering_quote"] },
    ], labels, GUESTS);
    expect(breakdown.sections.at(-1)).toMatchObject({ label: "String trio", cents: 120_000, section: null });
    expect(breakdown.adjustments.map((row) => row.cents)).toEqual([34_750, 22_750]);
  });

  it("keeps the printed breakdown's rows: no Total before fees row, zero adjustments left out", () => {
    const rows = breakdownRows(full, [...adjustments, { id: "zero", label: "Nothing", type: "fee", mode: "percent", amount: 0, appliesTo: "all" }], labels, GUESTS);
    expect(rows.map((row) => row.label)).toEqual(["Food", "Drinks", "Staffing", "Rentals", "Fees", "Service fee", "Discount", "Sales tax", "Meal tax", "Total Cost"]);
    expect(rows.at(-1)!.cents).toBe(877_030);
  });

  it("fills proposal_versions.pricing for existing readers: priced lines and the worked-out totals", () => {
    const pricing = structuredPricing(full, adjustments, GUESTS);
    expect(pricing.subtotalCents).toBe(705_000);
    expect(pricing.totalCents).toBe(877_030);
    expect(pricing.percentRows).toEqual([]);
    expect(pricing.lines.find((one) => one.id === "catering:per-guest")).toMatchObject({ quantity: 45, unitPriceCents: 4_500, kind: "menu" });
    expect(pricing.lines.find((one) => one.id === "staffing:prep")).toMatchObject({ name: "Prep staff", quantity: 5, unitPriceCents: 5_000 });
    expect(pricing.lines.filter((one) => one.kind === "rental")).toHaveLength(5);
    expect(pricing.lines.find((one) => one.id === "catering:cocoa")?.notes).toBe("marshmallows, whipped cream, crushed peppermint");
  });
});

it("prices each food group once and keeps all dishes on its breakdown line", () => {
  const pack = { id: crypto.randomUUID(), name: "Lunch", mode: "per_guest" as const, priceCents: 500,
    menuItems: [{ recipeId: crypto.randomUUID(), name: "Rice" }, { recipeId: crypto.randomUUID(), name: "Beans" }] };
  const flat = { ...pack, id: crypto.randomUUID(), name: "Extras", mode: "flat" as const, priceCents: 750 };
  const quote = doc({ catering: { ...catering, packages: [pack, flat] } });
  for (const guests of [80, 14, 0]) {
    const total = 5000 * guests + 25000 + 750;
    expect(cateringCents(quote.catering, guests)).toBe(total);
    const rows = breakdownRows(quote, [], labels, guests);
    expect(rows).toContainEqual({ label: "Lunch — Rice, Beans", cents: guests * 500, kind: "section" });
    expect(rows.at(-1)?.cents).toBe(total);
    expect(structuredPricing(quote, [], guests).lines).toContainEqual(expect.objectContaining({
      name: "Lunch", notes: "Rice, Beans", quantity: guests, unitPriceCents: 500,
    }));
  }
  expect(() => doc({ catering: { packages: [pack, pack] } })).toThrow();
});
