import { and, inArray, isNull } from "drizzle-orm";
import { drinkPackagePriceCents, type EventDrinksValue } from "../../../shared/drinks";
import type { DocumentPart, StructuredDocument } from "../../../shared/structured-document";
import type { DbLike } from "../../db/client";
import { foodPackages } from "../../db/schema";
import { barHoursOf, computeDrinks, hasDrinks, savedValue } from "../events/drinks";
import { hasLinkedInventory, previewAssociatedRentals, rentalItems } from "../events/linked-inventory";
import { barItemsById, drinkMenuItems, packageRows, recipesById } from "../inventory/drink-packages";
import { drinksRecordOfLead } from "./proposal-lead";
import { drinksCopy, startingTeam, type LeadFacts } from "./proposal-structured";

// Another proposal's document made into this lead's: its sections, lines, prices
// and terms with this lead's details, without what the company has retired.

type Rental = StructuredDocument["rentals"][number];
const live = <T extends { archived: boolean }>(row: T | undefined) => row !== undefined && !row.archived;

// The document with another lead's details in it. The Team, the schedule and the
// bar's hours are what a new proposal of this lead starts with, never the
// source's people and times. What depends on the guest count or the hours is
// worked out for this lead: the drink packages' prices, and the quantities of the
// rentals its menu items bring that nobody changed by hand. `retired` names what
// was left out because it can't be chosen any more.
export async function documentForLead(
  db: DbLike, source: StructuredDocument, facts: Pick<LeadFacts, "leadId" | "eventId" | "values" | "guestCount">,
): Promise<{ document: StructuredDocument; retired: string[] }> {
  const { document: original, retired, gone } = await withoutRetired(db, source);
  const guests = facts.guestCount ?? 0;
  const record = await drinksRecordOfLead(db, facts.leadId);
  const barHours = barHoursOf(record);
  const priced = original.drinks.map((pack) => ({
    ...pack, barHours, priceCents: (pack.pricing && drinkPackagePriceCents(pack.pricing, { guests, barHours })) ?? pack.priceCents,
  }));
  // The packages as they are now, at the source's prices, then the lines that
  // name no package.
  const eventDrinks = original.eventDrinks && {
    ...original.eventDrinks, packages: original.eventDrinks.packages.map((pack) => ({ ...pack, barHours: undefined })),
  };
  const drinks = eventDrinks
    ? [
      ...drinksCopy(await computeDrinks(db, record, eventDrinks), eventDrinks).map((pack) => {
        const from = priced.find((one) => one.packageId === pack.packageId);
        return from ? { ...pack, pricing: from.pricing, priceCents: from.priceCents } : pack;
      }),
      ...priced.filter((pack) => !pack.packageId),
    ]
    : priced;
  return {
    document: {
      ...original,
      values: facts.values,
      schedule: [],
      team: await startingTeam(db, facts.leadId, facts.eventId),
      eventDrinks,
      drinks,
      rentals: await rentalsForGuests(db, original, guests, gone),
      pdfTotalCents: null,
      ownParts: [],
    },
    retired,
  };
}

async function rentalsForGuests(db: DbLike, original: StructuredDocument, guests: number, gone: Recipe[]): Promise<Rental[]> {
  if (!original.rentals.some(follows)) return original.rentals;
  const recipes = new Map(original.catering.menuItems.flatMap((item) => (item.recipeId ? [[item.recipeId, { id: item.recipeId, name: item.name }] as const] : [])));
  const [wanted, unwanted] = await Promise.all([[...recipes.values()], gone].map((list) => previewAssociatedRentals(db, guests, [], list)));
  const quantities = new Map(wanted.map((line) => [line.itemId, line.quantity]));
  // What only a retired menu item brought goes with it.
  const went = new Set(unwanted.map((line) => line.itemId).filter((itemId) => !quantities.has(itemId)));
  return original.rentals.flatMap((line) => {
    if (!follows(line)) return [line];
    if (went.has(line.itemId!)) return [];
    const quantity = quantities.get(line.itemId!);
    return [quantity === undefined ? line : { ...line, quantity, generatedQuantity: quantity }];
  });
}

// A rental its menu items bring, at the quantity they ask for.
const follows = (line: Rental) => line.source === "associated" && line.generatedQuantity === line.quantity && line.itemId !== null;

// --- What was retired -----------------------------------------------------------

type Recipe = { id: string; name: string };

// The document without rentals, packages and menu items that are archived: a
// proposal that names one can't be saved again. Their names, and the menu items
// among them.
async function withoutRetired(db: DbLike, source: StructuredDocument): Promise<{ document: StructuredDocument; retired: string[]; gone: Recipe[] }> {
  const retired = new Set<string>();
  const kept = <T>(rows: readonly T[], isLive: (row: T) => boolean, name: (row: T) => string): T[] => rows.filter((row) => {
    if (isLive(row)) return true;
    retired.add(name(row));
    return false;
  });
  const packages = source.catering.packages ?? [];
  const [recipes, foods, rentals] = await Promise.all([
    recipesById(db, [...source.catering.menuItems, ...packages.flatMap((pack) => pack.menuItems)].flatMap((item) => (item.recipeId ? [item.recipeId] : []))),
    packages.length
      ? db.select({ id: foodPackages.id }).from(foodPackages).where(and(inArray(foodPackages.id, packages.map((pack) => pack.id)), isNull(foodPackages.archivedAt)))
      : [],
    rentalItems(db, source.rentals.flatMap((line) => (line.itemId ? [line.itemId] : []))),
  ]);
  const gone: Recipe[] = [];
  const dish = (item: { recipeId: string | null; name: string }) => {
    if (!item.recipeId || live(recipes.get(item.recipeId))) return true;
    gone.push({ id: item.recipeId, name: item.name });
    return false;
  };
  const menuItems = kept(source.catering.menuItems, dish, (item) => item.name);
  const liveFoods = new Set(foods.map((row) => row.id));
  const { drinks, eventDrinks } = await liveDrinksOnly(db, source, kept);
  return {
    document: {
      ...source,
      catering: {
        ...source.catering, menuItems,
        ...(source.catering.packages && {
          packages: kept(packages, (pack) => liveFoods.has(pack.id), (pack) => pack.name)
            .map((pack) => ({ ...pack, menuItems: kept(pack.menuItems, dish, (item) => item.name) })),
        }),
      },
      rentals: kept(source.rentals, (line) => !line.itemId || Boolean(rentals.get(line.itemId)?.live), (line) => line.item),
      drinks, eventDrinks,
    },
    retired: [...retired].filter((name) => name.trim()),
    gone,
  };
}

type Keep = <T>(rows: readonly T[], isLive: (row: T) => boolean, name: (row: T) => string) => T[];
async function liveDrinksOnly(db: DbLike, source: StructuredDocument, kept: Keep): Promise<Pick<StructuredDocument, "drinks" | "eventDrinks">> {
  const value = source.eventDrinks;
  const catalogIds = [...new Set([...(value?.packages ?? []), ...source.drinks.filter((pack) => !pack.custom)].flatMap((pack) => (pack.packageId ? [pack.packageId] : [])))];
  const catalog = new Map((await packageRows(db, catalogIds)).map((row) => [row.id, row]));
  const nameOf = new Map(source.drinks.map((pack) => [pack.packageId, pack.name]));
  const isLive = (packageId: string) => catalog.get(packageId)?.archivedAt === null;
  const drinks = kept(source.drinks, (pack) => pack.custom || !pack.packageId || isLive(pack.packageId), (pack) => pack.name);
  if (!value) return { drinks, eventDrinks: null };

  const lines = value.custom.flatMap((pack) => pack.lines);
  const barIds = [...value.extras.map((extra) => extra.itemId), ...lines.flatMap((line) => (line.kind === "bar" ? [line.itemId] : []))];
  const menuIds = lines.flatMap((line) => (line.kind === "menu" ? [line.recipeId] : []));
  const [bar, menu, menuNames] = await Promise.all([barItemsById(db, barIds), drinkMenuItems(db, menuIds), recipesById(db, menuIds)]);
  const eventDrinks: EventDrinksValue = {
    packages: kept(value.packages, (pack) => isLive(pack.packageId), (pack) => nameOf.get(pack.packageId) ?? catalog.get(pack.packageId)?.name ?? "").map((pack) => {
      // Changes to lines the package has lost since mean nothing now.
      const row = catalog.get(pack.packageId)!;
      const barLines = new Set(row.lines.map((line) => line.itemId));
      return {
        ...pack,
        quantities: Object.fromEntries(Object.entries(pack.quantities).filter(([itemId]) => barLines.has(itemId))),
        removed: pack.removed.filter((lineId) => barLines.has(lineId) || row.menuItems.includes(lineId)),
      };
    }),
    extras: kept(value.extras, (extra) => live(bar.get(extra.itemId)), (extra) => bar.get(extra.itemId)?.name ?? ""),
    custom: value.custom.map((pack) => ({
      ...pack,
      lines: kept(pack.lines, (line) => (line.kind === "bar" ? live(bar.get(line.itemId)) : line.kind === "menu" ? menu.has(line.recipeId) : true),
        (line) => (line.kind === "bar" ? bar.get(line.itemId)?.name : line.kind === "menu" ? menuNames.get(line.recipeId)?.name : line.name) ?? ""),
    })),
  };
  return { drinks, eventDrinks };
}

// --- Beside an event's own ----------------------------------------------------------

// Which of the two the event has rows of its own for, a removed Drinks tab's kept
// ones included.
export async function eventOwnParts(db: DbLike, eventId: string): Promise<Set<DocumentPart>> {
  const [rentals, drinks] = await Promise.all([hasLinkedInventory(db, eventId), savedValue(db, eventId)]);
  return new Set([...(rentals ? ["rentals" as const] : []), ...(hasDrinks(drinks) ? ["drinks" as const] : [])]);
}

// The Rentals and Drinks a new copy keeps to itself: those the event has its own
// of, and those that don't go to the event because the copy isn't Active.
export async function copyOwnParts(db: DbLike, eventId: string, document: StructuredDocument, active: boolean): Promise<DocumentPart[]> {
  const own = await eventOwnParts(db, eventId);
  const holds = { rentals: document.rentals.length > 0, drinks: document.drinks.length > 0 || hasDrinks(document.eventDrinks) };
  return (["rentals", "drinks"] as const).filter((part) => own.has(part) || (holds[part] && (!active || (part === "drinks" && !document.eventDrinks))));
}

// The parts a saved version still keeps to itself: those nobody changed since the
// version before it. A quantity that follows the menu and the guests isn't a change.
export function unchangedOwnParts(before: StructuredDocument, after: StructuredDocument): DocumentPart[] {
  const rentals = (doc: StructuredDocument, other: StructuredDocument) => doc.rentals
    .filter((line) => !follows(line) || other.rentals.some((one) => one.itemId === line.itemId))
    .map((line) => [line.itemId ?? line.item, line.unitPriceCents, line.details, follows(line) ? null : line.quantity]);
  const same = {
    rentals: () => JSON.stringify(rentals(before, after)) === JSON.stringify(rentals(after, before)),
    drinks: () => sorted(before.eventDrinks) === sorted(after.eventDrinks),
  };
  return before.ownParts.filter((part) => same[part]());
}

// Equal values read the same, whatever order their keys were stored in.
export const sorted = (value: unknown) => JSON.stringify(value, (_key, one: unknown) => (one && typeof one === "object" && !Array.isArray(one)
  ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one));
