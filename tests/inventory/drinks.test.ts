import { describe, expect, it } from "vitest";
import {
  drinkPackageInputSchema,
  drinkQuantity,
  eventDrinksInputSchema,
  packageNeeds,
  splitAcrossBackups,
} from "../../shared/drinks";

// drink packages and the event's Drinks card. Synthetic ids.
const a = "a0000000-0000-4000-8000-000000000484";
const b = "b0000000-0000-4000-8000-000000000484";
const c = "c0000000-0000-4000-8000-000000000484";

describe("drink amounts", () => {
  it("works out fixed, per guest and 1 per N guests, rounded up to whole units", () => {
    expect(drinkQuantity({ type: "fixed", value: 2.2 }, 100)).toBe(3);
    expect(drinkQuantity({ type: "per_guest", value: 0.5 }, 31)).toBe(16);
    expect(drinkQuantity({ type: "per_guest", value: 0.1 }, 30)).toBe(3);
    expect(drinkQuantity({ type: "per_guests", value: 6 }, 30)).toBe(5);
    expect(drinkQuantity({ type: "per_guests", value: 6 }, 31)).toBe(6);
    expect(drinkQuantity({ type: "per_guest", value: 1 }, 0)).toBe(0);
  });
});

describe("package input", () => {
  const line = (itemId: string, backups: string[] = []) => ({ itemId, backups, amount: { type: "fixed" as const, value: 1 } });

  it("takes a named package with lines and ordered backups", () => {
    expect(drinkPackageInputSchema.safeParse({ name: "Synthetic Bar", lines: [line(a, [b, c])] }).success).toBe(true);
  });

  it("refuses a nameless package, a backup that repeats the primary or another backup, and an item twice", () => {
    expect(drinkPackageInputSchema.safeParse({ name: " ", lines: [] }).success).toBe(false);
    expect(drinkPackageInputSchema.safeParse({ name: "X", lines: [line(a, [a])] }).success).toBe(false);
    expect(drinkPackageInputSchema.safeParse({ name: "X", lines: [line(a, [b, b])] }).success).toBe(false);
    expect(drinkPackageInputSchema.safeParse({ name: "X", lines: [line(a), line(a)] }).success).toBe(false);
  });

  it("refuses 1 per N guests with N not a whole number of at least 1", () => {
    const amount = (value: number) => ({ name: "X", lines: [{ itemId: a, amount: { type: "per_guests", value } }] });
    expect(drinkPackageInputSchema.safeParse(amount(20)).success).toBe(true);
    expect(drinkPackageInputSchema.safeParse(amount(0)).success).toBe(false);
    expect(drinkPackageInputSchema.safeParse(amount(2.5)).success).toBe(false);
  });
});

describe("the event's Drinks card", () => {
  it("takes a primary's shortfall from backup 1, then 2, and names what is still short", () => {
    expect(splitAcrossBackups(10, [4, 3, 10])).toEqual({ parts: [4, 3, 3], shortfall: 0 });
    expect(splitAcrossBackups(10, [4, 3])).toEqual({ parts: [4, 3], shortfall: 3 });
    expect(splitAcrossBackups(5, [10, 10])).toEqual({ parts: [5, 0], shortfall: 0 });
    expect(splitAcrossBackups(5, [null, 10])).toEqual({ parts: [5, 0], shortfall: 0 });
    expect(splitAcrossBackups(5, [2.5, 10])).toEqual({ parts: [2, 3], shortfall: 0 });
  });

  it("uses the amount rule for the guests unless changed by hand, and leaves removed items out", () => {
    const lines = [{ itemId: a, amount: { type: "per_guests" as const, value: 10 } }, { itemId: b, amount: { type: "fixed" as const, value: 4 } }];
    expect(packageNeeds(lines, { quantities: {}, removed: [] }, 95)).toEqual([
      { itemId: a, quantity: 10, handChanged: false },
      { itemId: b, quantity: 4, handChanged: false },
    ]);
    expect(packageNeeds(lines, { quantities: { a: 1, [a]: 7 }, removed: [b] }, 200)).toEqual([{ itemId: a, quantity: 7, handChanged: true }]);
  });

  it("adds each package and each extra once", () => {
    const pkg = { packageId: a };
    expect(eventDrinksInputSchema.safeParse({ packages: [pkg], extras: [{ itemId: b, quantity: 2 }] }).success).toBe(true);
    expect(eventDrinksInputSchema.safeParse({ packages: [pkg, pkg] }).success).toBe(false);
    expect(eventDrinksInputSchema.safeParse({ extras: [{ itemId: b, quantity: 1 }, { itemId: b, quantity: 2 }] }).success).toBe(false);
  });
});
