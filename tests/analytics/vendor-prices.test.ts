import { describe, expect, it } from "vitest";
import { answerValue } from "../../shared/analytics";
import { commonUnit, pricePerUnit, priceReport, recipeChanges, unitName, type PricedRecipe, type VendorPrice, type VendorPrices } from "../../shared/vendor-prices";
import { describeChange } from "../../src/components/reports/format";

// The arithmetic of Vendor Price History: a common unit, suppliers in a fixed
// order, the latest change and what it does to recipes.
const id = (n: number) => `d1150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const harbor = { vendorId: id(901), vendorName: "Harbor Wine" };
const summit = { vendorId: id(902), vendorName: "Summit Beverage" };
const caseOf = (packCount: number) => ({ purchaseUnit: "case" as const, packCount });
const prosecco: VendorPrices["item"] = { id: id(1), name: "Prosecco", unit: "each", container: "bottle", purchaseUnit: "case", packCount: 12, eachSize: null };
// The nth price, on the nth of March.
const price = (n: number, costCents: number, more: Partial<VendorPrice> = {}): VendorPrice => ({
  id: id(100 + n), at: `2026-03-${String(n).padStart(2, "0")}T15:00:00.000Z`, source: "receiving", costCents,
  ...harbor, ...caseOf(12), eachSize: null, ...more,
});
const of = (prices: VendorPrice[], item = prosecco, recipes: VendorPrices["recipes"] = []): VendorPrices => ({ item, prices, recipes });
const perUnit = (history: VendorPrices) => priceReport(history, "all").prices.map(({ perUnitCents }) => perUnitCents);

describe("one common unit", () => {
  it("compares a case of 12 and a case of 15 by the bottle, each by its own pack", () => {
    expect(perUnit(of([price(1, 2400), price(2, 3000, caseOf(15))]))).toEqual([200, 200]);
    // The item's present pack changes nothing about them.
    expect(perUnit(of([price(1, 2400), price(2, 3000, caseOf(15))], { ...prosecco, packCount: 6 }))).toEqual([200, 200]);
  });

  it("compares an item stocked by the case by the each", () => {
    expect(commonUnit("case")).toBe("each");
    expect(commonUnit("lb")).toBe("lb");
  });

  it("converts weights and volumes, and a pack by what one of it holds", () => {
    const flour = { unit: "lb" as const, boughtByUnit: false };
    expect(pricePerUnit({ costCents: 100, purchaseUnit: "oz", packCount: null, eachSize: null }, flour)).toBeCloseTo(1600, 6);
    // Six decimals of a pound to the gram would make this 453.51.
    expect(pricePerUnit({ costCents: 1, purchaseUnit: "g", packCount: null, eachSize: null }, flour)).toBeCloseTo(453.592, 3);
    expect(pricePerUnit({ costCents: 6000, ...caseOf(6), eachSize: { quantity: 5, unit: "lb" } }, flour)).toBeCloseTo(200, 6);
  });

  it("keeps the fractions of a cent, so nothing is rounded before it is compared", () => {
    const report = priceReport(of([price(1, 1000), price(2, 1001)]), "all");
    expect(report.prices[0].perUnitCents).toBeCloseTo(83.333333, 6);
    expect(answerValue(report.change!.amount)).toBeCloseTo(1 / 12, 6);
    // Two packs at the same price per bottle are no change at all.
    const same = priceReport(of([price(1, 1000), price(2, 500, caseOf(6)), price(3, 1750, caseOf(21))]), "all");
    expect(same.change!.amount).toMatchObject({ state: "zero", value: 0 });
  });

  it("flags a price it can't convert, and leaves it off the line and out of the change", () => {
    const report = priceReport(of([price(1, 2400), price(2, 900, { purchaseUnit: "lb", packCount: null }), price(3, 3000)]), "all");
    expect(report.prices.map(({ perUnitCents }) => perUnitCents)).toEqual([200, null, 250]);
    expect(report.rows.map(({ key }) => key)).toEqual([id(101), id(103)]);
    expect(report.answer).toEqual({ state: "value", value: 250, records: 2, leftOut: [{ reason: "unit_not_comparable", count: 1 }] });
    expect(describeChange(report.change!, "unit_price")).toBe("+$0.50 (+25%)");
  });

  it("takes a price with no pack at its recorded cost only where the item is bought by the common unit", () => {
    const old = price(1, 2400, { purchaseUnit: null, packCount: null, vendorId: null, vendorName: null });
    expect(perUnit(of([old]))).toEqual([null]);
    const byTheEach = { ...prosecco, purchaseUnit: "each" as const, packCount: null };
    expect(perUnit(of([old], byTheEach))).toEqual([2400]);
    expect(perUnit(of([old, price(2, 250, { purchaseUnit: "each", packCount: null })], byTheEach))).toEqual([2400, 250]);
    // Once bought by the case, so it may have been a case's price.
    expect(perUnit(of([old, price(2, 2400), price(3, 250, { purchaseUnit: "each", packCount: null })], byTheEach))).toEqual([null, 200, 250]);
    expect(priceReport(of([old]), "all").answer).toEqual({ state: "not_enough_data", reason: "no_comparable_units", records: 0, leftOut: [{ reason: "unit_not_comparable", count: 1 }] });
  });

  it("names the unit in words: a drink by its container, a plain each by none", () => {
    expect(unitName(prosecco)).toBe("bottle");
    expect(unitName({ unit: "fl_oz", container: "bottle" })).toBe("fl oz");
    expect(unitName({ unit: "each", container: null })).toBeNull();
  });
});

describe("the latest change", () => {
  it("is $2.50 against $2.00: +$0.50 and +25%, whichever supplier each is from", () => {
    const { change, latest } = priceReport(of([price(1, 2400), price(2, 3000, summit)]), "all");
    expect(latest).toMatchObject({ id: id(102), perUnitCents: 250, supplier: { name: "Summit Beverage" } });
    expect(answerValue(change!.amount)).toBe(50);
    expect(answerValue(change!.percent)).toBe(25);
    expect(describeChange(change!, "unit_price")).toBe("+$0.50 (+25%)");
  });

  it("is between the prices the source filter leaves", () => {
    const history = of([price(1, 2400), price(2, 9000, { source: "manual" }), price(3, 3000)]);
    expect(describeChange(priceReport(history, "receiving").change!, "unit_price")).toBe("+$0.50 (+25%)");
    expect(priceReport(history, "manual").change).toBeNull();
    expect(priceReport(of([price(1, 2400)]), "manual").answer).toEqual({ state: "no_records", records: 0, leftOut: [] });
  });

  it("has no percent of a price of nothing, and says a free latest price is zero", () => {
    expect(describeChange(priceReport(of([price(1, 0), price(2, 2400)]), "all").change!, "unit_price")).toBe("+$2.00");
    expect(priceReport(of([price(1, 2400), price(2, 0)]), "all").answer).toMatchObject({ state: "zero", value: 0 });
  });
});

describe("suppliers", () => {
  const names = (history: VendorPrices, source: "all" | "manual" | "receiving" = "all") => priceReport(history, source).lines.map(({ name }) => name);

  it("groups by the vendor's record, else by its name whatever the capitals, else as unknown", () => {
    const report = priceReport(of([
      price(1, 2400), price(2, 2500), price(3, 2600, { vendorId: null, vendorName: "Corner Store" }),
      price(4, 2700, { vendorId: null, vendorName: "CORNER STORE " }), price(5, 2800, { vendorId: null, vendorName: null }),
    ]), "all");
    // Unknown is last although its price is the latest.
    expect(report.lines.map(({ name }) => name)).toEqual(["CORNER STORE", "Harbor Wine", null]);
    expect(report.rows.map(({ values }) => Object.keys(values)[0])).toEqual([
      `id:${harbor.vendorId}`, `id:${harbor.vendorId}`, "name:corner store", "name:corner store", "unknown",
    ]);
    expect(report.unlined).toBe(0);
  });

  it("puts a price with only a vendor's name under the vendor on record with that name", () => {
    const named = { vendorId: null, vendorName: " harbor wine" };
    const report = priceReport(of([price(1, 2400, named), price(2, 2500), price(3, 2600, summit), price(4, 2700, named)]), "all");
    expect(report.lines).toEqual([{ key: `id:${harbor.vendorId}`, name: "Harbor Wine" }, { key: `id:${summit.vendorId}`, name: "Summit Beverage" }]);
    expect(report.rows.map(({ values }) => Object.keys(values)[0])).toEqual([harbor, harbor, summit, harbor].map(({ vendorId }) => `id:${vendorId}`));
    // Two vendors on record by that name: it could be either's.
    const twice = priceReport(of([price(1, 2400, named), price(2, 2500), price(3, 2600, { ...harbor, vendorId: summit.vendorId })]), "all");
    expect(twice.lines).toHaveLength(3);
  });

  it("puts the supplier of the latest price first, and keeps the order under the filter", () => {
    const history = of([price(1, 2400), price(2, 2500, summit), price(3, 2600, { source: "manual" })]);
    expect(names(history)).toEqual(["Harbor Wine", "Summit Beverage"]);
    // Received alone, Summit's is the later price, but no line changes place.
    expect(names(history, "receiving")).toEqual(["Harbor Wine", "Summit Beverage"]);
    expect(names(history, "manual")).toEqual(["Harbor Wine", "Summit Beverage"]);
    expect(priceReport(history, "manual").rows).toHaveLength(1);
  });

  it("draws three suppliers and leaves the fourth to the table", () => {
    const vendor = (n: number) => ({ vendorId: id(900 + n), vendorName: `Vendor ${n}` });
    const report = priceReport(of([1, 2, 3, 4].map((n) => price(n, 2400 + n * 12, vendor(n)))), "all");
    expect(report.lines.map(({ name }) => name)).toEqual(["Vendor 4", "Vendor 3", "Vendor 2"]);
    expect(report.rows.map(({ key }) => key)).toEqual([id(102), id(103), id(104)]);
    expect(report.unlined).toBe(1);
    expect(report.prices).toHaveLength(4);
  });

  it("gives no line to a supplier with nothing to compare", () => {
    const report = priceReport(of([price(1, 2400), price(2, 900, { ...summit, purchaseUnit: "lb" })]), "all");
    expect(report.lines.map(({ name }) => name)).toEqual(["Harbor Wine"]);
    expect(report.unlined).toBe(1);
  });

  it("labels each point with its New York day", () => {
    // 11:30 PM on March 1 in New York.
    expect(priceReport(of([price(1, 2400, { at: "2026-03-02T04:30:00.000Z" })]), "all").rows[0].label).toBe("Mar 1, 2026");
  });
});

describe("the recipes it changes", () => {
  const recipe = (lines: PricedRecipe["lines"], servings: number | null = 8) => ({ id: id(501), name: "Bellini", servings, lines });
  const change = (lines: PricedRecipe["lines"], servings?: number | null) => recipeChanges({ item: prosecco, recipes: [recipe(lines, servings)] }, 50)[0];

  it("is $2.00 for a recipe of four, and $0.25 for each of its eight servings", () => {
    expect(change([{ quantity: 4, unit: "each" }])).toEqual({ id: id(501), name: "Bellini", fullCents: 200, servingCents: 25, problem: null });
  });

  it("adds up an item used twice, by its present pack", () => {
    expect(change([{ quantity: 1, unit: "case" }, { quantity: 4, unit: "each" }])).toMatchObject({ fullCents: 800, servingCents: 100 });
  });

  it("has no number for a serving when the recipe doesn't say how many it makes", () => {
    expect(change([{ quantity: 4, unit: "each" }], null)).toMatchObject({ fullCents: 200, servingCents: null });
  });

  it("says so when a line can't be converted, rather than count a part of the recipe", () => {
    expect(change([{ quantity: 4, unit: "each" }, { quantity: 2, unit: "cup" }])).toMatchObject({ fullCents: null, servingCents: null, problem: "unit" });
  });

  it("counts nothing for a line with no amount", () => {
    expect(change([{ quantity: null, unit: null }, { quantity: 4, unit: "each" }])).toMatchObject({ fullCents: 200, problem: null });
    expect(change([{ quantity: null, unit: null }])).toMatchObject({ fullCents: null, problem: "amount" });
  });
});
