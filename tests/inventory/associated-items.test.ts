import { describe, expect, it } from "vitest";
import {
  associatedBufferPercent, associatedItemsInputSchema, associatedQuantity, associatedRawQuantity, combineAssociatedNeeds,
  combineAssociatedQuantities, type AssociatedItem, type AssociatedNeed,
} from "../../shared/associated-items";

const row = (overrides: Partial<AssociatedItem> = {}): AssociatedItem => ({
  item: "Heat Lamp", subitem: null, quantity: 1, basis: "event", perGuests: null,
  countOnce: false, buffer: { mode: "default" }, ...overrides,
});

describe("associated items", () => {
  it("rejects the same Item twice regardless of casing", () => {
    expect(associatedItemsInputSchema.safeParse([row(), row({ item: "heat lamp" })]).success).toBe(false);
  });

  it("rounds formulas and applies default, none and custom buffers", () => {
    const context = { guests: 125, sourceUnits: 3, defaultBufferPercent: 20 };
    expect(associatedQuantity(row(), context)).toBe(2);
    expect(associatedQuantity(row({ quantity: 2, basis: "guests", perGuests: 50, buffer: { mode: "none" } }), context)).toBe(5);
    expect(associatedQuantity(row({ quantity: 5, basis: "source_unit", buffer: { mode: "custom", percent: 20 } }), context)).toBe(18);
    expect(associatedQuantity(row({ quantity: 0.5, basis: "guest" }), context)).toBe(75);
  });

  it("takes the largest count-once quantity and adds ordinary quantities", () => {
    expect(combineAssociatedQuantities([
      { item: "Heat Lamp", quantity: 2, countOnce: true },
      { item: "heat lamp", quantity: 5, countOnce: true },
      { item: "Heat Lamp", quantity: 3, countOnce: false },
    ]).get("heat lamp")).toBe(8);
  });
});

// Pull list generation adds up each Item's needs across sources, then
// buffers and rounds up once.
describe("associated items on the pull list", () => {
  const need = (overrides: Partial<AssociatedNeed> = {}): AssociatedNeed => ({
    item: "Heat Lamp", subitem: null, raw: 1, countOnce: false, bufferPercent: 0, source: "Coconut Shrimp", ...overrides,
  });

  it("works out each formula before the buffer", () => {
    const context = { guests: 120, sourceUnits: 18 };
    expect(associatedRawQuantity(row({ quantity: 2 }), context)).toBe(2);
    expect(associatedRawQuantity(row({ quantity: 0.5, basis: "guest" }), context)).toBe(60);
    expect(associatedRawQuantity(row({ quantity: 1, basis: "guests", perGuests: 50 }), context)).toBe(2.4);
    expect(associatedRawQuantity(row({ quantity: 5, basis: "source_unit" }), context)).toBe(90);
    expect(associatedBufferPercent(row(), 10)).toBe(10);
    expect(associatedBufferPercent(row({ buffer: { mode: "none" } }), 10)).toBe(0);
    expect(associatedBufferPercent(row({ buffer: { mode: "custom", percent: 20 } }), 10)).toBe(20);
  });

  it("gives 108 wine glasses for 18 bottles at 5 per bottle with a 20% buffer", () => {
    const raw = associatedRawQuantity(row({ item: "Wine Glass", subitem: "Stemless", quantity: 5, basis: "source_unit" }), { guests: 120, sourceUnits: 18 });
    expect(combineAssociatedNeeds([need({ item: "Wine Glass", subitem: "Stemless", raw, bufferPercent: 20, source: "House red" })]))
      .toEqual([{ item: "Wine Glass", subitem: "Stemless", quantity: 108, sources: ["House red"] }]);
  });

  it("adds up the same Item from two sources and notes both; Count once takes the largest", () => {
    expect(combineAssociatedNeeds([need(), need({ item: "heat lamp", source: "Wings", bufferPercent: 10 })]))
      .toEqual([{ item: "Heat Lamp", subitem: null, quantity: 3, sources: ["Coconut Shrimp", "Wings"] }]);
    expect(combineAssociatedNeeds([need({ countOnce: true, raw: 2 }), need({ countOnce: true, raw: 3, source: "Wings" })]))
      .toEqual([{ item: "Heat Lamp", subitem: null, quantity: 3, sources: ["Coconut Shrimp", "Wings"] }]);
  });

  it("keeps a picked Subitem apart from Each event picks, rounds up and leaves out nothing needed", () => {
    expect(combineAssociatedNeeds([
      need({ item: "Chafing Dish", subitem: "6 foot", raw: 1.2 }),
      need({ item: "Chafing Dish", subitem: null, raw: 2 }),
      need({ item: "Tongs", raw: 0 }),
    ])).toEqual([
      { item: "Chafing Dish", subitem: "6 foot", quantity: 2, sources: ["Coconut Shrimp"] },
      { item: "Chafing Dish", subitem: null, quantity: 2, sources: ["Coconut Shrimp"] },
    ]);
  });
});
