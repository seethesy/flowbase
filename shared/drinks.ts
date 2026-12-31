import { z } from "zod";
import { id, text, timestamp } from "./schema-primitives";
import { counted } from "./plural";

// Drink packages and an event's Drinks tab.
//
// A package ("Premium Open Bar") is named for the client and lists Bar
// Inventory items. Each line has a primary item, backups in order (what stands
// in when the primary is out of stock) and an amount: a fixed number, so many
// per guest, or 1 per N guests. Amounts are in the item's stock unit and round
// up to whole units. An event picks packages; its Drinks tab works out each
// item's quantity from the guest count, takes a primary's shortfall from its
// backups in order, and lets the event change a quantity, remove an item or add
// one just for itself without touching the package in Settings.

export const drinkAmountTypes = ["fixed", "per_guest", "per_guests"] as const;
export const drinkAmountTypeSchema = z.enum(drinkAmountTypes);
export type DrinkAmountType = z.infer<typeof drinkAmountTypeSchema>;
export const drinkAmountLabels: Record<DrinkAmountType, string> = {
  fixed: "Fixed",
  per_guest: "Per Guest",
  per_guests: "1 per N guests",
};

export const drinkAmountSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fixed"), value: z.number().finite().min(0, "Enter 0 or more.").max(100_000) }),
  z.object({ type: z.literal("per_guest"), value: z.number().finite().positive("Enter more than 0.").max(1_000) }),
  // 1 per `value` guests (e.g. 1 per 20 guests).
  z.object({ type: z.literal("per_guests"), value: z.number().int("Enter whole guests.").min(1, "Enter 1 or more guests.").max(10_000) }),
]);
export type DrinkAmount = z.infer<typeof drinkAmountSchema>;

// What a line's amount comes to for a guest count, rounded up to whole units.
export function drinkQuantity(amount: DrinkAmount, guests: number): number {
  const raw =
    amount.type === "fixed" ? amount.value : amount.type === "per_guest" ? amount.value * guests : guests / amount.value;
  // Round off floating dust (0.1 * 30 = 3.0000000000000004) before rounding up.
  return Math.max(0, Math.ceil(Math.round(raw * 1_000_000) / 1_000_000));
}

export function drinkAmountText(amount: DrinkAmount): string {
  if (amount.type === "fixed") return `${amount.value} fixed`;
  if (amount.type === "per_guest") return `${amount.value} per guest`;
  return `1 per ${counted(amount.value, "guest")}`;
}

// --- Packages ----------------------------------------------------------

export const MAX_BACKUPS = 5;
export const drinkLineInputSchema = z.object({
  itemId: id,
  backups: z.array(id).max(MAX_BACKUPS, `A line has at most ${MAX_BACKUPS} backups.`).default([]),
  amount: drinkAmountSchema,
});
export type DrinkLineInput = z.input<typeof drinkLineInputSchema>;
// A package's lines as stored (drink_packages.lines).
export type DrinkPackageLines = z.output<typeof drinkLineInputSchema>[];

export const MAX_PACKAGE_LINES = 60;

// --- Type and pricing ------------------------------------------------

export const drinkTypes = ["non_alcoholic", "alcoholic"] as const;
export const drinkTypeSchema = z.enum(drinkTypes);
export type DrinkType = z.infer<typeof drinkTypeSchema>;
export const drinkTypeLabels: Record<DrinkType, string> = { non_alcoholic: "Non-Alcoholic", alcoholic: "Alcoholic" };
// Bar Inventory categories that make a package alcoholic when it was migrated.
export const alcoholCategories = ["Beer", "Wine", "Champagne", "Liquor", "Cordials"];

const priceCents = z.number().int("Whole cents.").min(0, "Enter 0 or more.").max(100_000_00).nullable();
const servings = z.number().finite().positive("Enter more than 0.").max(100);
// How a package is priced:
// - per_guest: price × guests;
// - per_serving_hourly: price per serving × servings per guest per hour × guests × bar hours;
// - per_serving (custom packages): price per serving × servings per guest × guests;
// - single: one price for the event.
export const drinkPricingModes = ["per_guest", "per_serving_hourly", "per_serving", "single"] as const;
export type DrinkPricingMode = (typeof drinkPricingModes)[number];
export const drinkPricingLabels: Record<DrinkPricingMode, string> = {
  per_guest: "Per Guest",
  per_serving_hourly: "Per Serving, Hourly",
  per_serving: "Per Serving",
  single: "Single Package Cost",
};
export const drinkPricingSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("per_guest"), priceCents }),
  z.object({ mode: z.literal("per_serving_hourly"), priceCents, servingsPerGuestPerHour: servings }),
  z.object({ mode: z.literal("per_serving"), priceCents, servingsPerGuest: servings }),
  z.object({ mode: z.literal("single"), priceCents }),
]);
export type DrinkPricing = z.infer<typeof drinkPricingSchema>;
// Modes a catalog package offers, and a custom package for one event.
export const catalogPricingModes: Record<DrinkType, DrinkPricingMode[]> = {
  non_alcoholic: ["per_guest", "single"],
  alcoholic: ["per_guest", "per_serving_hourly", "single"],
};
export const customPricingModes: Record<DrinkType, DrinkPricingMode[]> = {
  non_alcoholic: ["single"],
  alcoholic: ["per_serving", "single"],
};
const pricingIssue = (type: DrinkType, pricing: DrinkPricing, modes: Record<DrinkType, DrinkPricingMode[]>) =>
  modes[type].includes(pricing.mode) ? null
    : type === "non_alcoholic" ? "Non-alcoholic packages are priced per guest or as a single package cost."
      : "Choose a pricing mode this package offers.";

// A package's price on an event, in cents (rounded to the cent): null while it
// has no price. `guests` is the event's guest count; `barHours` the bar's hours.
export function drinkPackagePriceCents(pricing: DrinkPricing, context: { guests: number; barHours: number }): number | null {
  if (pricing.priceCents === null) return null;
  const raw = pricing.mode === "per_guest" ? pricing.priceCents * context.guests
    : pricing.mode === "per_serving_hourly" ? pricing.priceCents * pricing.servingsPerGuestPerHour * context.guests * context.barHours
      : pricing.mode === "per_serving" ? pricing.priceCents * pricing.servingsPerGuest * context.guests
        : pricing.priceCents;
  return Math.round(Math.round(raw * 1_000) / 1_000);
}

// Bar hours default to the event's duration ("17:00"–"22:00" → 5; past
// midnight wraps), in quarter hours.
export function eventHours(startTime: string | null, endTime: string | null): number {
  if (!startTime || !endTime) return 0;
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const span = (minutes(endTime) - minutes(startTime) + 24 * 60) % (24 * 60);
  return Math.round(span / 15) / 4;
}

// --- Servings -----------------------------------------------------------------

// What a package's servings on an event are worked out from: so many for each guest,
// for each hour of its bar or for the whole event.
export const packageServingsSchema = z.object({
  perGuest: z.number(),
  // Null: the number is for the whole event, not for an hour.
  hours: z.number().nullable(),
  guests: z.number().int(),
});
export type PackageServings = z.infer<typeof packageServingsSchema>;

// Null while the number, the guests or the hours are missing. `perHour` is the
// package's own number beside its pricing; a package priced per serving has one there.
export function servingsRule(pricing: DrinkPricing, perHour: number | null, event: { guests: number | null; hours: number }): PackageServings | null {
  if (!event.guests) return null;
  if (pricing.mode === "per_serving") return { perGuest: pricing.servingsPerGuest, hours: null, guests: event.guests };
  const number = pricing.mode === "per_serving_hourly" ? pricing.servingsPerGuestPerHour : perHour;
  return number && event.hours ? { perGuest: number, hours: event.hours, guests: event.guests } : null;
}
const plain = (value: number) => String(Math.round(value * 100) / 100);
const servingsCount = ({ perGuest, hours, guests }: PackageServings) => Math.round(Math.round(perGuest * guests * (hours ?? 1) * 1000) / 1000);
export const servingsText = (rule: PackageServings) => {
  const count = servingsCount(rule);
  return `${count.toLocaleString("en-US")} ${count === 1 ? "serving" : "servings"}`;
};
// "2 × 120 guests × 4 hours".
export const servingsFormula = ({ perGuest, hours, guests }: PackageServings) =>
  [plain(perGuest), `${guests.toLocaleString("en-US")} ${guests === 1 ? "guest" : "guests"}`, ...(hours === null ? [] : [`${plain(hours)} ${hours === 1 ? "hour" : "hours"}`])].join(" × ");
// "2 per guest per hour".
export const servingsRate = ({ perGuest, hours }: PackageServings) => `${plain(perGuest)} per guest${hours === null ? "" : " per hour"}`;

export const drinkPackageInputSchema = z
  .object({
    name: text(120).min(1, "Name the package."),
    clientDescription: text(2000).default(""),
    type: drinkTypeSchema.default("non_alcoholic"),
    pricing: drinkPricingSchema.default({ mode: "per_guest", priceCents: null }),
    // How many servings a guest has in an hour, for the BEO: never part of the price.
    // A package priced per serving, hourly has its number in its pricing instead.
    servingsPerGuestPerHour: servings.nullable().default(null),
    lines: z.array(drinkLineInputSchema).max(MAX_PACKAGE_LINES).default([]),
    // Menu items labeled as a drink (recipes in "Drinks"); no amount or backups.
    menuItems: z.array(id).max(MAX_PACKAGE_LINES).default([]),
  })
  .strict()
  .superRefine((input, ctx) => {
    const issue = pricingIssue(input.type, input.pricing, catalogPricingModes);
    if (issue) ctx.addIssue({ code: "custom", path: ["pricing", "mode"], message: issue });
    if (new Set(input.menuItems).size !== input.menuItems.length)
      ctx.addIssue({ code: "custom", path: ["menuItems"], message: "List each menu item once." });
    const seen = new Set<string>();
    input.lines.forEach((line, index) => {
      if (line.backups.includes(line.itemId))
        ctx.addIssue({ code: "custom", path: ["lines", index, "backups"], message: "A backup can't be the line's own item." });
      if (new Set(line.backups).size !== line.backups.length)
        ctx.addIssue({ code: "custom", path: ["lines", index, "backups"], message: "List each backup once." });
      if (seen.has(line.itemId))
        ctx.addIssue({ code: "custom", path: ["lines", index, "itemId"], message: "An item appears once per package." });
      seen.add(line.itemId);
    });
  });
export type DrinkPackageInput = z.input<typeof drinkPackageInputSchema>;

export const drinkPackageLineSchema = z.object({
  itemId: id,
  itemName: z.string(),
  unit: z.string(),
  // Archived in Bar Inventory: the line shows a warning.
  archived: z.boolean(),
  backups: z.array(z.object({ itemId: id, itemName: z.string(), archived: z.boolean() })),
  amount: drinkAmountSchema,
});
export type DrinkPackageLine = z.infer<typeof drinkPackageLineSchema>;

export const drinkMenuItemSchema = z.object({ recipeId: id, name: z.string(), archived: z.boolean() });
export type DrinkMenuItem = z.infer<typeof drinkMenuItemSchema>;
export const drinkPackageSchema = z.object({
  id,
  name: z.string(),
  clientDescription: z.string(),
  type: drinkTypeSchema,
  pricing: drinkPricingSchema,
  servingsPerGuestPerHour: z.number().nullable().default(null),
  lines: z.array(drinkPackageLineSchema),
  menuItems: z.array(drinkMenuItemSchema),
  archived: z.boolean(),
  // A line names an item archived in Bar Inventory.
  warnings: z.number().int(),
  updatedAt: timestamp,
});
export type DrinkPackage = z.infer<typeof drinkPackageSchema>;

// --- An event's drinks --------------------------------------------------

// The quantity an item takes when it was changed by hand on this event.
const handQuantity = z.number().finite().min(0).max(1_000_000);
export const eventDrinkPackageInputSchema = z.object({
  packageId: id,
  // Item id -> quantity changed by hand on this event (kept when the guest
  // count changes).
  quantities: z.record(id, handQuantity).default({}),
  // Package items taken off this event.
  removed: z.array(id).max(MAX_PACKAGE_LINES).default([]),
  // This event's price (cents) and, for hourly pricing, servings per
  // guest per hour and bar hours (default: the event's duration). Unset: the
  // package's. Never changes the package in Settings.
  priceCents: priceCents.optional(),
  servingsPerGuestPerHour: servings.optional(),
  barHours: z.number().finite().positive("Enter more than 0.").max(48).optional(),
});
export const eventDrinkExtraSchema = z.object({ itemId: id, quantity: handQuantity });

// A package made for this event only. A line is a Bar Inventory item
// (with an amount, counted in the bar quantities as package lines are), a drink
// menu item, or a custom drink name (only the name, for this event: no item,
// amount or stock).
export const customDrinkLineSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("bar"), itemId: id, amount: drinkAmountSchema }),
  z.object({ kind: z.literal("menu"), recipeId: id }),
  z.object({ kind: z.literal("custom"), name: text(120).min(1, "Name the drink.") }),
]);
export type CustomDrinkLine = z.infer<typeof customDrinkLineSchema>;
export const customDrinkPackageSchema = z
  .object({
    id,
    name: text(120).min(1, "Name the package."),
    type: drinkTypeSchema,
    pricing: drinkPricingSchema,
    lines: z.array(customDrinkLineSchema).max(MAX_PACKAGE_LINES).default([]),
  })
  .superRefine((input, ctx) => {
    const issue = pricingIssue(input.type, input.pricing, customPricingModes);
    if (issue) ctx.addIssue({ code: "custom", path: ["pricing", "mode"], message: issue });
  });
export type CustomDrinkPackage = z.infer<typeof customDrinkPackageSchema>;

export const eventDrinksInputSchema = z
  .object({
    packages: z.array(eventDrinkPackageInputSchema).max(20).default([]),
    // Items added just for this event.
    extras: z.array(eventDrinkExtraSchema).max(100).default([]),
    custom: z.array(customDrinkPackageSchema).max(20).default([]),
  })
  .strict()
  .refine((input) => new Set(input.packages.map((p) => p.packageId)).size === input.packages.length, "Add each package once.")
  .refine((input) => new Set(input.extras.map((e) => e.itemId)).size === input.extras.length, "Add each item once.")
  .refine((input) => new Set(input.custom.map((c) => c.id)).size === input.custom.length, "Add each custom package once.");
export type EventDrinksInput = z.input<typeof eventDrinksInputSchema>;
export type EventDrinksValue = z.output<typeof eventDrinksInputSchema>;
// As stored in event_drinks.value: older rows have no custom packages.
export type StoredEventDrinks = Omit<EventDrinksValue, "custom"> & { custom?: CustomDrinkPackage[] };

// A primary's quantity split across what each item can cover, in order: the
// primary first, then backup 1, backup 2… What none can cover is the shortfall.
// `available` is each item's projected stock for the event, null when unknown
// (taken as enough).
export function splitAcrossBackups(quantity: number, available: (number | null)[]): { parts: number[]; shortfall: number } {
  const parts = available.map(() => 0);
  let left = quantity;
  for (let index = 0; index < available.length && left > 0; index += 1) {
    const can = available[index];
    const take = can === null ? left : Math.max(0, Math.min(left, Math.floor(can)));
    parts[index] = take;
    left -= take;
  }
  return { parts, shortfall: left };
}

export const eventDrinkRowSchema = z.object({
  // The item this row takes from.
  itemId: id,
  itemName: z.string(),
  unit: z.string(),
  quantity: z.number(),
  // The item's projected stock for the event date; null when unknown.
  stock: z.number().nullable(),
  // "Backup N for <primary>" rows: N, else null.
  backupNumber: z.number().int().nullable(),
  primaryName: z.string().nullable(),
  // The package line's item (the primary) this row belongs to.
  lineItemId: id,
  // On the primary's row: changed by hand on this event.
  handChanged: z.boolean(),
  // On the primary's row: what the line needs in all, and what nobody covers.
  needed: z.number(),
  shortfall: z.number(),
});
export type EventDrinkRow = z.infer<typeof eventDrinkRowSchema>;

export const eventDrinksSchema = z.object({
  eventId: id,
  // Servings when set, else guests (as the pull list counts).
  guests: z.number().int(),
  // The bar's hours by default (the event's duration).
  eventHours: z.number(),
  packages: z.array(
    z.object({
      // A catalog package's id, or a custom package's own id.
      packageId: id,
      // Made for this event only.
      custom: z.boolean().default(false),
      name: z.string(),
      clientDescription: z.string().default(""),
      type: drinkTypeSchema,
      // The pricing on this event (the package's, with this event's changes).
      pricing: drinkPricingSchema,
      barHours: z.number(),
      // What the package comes to on this event, in cents; null while unpriced.
      priceCents: z.number().int().nullable(),
      archived: z.boolean(),
      rows: z.array(eventDrinkRowSchema),
      removed: z.array(z.object({ itemId: id, itemName: z.string() })),
      // Drink menu items and custom drink names: not stock, not in the bar quantities.
      menuItems: z.array(z.object({ recipeId: id, name: z.string() })).default([]),
      customDrinks: z.array(z.string()).default([]),
    }),
  ),
  extras: z.array(z.object({ itemId: id, itemName: z.string(), unit: z.string(), quantity: z.number(), stock: z.number().nullable() })),
  // What the event saved, to send back with a change.
  value: z.object({
    packages: z.array(z.object({
      packageId: id, quantities: z.record(id, z.number()), removed: z.array(id),
      priceCents: z.number().int().nullable().optional(), servingsPerGuestPerHour: z.number().optional(), barHours: z.number().optional(),
    })),
    extras: z.array(z.object({ itemId: id, quantity: z.number() })),
    custom: z.array(customDrinkPackageSchema).default([]),
  }),
  canEdit: z.boolean(),
});
export type EventDrinks = z.infer<typeof eventDrinksSchema>;

export type DrinkLineNeed = { itemId: string; quantity: number; handChanged: boolean };
// The quantity each of a package's lines needs on this event: the hand-changed
// quantity, else the amount rule for the guests. Removed items are left out.
export function packageNeeds(
  lines: readonly { itemId: string; amount: DrinkAmount }[],
  saved: { quantities: Record<string, number>; removed: readonly string[] },
  guests: number,
): DrinkLineNeed[] {
  return lines
    .filter((line) => !saved.removed.includes(line.itemId))
    .map((line) => {
      const hand = saved.quantities[line.itemId];
      return hand === undefined
        ? { itemId: line.itemId, quantity: drinkQuantity(line.amount, guests), handChanged: false }
        : { itemId: line.itemId, quantity: hand, handChanged: true };
    });
}

// A catalog package's pricing on one event: the package's, with this
// event's price and (hourly) servings changed when set.
export function eventPackagePricing(
  pricing: DrinkPricing,
  saved: { priceCents?: number | null; servingsPerGuestPerHour?: number },
): DrinkPricing {
  const price = saved.priceCents === undefined ? pricing.priceCents : saved.priceCents;
  if (pricing.mode === "per_serving_hourly")
    return { ...pricing, priceCents: price, servingsPerGuestPerHour: saved.servingsPerGuestPerHour ?? pricing.servingsPerGuestPerHour };
  return { ...pricing, priceCents: price };
}

// A menu item labeled as a drink: its category or another of its
// categories is "Drinks".
export const isDrinkRecipe = (recipe: { category: string; otherCategories?: readonly { category: string }[] }) =>
  recipe.category === "Drinks" || (recipe.otherCategories ?? []).some((each) => each.category === "Drinks");
