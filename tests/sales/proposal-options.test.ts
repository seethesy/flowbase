import { describe, expect, it } from "vitest";
import { compareOption, documentWithOption, optionLinesOf, optionTotals, type OptionLines, type ProposalComparison } from "../../shared/proposal-options";
import { rich, type Adjustment } from "../../shared/document-template";
import { structuredDocumentSchema, structuredPricing, type StructuredDocumentInput } from "../../shared/structured-document";

// A proposal beside one of its options. The invented proposal: a buffet, a cake,
// a wine and beer bar, linens and a 10% service charge for 100 guests.
const GUESTS = 100;
const uuid = (index: number) => `51000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const service: Adjustment = { id: "service", label: "Service charge", type: "fee", mode: "percent", amount: 10, appliesTo: "all" };
const wine = { id: `drinks-${uuid(1)}`, packageId: uuid(1), name: "Wine and beer", alcoholic: true, lines: ["House red", "Lager"], priceCents: 90_000 };
const fullBar = { id: `drinks-${uuid(2)}`, packageId: uuid(2), name: "Full bar", alcoholic: true, lines: ["Gin", "House red", "Lager"], priceCents: 120_000 };
const linen = { id: `rental-${uuid(3)}`, itemId: uuid(3), item: "Ivory linen", category: "Linens", unitPriceCents: 3_000, quantity: 10 };
const document = (change: Partial<StructuredDocumentInput> = {}) => structuredDocumentSchema.parse({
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
const v3 = document();
const lines = optionLinesOf(v3, []);
const current = { lines, guestCount: GUESTS };
const compare = (option: Partial<OptionLines>, guestCount = GUESTS) => compareOption(uuid(7), current, { lines: { ...lines, ...option }, guestCount });
const rows = (comparison: ProposalComparison) => comparison.sections.flatMap((section) => section.rows);
const changed = (comparison: ProposalComparison) => rows(comparison).filter((row) => row.changed);

describe("an option beside the current version", () => {
  it("is the same on every line and in every total while it is a copy", () => {
    const copy = compare({});
    expect(rows(copy).map((row) => row.label)).toEqual(["Price Per Guest", "Cake table", "Lemon cake", "Green salad", "Wine and beer", "Ivory linen", "Candles"]);
    expect(changed(copy)).toEqual([]);
    expect(copy.total).toEqual({ current: 506_000, option: 506_000, changeCents: 0 });
    expect(copy.perGuest).toEqual({ current: 5_060, option: 5_060, changeCents: 0 });
    expect(copy.charges.map((row) => row.changed)).toEqual([false]);
  });

  it("names the changed, the removed and the added line with what each changes, and adds up", () => {
    const comparison = compare({
      catering: { ...lines.catering, perGuestCents: 3_400 },
      rentals: [],
      customSections: [{ ...lines.customSections[0], lines: [...lines.customSections[0].lines, { id: "florals", name: "Garden florals", amountCents: 50_000 }] }],
    });
    expect(changed(comparison)).toEqual([
      expect.objectContaining({
        label: "Price Per Guest", changeCents: 40_000,
        current: { text: "$30 × 100 guests", cents: 300_000 }, option: { text: "$34 × 100 guests", cents: 340_000 },
      }),
      expect.objectContaining({ label: "Ivory linen", changeCents: -30_000, current: { text: "10 × $30", cents: 30_000 }, option: null }),
      expect.objectContaining({ label: "Garden florals", changeCents: 50_000, current: null, option: { text: "", cents: 50_000 } }),
    ]);
    expect(comparison.subtotal).toEqual({ current: 460_000, option: 520_000, changeCents: 60_000 });
    expect(comparison.charges).toEqual([
      expect.objectContaining({ label: "Service charge", changeCents: 6_000, current: { text: "10%", cents: 46_000 }, option: { text: "10%", cents: 52_000 } }),
    ]);
    expect(comparison.total).toEqual({ current: 506_000, option: 572_000, changeCents: 66_000 });
    expect(comparison.perGuest).toEqual({ current: 5_060, option: 5_720, changeCents: 660 });
    expect(rows(comparison).reduce((sum, row) => sum + row.changeCents, 0)).toBe(comparison.subtotal.changeCents);
  });

  it("finds a line by what it is, wherever it stands and whatever its id", () => {
    const [cake, salad] = lines.catering.menuItems;
    const comparison = compare({ catering: { ...lines.catering, menuItems: [{ ...salad, id: "x1" }, { ...cake, id: "x2" }] } });
    expect(changed(comparison)).toEqual([]);
    expect(rows(comparison)).toHaveLength(7);
  });

  it("shows a swapped choice as one line", () => {
    const comparison = compare({
      catering: { ...lines.catering, menuItems: [{ ...lines.catering.menuItems[0], id: "m9", recipeId: uuid(6), name: "Berry tart" }, lines.catering.menuItems[1]] },
      drinks: [{ ...lines.drinks[0], ...fullBar }],
    });
    expect(changed(comparison)).toEqual([
      expect.objectContaining({ label: "Dessert", changeCents: 0, current: { text: "Lemon cake", cents: null }, option: { text: "Berry tart", cents: null } }),
      expect.objectContaining({ label: "Alcohol Package", changeCents: 30_000, current: { text: "Wine and beer", cents: 90_000 }, option: { text: "Full bar", cents: 120_000 } }),
    ]);
  });

  it("shows a line whose name was typed over as one line", () => {
    const comparison = compare({ catering: { ...lines.catering, customItems: [{ ...lines.catering.customItems[0], name: "Dessert stations", priceCents: 45_000 }] } });
    expect(changed(comparison)).toEqual([
      expect.objectContaining({ label: "Cake table", changeCents: 15_000, current: { text: "Cake table", cents: 30_000 }, option: { text: "Dessert stations", cents: 45_000 } }),
    ]);
  });

  it("leaves one rental taken out and another put in as two lines", () => {
    const comparison = compare({ rentals: [{ ...lines.rentals[0], id: `rental-${uuid(10)}`, itemId: uuid(10), item: "White linen" }] });
    expect(changed(comparison).map((row) => [row.label, row.changeCents])).toEqual([["Ivory linen", -30_000], ["White linen", 30_000]]);
  });

  it("says what is in a package of the same name when that is what differs", () => {
    const comparison = compare({ drinks: [{ ...lines.drinks[0], lines: ["House red"] }] });
    expect(changed(comparison)).toEqual([
      expect.objectContaining({ changeCents: 0, current: { text: "House red, Lager", cents: 90_000 }, option: { text: "House red", cents: 90_000 } }),
    ]);
  });

  it("works each side out for its own guests", () => {
    const comparison = compare({}, 120);
    expect(changed(comparison)).toEqual([expect.objectContaining({ label: "Price Per Guest", changeCents: 60_000 })]);
    expect(comparison.total.option).toBe(572_000);
    expect(comparison.perGuest.option).toBe(4_767);
  });

  it("gives no price per guest without a guest count", () => {
    expect(compareOption(uuid(7), { lines, guestCount: null }, current).perGuest).toEqual({ current: null, option: 5_060, changeCents: null });
  });

  it("shows a charge only one side has, its changed rate, and none that comes to nothing", () => {
    const discount: Adjustment = { id: "discount", label: "Discount", type: "discount", mode: "fixed", amount: 20_000, appliesTo: "all" };
    const tax: Adjustment = { id: "tax", label: "Sales tax", type: "tax", mode: "percent", amount: 0, appliesTo: "all" };
    const comparison = compare({ adjustments: [{ ...service, amount: 12 }, discount, tax] });
    expect(comparison.charges).toEqual([
      expect.objectContaining({ label: "Service charge", changeCents: 9_200, current: { text: "10%", cents: 46_000 }, option: { text: "12%", cents: 55_200 } }),
      expect.objectContaining({ label: "Discount", changeCents: -20_000, current: null, option: { text: "", cents: -20_000 } }),
    ]);
  });

  it("compares with a newer version's lines once there is one", () => {
    const v4 = { ...v3, catering: { ...v3.catering, perGuestCents: 3_400 } };
    const comparison = compareOption(uuid(7), { lines: optionLinesOf(v4, []), guestCount: GUESTS }, current);
    expect(changed(comparison)).toEqual([expect.objectContaining({ label: "Price Per Guest", changeCents: -40_000 })]);
  });
});

describe("an option's price", () => {
  it("is what a version with the same lines costs", () => {
    const edited = document({ drinks: [fullBar], rentals: [{ ...linen, quantity: 12 }], fees: [{ id: "delivery", name: "Delivery", amountCents: 15_000 }] });
    const version = structuredPricing(edited, edited.adjustments!, GUESTS);
    expect(optionTotals(optionLinesOf(edited, []), GUESTS)).toEqual({ totalCents: version.totalCents, perGuestCents: Math.round(version.totalCents / GUESTS) });
  });

  it("takes the template's charges while the version has none of its own", () => {
    expect(optionLinesOf(document({ adjustments: null }), [service]).adjustments).toEqual([service]);
  });
});

describe("the version made from an option", () => {
  const other = { id: "notes", title: "Good to know", content: rich.doc(rich.p("Parking is behind the hall.")), lines: [] };

  it("has the option's lines in the current version's document", () => {
    const made = documentWithOption({ ...v3, pdfTotalCents: 1, schedule: [{ id: "s1", time: "5pm", description: "Arrival" }] }, { ...lines, drinks: [{ ...lines.drinks[0], ...fullBar }] });
    expect(made.drinks.map((pack) => pack.name)).toEqual(["Full bar"]);
    expect(made.schedule).toHaveLength(1);
    expect(made.pdfTotalCents).toBeNull();
    expect(optionLinesOf(made, [])).toEqual({ ...lines, drinks: made.drinks });
  });

  it("keeps the wording of the version's custom sections and those with no prices", () => {
    const reworded = { ...v3.customSections[0], content: rich.doc(rich.p("Set up by ten.")) };
    const made = documentWithOption({ ...v3, customSections: [reworded, other] }, { ...lines, customSections: [{ ...lines.customSections[0], lines: [] }] });
    expect(made.customSections).toEqual([{ ...reworded, lines: [] }, other]);
  });

  it("drops a priced section the option left out and adds one it has", () => {
    const florals = { id: "florals", title: "Florals", content: rich.doc(rich.p("")), lines: [{ id: "f1", name: "Arch", amountCents: 50_000 }] };
    expect(documentWithOption(v3, { ...lines, customSections: [florals, other] }).customSections).toEqual([florals]);
  });
});
