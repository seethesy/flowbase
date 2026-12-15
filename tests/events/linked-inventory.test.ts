import { describe, expect, it } from "vitest";
import type { AssociatedItem } from "../../shared/associated-items";
import {
  effectiveUnitPrice,
  linkedInventoryInputSchema,
  proposalRentalLines,
  syncAssociatedLines,
  type AssociatedSource,
  type StoredLinkedLine,
} from "../../shared/linked-inventory";

// The event's linked inventory items: price fallback, the proposal's
// Rentals lines, input rules and the associated-items sync.
const chafing = "c5120000-0000-4000-8000-000000000001";
const lamp = "c5120000-0000-4000-8000-000000000002";
const row = (overrides: Partial<AssociatedItem>): AssociatedItem => ({
  item: "Chafing Dish", subitem: null, quantity: 1, basis: "guests", perGuests: 50, countOnce: false, buffer: { mode: "none" }, ...overrides,
});
const shrimp: AssociatedSource = { key: "recipe:shrimp", name: "Coconut Shrimp", units: 0, items: [row({})] };
const resolve = (item: string) => (item === "Chafing Dish" ? chafing : item === "Heat Lamp" ? lamp : null);
const manual = (itemId: string, quantity: number): StoredLinkedLine => ({
  itemId, quantity, unitPriceCents: null, note: "", source: "manual", generatedQuantity: null, associatedFrom: [],
});

describe("linked inventory prices and Rentals lines", () => {
  it("uses the line's own price, else the item's rental price, else none", () => {
    expect(effectiveUnitPrice({ unitPriceCents: 1500 }, 2000)).toBe(1500);
    expect(effectiveUnitPrice({ unitPriceCents: null }, 2000)).toBe(2000);
    expect(effectiveUnitPrice({ unitPriceCents: null }, null)).toBeNull();
  });

  it("turns the list into the proposal's Rentals lines in order, with line totals", () => {
    expect(proposalRentalLines([
      { itemId: lamp, name: "Heat Lamp", note: "", quantity: 2, effectivePriceCents: 3500, sortOrder: 1 },
      { itemId: chafing, name: "Chafing Dish", note: "Gold", quantity: 2, effectivePriceCents: 2000, sortOrder: 0 },
      { itemId: "c5120000-0000-4000-8000-000000000003", name: "Unpriced", note: "", quantity: 1, effectivePriceCents: null, sortOrder: 2 },
    ]).map((line) => [line.name, line.quantity, line.unitPriceCents, line.totalCents])).toEqual([
      ["Chafing Dish", 2, 2000, 4000], ["Heat Lamp", 2, 3500, 7000], ["Unpriced", 1, null, null],
    ]);
  });

  it("refuses the same item twice and a quantity of 0 with a field message", () => {
    const twice = linkedInventoryInputSchema.safeParse({ lines: [{ itemId: chafing, quantity: 1 }, { itemId: chafing, quantity: 2 }] });
    expect(twice.error?.issues[0]).toMatchObject({ path: ["lines", 1, "itemId"], message: "List each item once." });
    const zero = linkedInventoryInputSchema.safeParse({ lines: [{ itemId: chafing, quantity: 0 }] });
    expect(zero.error?.issues[0]).toMatchObject({ path: ["lines", 0, "quantity"], message: "Enter more than 0." });
  });
});

describe("associated rentals on the linked inventory", () => {
  it("adds a chafing dish at 1 per 50 guests: 3 for 120 guests, and removes it with its menu item", () => {
    const added = syncAssociatedLines([manual(lamp, 2)], [shrimp], 120, resolve);
    expect(added).toEqual([manual(lamp, 2), {
      itemId: chafing, quantity: 3, unitPriceCents: null, note: "", source: "associated", generatedQuantity: 3, associatedFrom: ["recipe:shrimp"],
    }]);
    expect(syncAssociatedLines(added, [], 120, resolve)).toEqual([manual(lamp, 2)]);
  });

  it("keeps a hand-changed associated line when its menu item is removed", () => {
    const added = syncAssociatedLines([], [shrimp], 120, resolve);
    const changed = added.map((line) => ({ ...line, quantity: 5 }));
    expect(syncAssociatedLines(changed, [], 120, resolve)).toEqual([{ ...changed[0], associatedFrom: [] }]);
    // A guest change updates an untouched line but not a hand-changed one.
    expect(syncAssociatedLines(added, [shrimp], 200, resolve)[0].quantity).toBe(4);
    expect(syncAssociatedLines(changed, [shrimp], 200, resolve)[0].quantity).toBe(5);
  });

  it("adds sources up, leaves manual lines alone and skips Items it can't link", () => {
    const wings: AssociatedSource = { key: "recipe:wings", name: "Wings", units: 0, items: [row({}), row({ item: "Gold Charger", perGuests: null, basis: "guest" })] };
    const lines = syncAssociatedLines([manual(chafing, 9)], [shrimp, wings], 120, resolve);
    // The chafing dish is already on the list by hand; the charger isn't a rental it can link.
    expect(lines).toEqual([manual(chafing, 9)]);
    expect(syncAssociatedLines([], [shrimp, wings], 120, resolve)[0]).toMatchObject({ quantity: 5, associatedFrom: ["recipe:shrimp", "recipe:wings"] });
  });
});
