import { rich, type Adjustment } from "../../shared/document-template";
import { optionLinesOf } from "../../shared/proposal-options";
import { structuredDocumentSchema, type StructuredDocumentInput } from "../../shared/structured-document";

// An invented proposal for 100 guests: a buffet, a cake, a wine and beer bar, linens
// and a 10% service charge. `lines` is what an option of it starts as.
export const GUESTS = 100;
export const uuid = (index: number) => `51000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
export const service: Adjustment = { id: "service", label: "Service charge", type: "fee", mode: "percent", amount: 10, appliesTo: "all" };
export const wine = { id: `drinks-${uuid(1)}`, packageId: uuid(1), name: "Wine and beer", alcoholic: true, lines: ["House red", "Lager"], priceCents: 90_000 };
export const fullBar = { id: `drinks-${uuid(2)}`, packageId: uuid(2), name: "Full bar", alcoholic: true, lines: ["Gin", "House red", "Lager"], priceCents: 120_000 };
export const linen = { id: `rental-${uuid(3)}`, itemId: uuid(3), item: "Ivory linen", category: "Linens", unitPriceCents: 3_000, quantity: 10 };
export const pricedProposal = (change: Partial<StructuredDocumentInput> = {}) => structuredDocumentSchema.parse({
  templateId: uuid(8), templateVersionId: uuid(9), templateVersion: 1,
  values: { guestCount: String(GUESTS) },
  catering: {
    perGuestCents: 3_000,
    menuItems: [{ id: "m1", recipeId: uuid(4), name: "Lemon cake", group: "Dessert" }, { id: "m2", recipeId: uuid(5), name: "Green salad", group: "Starters" }],
    customItems: [{ id: "cake", name: "Cake table", priceCents: 30_000, details: "" }],
  },
  drinks: [wine],
  rentals: [linen],
  customSections: [{ id: "decor", title: "Decor", content: rich.doc(rich.p("Set up by noon.")), lines: [{ id: "candles", name: "Candles", amountCents: 10_000 }] }],
  adjustments: [service],
  ...change,
});
export const v3 = pricedProposal();
export const lines = optionLinesOf(v3, []);
