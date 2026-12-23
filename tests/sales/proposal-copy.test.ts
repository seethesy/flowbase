import { describe, expect, it } from "vitest";
import { structuredDocumentSchema, type StructuredDocument } from "../../shared/structured-document";
import { unchangedOwnParts } from "../../worker/records/sales/proposal-copy";

// Which of a copied proposal's own Rentals and Drinks stay its own when it is
// saved again: those nobody changed. Invented items.
const item = (n: number) => `c7360000-0000-4000-8000-00000000000${n}`;
const rental = (n: number, quantity: number, more: Partial<StructuredDocument["rentals"][number]> = {}): StructuredDocument["rentals"][number] => ({
  id: `r${n}`, itemId: item(n), item: `Synthetic rental ${n}`, details: "", category: "", unitPriceCents: 1_000, quantity,
  source: "manual", generatedQuantity: null, associatedFrom: [], ...more,
});
const fromMenu = (n: number, quantity: number) => rental(n, quantity, { source: "associated", generatedQuantity: quantity });
const drinks = (quantity: number): StructuredDocument["eventDrinks"] => ({ packages: [{ packageId: item(9), quantities: { [item(8)]: quantity }, removed: [] }], extras: [], custom: [] });
const document = (edit: Partial<StructuredDocument>): StructuredDocument => ({
  ...structuredDocumentSchema.parse({ templateId: item(5), templateVersionId: item(6), templateVersion: 1, values: {} }),
  rentals: [rental(1, 2), fromMenu(2, 5)], eventDrinks: drinks(3), ownParts: ["rentals", "drinks"], ...edit,
});

describe("a copy's own Rentals and Drinks on its next save", () => {
  it("stay its own while neither is changed, whatever else is", () => {
    const { eventDrinks } = document({});
    // Read back from storage, the keys come in another order.
    const stored = { custom: [], extras: [], packages: eventDrinks!.packages.map(({ packageId, quantities, removed }) => ({ removed, quantities, packageId })) };
    expect(unchangedOwnParts(document({}), document({ eventDrinks: stored, schedule: [{ id: "s1", time: "7pm", description: "Synthetic toast" }] }))).toEqual(["rentals", "drinks"]);
    // What the menu brings follows the guest count, and goes with its menu item.
    expect(unchangedOwnParts(document({}), document({ rentals: [rental(1, 2), fromMenu(2, 8)] }))).toEqual(["rentals", "drinks"]);
    expect(unchangedOwnParts(document({}), document({ rentals: [rental(1, 2)] }))).toEqual(["rentals", "drinks"]);
  });

  it("become the event's once someone changes that part", () => {
    expect(unchangedOwnParts(document({}), document({ rentals: [rental(1, 4), fromMenu(2, 5)] }))).toEqual(["drinks"]);
    expect(unchangedOwnParts(document({}), document({ rentals: [fromMenu(2, 5)] }))).toEqual(["drinks"]);
    expect(unchangedOwnParts(document({}), document({ rentals: [rental(1, 2), rental(2, 5)] }))).toEqual(["drinks"]);
    expect(unchangedOwnParts(document({}), document({ eventDrinks: drinks(4) }))).toEqual(["rentals"]);
  });

  it("are never claimed by a document that had none", () => {
    expect(unchangedOwnParts(document({ ownParts: [] }), document({}))).toEqual([]);
  });
});
