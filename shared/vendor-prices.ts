import { z } from "zod";
import { changeBetween, type Answer, type FigureChange, type LeftOut } from "./analytics";
import { barContainerLabels, barContainerSchema, costSourceSchema } from "./inventory";
import { id, timestamp } from "./schema-primitives";
import { formatBusinessDate } from "./time";
import { convert, unitLabel, unitSchema, type ItemConversions, type Unit } from "./units";

// Vendor Price History (Analytics › Operations): one item's prices from each
// supplier in one common unit, and what the latest change does to the recipes
// that use it. The API answers what was recorded; everything worked out from it
// is here. Amounts are cents. A price per unit has fractions of a cent and is
// rounded only where it is written.

// ---- The API's answers ------------------------------------------------------

const pack = {
  packCount: z.number().int().nullable(),
  eachSize: z.object({ quantity: z.number(), unit: unitSchema }).nullable(),
};
// GET /api/analytics/vendor-prices/items: what the picker offers, the item whose
// price was recorded last first.
export const vendorPriceItemSchema = z.object({ id, name: z.string(), unit: unitSchema, latestAt: timestamp });
export type VendorPriceItem = z.infer<typeof vendorPriceItemSchema>;

export const vendorPriceSchema = z.object({
  id,
  at: timestamp,
  source: costSourceSchema,
  // What one purchase unit cost.
  costCents: z.number().int(),
  vendorId: id.nullable(),
  // A vendor's present name when it has a record, else its name on the price.
  vendorName: z.string().nullable(),
  // The pack as it was then; no purchase unit means nobody recorded it.
  purchaseUnit: unitSchema.nullable(),
  ...pack,
});
export type VendorPrice = z.infer<typeof vendorPriceSchema>;

// GET /api/analytics/vendor-prices?item=: the item with its present pack, its
// prices oldest first, and its line (or lines) in each recipe that uses it.
export const vendorPricesSchema = z.object({
  item: z.object({
    id, name: z.string(),
    // The common unit its prices are compared in.
    unit: unitSchema,
    // Bar stock: what one "each" is, for the words "per bottle".
    container: barContainerSchema.nullable(),
    purchaseUnit: unitSchema,
    ...pack,
  }),
  prices: vendorPriceSchema.array(),
  // Null for someone who may not see the Recipe Book.
  recipes: z.object({
    id, name: z.string(), servings: z.number().nullable(),
    lines: z.object({ quantity: z.number().nullable(), unit: unitSchema.nullable() }).array(),
  }).array().nullable(),
});
export type VendorPrices = z.infer<typeof vendorPricesSchema>;
type Item = VendorPrices["item"];
export type PricedRecipe = NonNullable<VendorPrices["recipes"]>[number];

// ---- One common unit --------------------------------------------------------

// The unit an item's prices are compared in: its stock unit. A case holds a
// different number from one vendor to the next, so stock kept by the case is
// compared by the each.
export const commonUnit = (stockUnit: Unit): Unit => (stockUnit === "case" ? "each" : stockUnit);
// Its name in words, or null for a plain "each".
export const unitName = ({ unit, container }: Pick<Item, "unit" | "container">): string | null =>
  unit !== "each" ? unitLabel(unit) : container && barContainerLabels[container].toLowerCase();

// `convert` keeps six decimals, too few for a gram in pounds, so it is asked
// about a million at a time.
const MANY = 1_000_000;
function inUnit(quantity: number, from: Unit, to: Unit, conversions: ItemConversions): number | null {
  const converted = convert(quantity * MANY, from, to, conversions);
  return converted.ok ? converted.value / MANY : null;
}
// Past nine decimals of a cent there is only float noise, which would read as a
// change between two equal prices.
const tidy = (cents: number) => Number(cents.toFixed(9));

// A price per common unit, by the pack it was priced in and never the item's
// present one: $24 for a case of 12 and $30 for a case of 15 are both $2.00.
// Null when it can't be compared. A price with no pack recorded is compared only
// where the item is known to have always been bought by the common unit itself.
export function pricePerUnit(price: Pick<VendorPrice, "costCents" | "purchaseUnit" | "packCount" | "eachSize">, { unit, boughtByUnit }: { unit: Unit; boughtByUnit: boolean }): number | null {
  if (!price.purchaseUnit) return boughtByUnit ? price.costCents : null;
  const holds = inUnit(1, price.purchaseUnit, unit, price);
  return holds ? tidy(price.costCents / holds) : null;
}
// Whether the item, and every price of it with a pack, is bought by the common
// unit. One bought by the case at any time leaves in doubt what a price with no
// pack was for.
const alwaysBoughtByUnit = ({ item, prices }: Pick<VendorPrices, "item" | "prices">) =>
  [item, ...prices].every(({ purchaseUnit }) => !purchaseUnit || purchaseUnit === item.unit);

// ---- Suppliers and the chart ------------------------------------------------

// `name` is null for the prices nobody recorded a supplier for.
export type Supplier = { key: string; name: string | null };
const UNKNOWN = "unknown";
const supplierOf = ({ vendorId, vendorName }: Pick<VendorPrice, "vendorId" | "vendorName">): Supplier => {
  const name = vendorName?.trim() || null;
  return { key: vendorId ? `id:${vendorId}` : name ? `name:${name.toLowerCase()}` : UNKNOWN, name };
};
// Each price's supplier. A price with only a name belongs to the vendor on
// record with that name, so one vendor is never two lines; not when two records
// share the name.
function suppliersOf(prices: readonly VendorPrice[]): Supplier[] {
  const own = prices.map(supplierOf);
  const onRecord = new Map(own.filter(({ key }) => key.startsWith("id:")).map((supplier) => [supplier.key, supplier]));
  return own.map((supplier) => {
    if (!supplier.key.startsWith("name:")) return supplier;
    const named = [...onRecord.values()].filter(({ name }) => `name:${name?.toLowerCase()}` === supplier.key);
    return named.length === 1 ? named[0] : supplier;
  });
}

export const priceSources = ["all", ...costSourceSchema.options] as const;
export type PriceSource = (typeof priceSources)[number];

export type ComparedPrice = VendorPrice & { supplier: Supplier; perUnitCents: number | null };
type Comparable = ComparedPrice & { perUnitCents: number };
const isComparable = (price: ComparedPrice): price is Comparable => price.perUnitCents !== null;

// The lines a chart can tell apart by colour.
const MAX_LINES = 3;

// What the card shows of an item's prices under its source filter.
export type PriceReport = {
  // Every price, oldest first, comparable or not.
  prices: ComparedPrice[];
  // The suppliers with a line, in their fixed order: the filter never moves one
  // to another place, so it never recolours a line.
  lines: Supplier[];
  // How many of the suppliers in `prices` have no line, only their table rows.
  unlined: number;
  // A row to each price on a line, valued under its supplier's key.
  rows: { key: string; label: string; values: Record<string, number> }[];
  // The latest comparable price, and the change from the one before it,
  // whichever supplier each is from. No change after a first price.
  latest: Comparable | null;
  change: FigureChange | null;
  // The latest price as an answer, with how many prices it was picked from.
  answer: Answer;
};

const answerOf = (cents: number, records: number, leftOut: LeftOut[] = []): Answer =>
  cents ? { state: "value", value: cents, records, leftOut } : { state: "zero", value: 0, records, leftOut };

export function priceReport({ item, prices: recorded }: VendorPrices, source: PriceSource): PriceReport {
  const suppliers = suppliersOf(recorded);
  const bought = { unit: item.unit, boughtByUnit: alwaysBoughtByUnit({ item, prices: recorded }) };
  const all = recorded.map((price, i): ComparedPrice => ({ ...price, supplier: suppliers[i], perUnitCents: pricePerUnit(price, bought) }));
  const prices = source === "all" ? all : all.filter((price) => price.source === source);
  const comparable = prices.filter(isComparable);

  // Over every price, whatever the filter: the supplier of the latest one
  // first, and the prices with no supplier last.
  const ordered = new Map<string, Supplier>();
  for (const { supplier } of all.filter(isComparable).reverse())
    if (!ordered.has(supplier.key)) ordered.set(supplier.key, supplier);
  const lines = [...ordered.values()].sort((a, b) => Number(a.key === UNKNOWN) - Number(b.key === UNKNOWN)).slice(0, MAX_LINES);
  const lined = new Set(lines.map(({ key }) => key));
  const rows = comparable.filter(({ supplier }) => lined.has(supplier.key))
    .map((price) => ({ key: price.id, label: formatBusinessDate(price.at), values: { [price.supplier.key]: price.perUnitCents } }));

  const [before, latest] = [comparable.at(-2), comparable.at(-1)];
  const leftOut: LeftOut[] = prices.length > comparable.length ? [{ reason: "unit_not_comparable", count: prices.length - comparable.length }] : [];
  return {
    prices, lines, rows,
    unlined: new Set(prices.flatMap(({ supplier }) => (lined.has(supplier.key) ? [] : [supplier.key]))).size,
    latest: latest ?? null,
    change: latest && before ? changeBetween("money", answerOf(latest.perUnitCents, 1), answerOf(before.perUnitCents, 1)) : null,
    answer: latest ? answerOf(latest.perUnitCents, comparable.length, leftOut)
      : prices.length ? { state: "not_enough_data", reason: "no_comparable_units", records: 0, leftOut }
        : { state: "no_records", records: 0, leftOut },
  };
}

// ---- Recipes ----------------------------------------------------------------

export type RecipeChange = {
  id: string;
  name: string;
  // For the full recipe, and for one serving where it says how many it makes.
  fullCents: number | null;
  servingCents: number | null;
  // Why there is no number: a line's unit can't be converted, or no line gives
  // an amount.
  problem: "unit" | "amount" | null;
};

// What a change in the item's price per common unit does to each recipe with it:
// the change times the amount in its lines, by the item's present pack. A line
// with no amount ("as needed") has no cost to change.
export function recipeChanges({ item, recipes }: { item: Item; recipes: readonly PricedRecipe[] }, changeCents: number): RecipeChange[] {
  return recipes.map(({ id, name, servings, lines }) => {
    const amounts = lines.flatMap(({ quantity, unit }) => (quantity === null || !unit ? [] : [inUnit(quantity, unit, item.unit, item)]));
    const problem = !amounts.length ? "amount" : amounts.includes(null) ? "unit" : null;
    const fullCents = problem ? null : tidy(amounts.reduce<number>((all, amount) => all + (amount ?? 0), 0) * changeCents);
    return { id, name, fullCents, servingCents: fullCents === null || !servings ? null : fullCents / servings, problem };
  });
}
