import { describe, expect, it } from "vitest";
import {
  customDrinkPackageSchema,
  drinkPackageInputSchema,
  drinkPackagePriceCents,
  eventHours,
  eventPackagePricing,
  isDrinkRecipe,
} from "../../shared/drinks";

// Drink package types and pricing modes, priced by one pure function.
const packageId = "d0000000-0000-4000-8000-000000000514";

describe("drink package prices", () => {
  it("prices a non-alcoholic package per guest: $10 × 45 = $450.00, and $500.00 at 50", () => {
    const pricing = { mode: "per_guest" as const, priceCents: 1000 };
    expect(drinkPackagePriceCents(pricing, { guests: 45, barHours: 4 })).toBe(45000);
    expect(drinkPackagePriceCents(pricing, { guests: 50, barHours: 4 })).toBe(50000);
  });

  it("prices per serving hourly: $8 × 1.5 × 45 × 4 = $2,160.00, and $2,400.00 at 50", () => {
    const pricing = { mode: "per_serving_hourly" as const, priceCents: 800, servingsPerGuestPerHour: 1.5 };
    expect(drinkPackagePriceCents(pricing, { guests: 45, barHours: 4 })).toBe(216000);
    expect(drinkPackagePriceCents(pricing, { guests: 50, barHours: 4 })).toBe(240000);
  });

  it("prices a single package cost and a custom per-serving package, rounded to the cent", () => {
    expect(drinkPackagePriceCents({ mode: "single", priceCents: 30000 }, { guests: 45, barHours: 4 })).toBe(30000);
    expect(drinkPackagePriceCents({ mode: "per_serving", priceCents: 333, servingsPerGuest: 1.5 }, { guests: 45, barHours: 0 })).toBe(22478);
    expect(drinkPackagePriceCents({ mode: "per_guest", priceCents: null }, { guests: 45, barHours: 4 })).toBeNull();
  });

  it("takes this event's price and servings without changing the package's", () => {
    const pricing = { mode: "per_serving_hourly" as const, priceCents: 800, servingsPerGuestPerHour: 1.5 };
    const onEvent = eventPackagePricing(pricing, { priceCents: 900 });
    expect(drinkPackagePriceCents(onEvent, { guests: 45, barHours: 4 })).toBe(243000);
    expect(pricing.priceCents).toBe(800);
    expect(eventPackagePricing(pricing, {})).toEqual(pricing);
  });

  it("defaults bar hours to the event's duration, past midnight too", () => {
    expect(eventHours("19:00", "23:00")).toBe(4);
    expect(eventHours("21:30", "01:00")).toBe(3.5);
    expect(eventHours(null, "23:00")).toBe(0);
  });
});

describe("drink package rules", () => {
  it("refuses the hourly serving mode on a non-alcoholic package with a field message", () => {
    const result = drinkPackageInputSchema.safeParse({
      name: "Mocktail Duo", type: "non_alcoholic", pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: ["pricing", "mode"] });
    expect(drinkPackageInputSchema.safeParse({ name: "Mocktail Duo", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 1000 } }).success).toBe(true);
    expect(drinkPackageInputSchema.safeParse({ name: "Open Bar", type: "alcoholic",
      pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 } }).success).toBe(true);
  });

  it("takes custom packages with custom drink names, and keeps non-alcoholic custom packages to one cost", () => {
    const custom = customDrinkPackageSchema.parse({
      id: packageId, name: "Holiday Signature Cocktails", type: "alcoholic", pricing: { mode: "single", priceCents: 30000 },
      lines: ["Cranberry Mule", "Peppermint Martini", "Spiced Cider Punch"].map((name) => ({ kind: "custom", name })),
    });
    expect(custom.lines).toHaveLength(3);
    expect(customDrinkPackageSchema.safeParse({ ...custom, type: "non_alcoholic", pricing: { mode: "per_serving", priceCents: 300, servingsPerGuest: 1 } }).success)
      .toBe(false);
  });

  it("knows a drink menu item by its category or another category", () => {
    expect(isDrinkRecipe({ category: "Drinks" })).toBe(true);
    expect(isDrinkRecipe({ category: "Desserts", otherCategories: [{ category: "Drinks" }] })).toBe(true);
    expect(isDrinkRecipe({ category: "Desserts", otherCategories: [] })).toBe(false);
  });
});
