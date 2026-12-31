import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { requiredQuantity, type OnOrder } from "../../../shared/allocation";
import {
  drinkPackagePriceCents,
  drinkQuantity,
  eventPackagePricing,
  servingsRule,
  splitAcrossBackups,
  type EventDrinkRow,
  type EventDrinks,
  type EventDrinksValue,
} from "../../../shared/drinks";
import { can } from "../../../shared/policy";
import { utcToBusinessTime } from "../../../shared/time";
import type { Db, DbLike } from "../../db/client";
import { eventDrinks, eventRequirements, events, inventoryStock, recipes } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { onOrderFor, replaceRequirements } from "../inventory/allocations";
import { barItemsById, drinkMenuItems, packageRows } from "../inventory/drink-packages";
import { holdsStock } from "./closeout-state";
import { findVisibleEvent, lockVisibleEvent } from "./events";
import { requireTab, tabKept } from "./event-tabs";
import { groupBy } from "../core/paging";
import type { BeoContent } from "../../../shared/beo";

// An event's Drinks tab. The event picks drink packages;
// each line's quantity comes from its amount rule and the guest count (servings
// when set, else guests), rounded up, unless changed by hand on this event. A
// primary's shortfall against its projected stock is taken from its backups in
// order. The card's items are the event's bar requirements (source "bar"),
// replacing the old Bar plan.

type EventRow = typeof events.$inferSelect;
// What the Drinks calculations read of a record: an event, or a lead that has
// no event yet (its guests, date and times).
export type DrinksRecord = Pick<EventRow, "id" | "guestCount" | "servingsCount" | "startsAt" | "endsAt">;
export const emptyValue: EventDrinksValue = { packages: [], extras: [], custom: [] };
export const hasDrinks = (value: EventDrinksValue | null) =>
  value !== null && value.packages.length + value.extras.length + value.custom.length > 0;
const round = (value: number) => Math.round(value * 10_000) / 10_000;

const guestsOf = (event: { servingsCount: number | null; guestCount: number | null }) =>
  event.servingsCount ?? event.guestCount ?? 0;

// What the event saved, whether or not it still has its Drinks tab.
export async function savedValue(db: DbLike, eventId: string): Promise<EventDrinksValue> {
  return (await savedValues(db, [eventId])).get(eventId) ?? emptyValue;
}
// The drinks that count: none once the event's Drinks tab is removed.
const countedValue = async (db: DbLike, eventId: string) =>
  (await savedValues(db, [eventId], tabKept(eventDrinks.eventId, "drinks"))).get(eventId) ?? emptyValue;

// The saved drinks of each of these events that has some.
async function savedValues(db: DbLike, eventIds: string[], where?: SQL): Promise<Map<string, EventDrinksValue>> {
  if (!eventIds.length) return new Map();
  const rows = await db.select({ eventId: eventDrinks.eventId, value: eventDrinks.value }).from(eventDrinks)
    .where(and(inArray(eventDrinks.eventId, eventIds), where));
  return new Map(rows.map((row) => [row.eventId, { ...row.value, custom: row.value.custom ?? [] }]));
}

// The bar's hours by default: the event's duration, in quarter hours.
export const barHoursOf = (event: DrinksRecord) =>
  event.endsAt ? Math.max(0, Math.round((event.endsAt.getTime() - event.startsAt.getTime()) / 900_000) / 4) : 0;

// Drink menu items (recipes) by id, archived ones included.
async function recipeNames(db: DbLike, ids: string[]): Promise<Map<string, { name: string; archived: boolean; beoNote: string }>> {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return new Map();
  const rows = await db.select({ id: recipes.id, name: recipes.name, beoNote: recipes.beoNote, archivedAt: recipes.archivedAt }).from(recipes).where(inArray(recipes.id, wanted));
  return new Map(rows.map((row) => [row.id, { name: row.name, archived: row.archivedAt !== null, beoNote: row.beoNote }]));
}

// Each item's projected stock for an event: on hand, plus orders due by the
// event date, minus what other allocated events dated on or before it need. The
// stock, orders and needs of the items are read once, whatever the number of events.
async function stockProjector(db: DbLike, itemIds: string[]) {
  const ids = [...new Set(itemIds)];
  const [stock, needs, orders] = ids.length ? await Promise.all([
    db
      .select({ itemId: inventoryStock.itemId, total: sql<string>`coalesce(sum(${inventoryStock.quantity}), 0)` })
      .from(inventoryStock)
      .where(and(inArray(inventoryStock.itemId, ids), isNull(inventoryStock.archivedAt)))
      .groupBy(inventoryStock.itemId),
    db
      .select({ line: eventRequirements, guestCount: events.guestCount, startsAt: events.startsAt })
      .from(eventRequirements)
      .innerJoin(events, eq(events.id, eventRequirements.eventId))
      .where(
        and(
          inArray(eventRequirements.itemId, ids),
          isNull(eventRequirements.archivedAt),
          isNull(events.archivedAt),
          holdsStock,
        ),
      ),
    onOrderFor(db, ids),
  ]) : [[], [], new Map<string, OnOrder[]>()];
  const onHand = new Map(stock.map((row) => [row.itemId, Number(row.total)]));
  const needsByItem = groupBy(
    needs.map(({ line, guestCount, startsAt }) => ({
      itemId: line.itemId, eventId: line.eventId, date: utcToBusinessTime(startsAt).date, quantity: requiredQuantity(line, guestCount),
    })),
    (need) => need.itemId,
  );
  return (event: DrinksRecord, wanted: string[]): Map<string, number> => {
    const eventDate = utcToBusinessTime(event.startsAt).date;
    return new Map([...new Set(wanted)].map((itemId) => {
      const taken = (needsByItem.get(itemId) ?? [])
        .filter((need) => need.eventId !== event.id && need.date <= eventDate)
        .reduce((sum, need) => round(sum + need.quantity), 0);
      const inbound = (orders.get(itemId) ?? [])
        .filter((order) => order.expectedDelivery !== null && order.expectedDelivery <= eventDate)
        .reduce((sum, order) => sum + order.quantity, 0);
      return [itemId, Math.max(0, round((onHand.get(itemId) ?? 0) + inbound - taken))];
    }));
  };
}

// The card as the event saved it, worked out for its guest count and stock.
// Also the proposal editor's Drinks section for drinks not saved yet.
export async function computeDrinks(db: DbLike, event: DrinksRecord, value: EventDrinksValue) {
  return (await computeDrinksOf(db, [{ event, value }]))[0];
}

// computeDrinks for many events, in their order. Each event's card is worked
// out on its own; only the reads are shared.
async function computeDrinksOf(db: DbLike, entries: { event: DrinksRecord; value: EventDrinksValue }[]) {
  const catalog = await packageRows(db, [...new Set(entries.flatMap(({ value }) => value.packages.map((each) => each.packageId)))]);
  const catalogById = new Map(catalog.map((row) => [row.id, row]));
  const cards = entries.map(({ event, value }) => cardPackages(event, value, catalogById));
  const [items, projected, menu, removedMenu] = await Promise.all([
    barItemsById(db, cards.flatMap((card) => card.itemIds)),
    stockProjector(db, cards.flatMap((card) => card.itemIds)),
    recipeNames(db, cards.flatMap((card) => card.packages.flatMap((row) => row.menuItems))),
    recipeNames(db, cards.flatMap((card) => card.packages.flatMap((row) => row.saved.removed))),
  ]);
  return cards.map((card) => workOutCard(card, { items, stock: projected(card.event, card.itemIds), menu, removedMenu }));
}

type PackageRows = Awaited<ReturnType<typeof packageRows>>;
// An event's packages as its card works them out, and every bar item they name.
function cardPackages(event: DrinksRecord, value: EventDrinksValue, catalogById: Map<string, PackageRows[number]>) {
  // The bar's hours default to the event's duration.
  const hours = barHoursOf(event);
  // Each package as the card works it out: catalog packages with this event's
  // changes, then custom packages (their Bar Inventory lines have no backups).
  const packages = [
    ...value.packages.flatMap((saved) => {
      const row = catalogById.get(saved.packageId);
      if (!row) return [];
      const pricing = eventPackagePricing(row.pricing, saved);
      const barHours = saved.barHours ?? hours;
      return [{ id: row.id, custom: false, name: row.name, clientDescription: row.clientDescription, type: row.type, pricing, barHours,
        servingsPerHour: saved.servingsPerGuestPerHour ?? row.servingsPerGuestPerHour,
        // A drink menu item taken off this event, as a bar line is.
        archived: row.archivedAt !== null, lines: row.lines, menuItems: row.menuItems.filter((recipeId) => !saved.removed.includes(recipeId)),
        customDrinks: [] as string[], saved }];
    }),
    ...value.custom.map((pack) => ({
      id: pack.id, custom: true, name: pack.name, clientDescription: "", type: pack.type, pricing: pack.pricing, barHours: hours, archived: false, servingsPerHour: null as number | null,
      lines: pack.lines.flatMap((line) => (line.kind === "bar" ? [{ itemId: line.itemId, backups: [] as string[], amount: line.amount }] : [])),
      menuItems: pack.lines.flatMap((line) => (line.kind === "menu" ? [line.recipeId] : [])),
      customDrinks: pack.lines.flatMap((line) => (line.kind === "custom" ? [line.name] : [])),
      saved: { packageId: pack.id, quantities: {} as Record<string, number>, removed: [] as string[] },
    })),
  ];
  const itemIds = [
    ...packages.flatMap((row) => row.lines.flatMap((line) => [line.itemId, ...line.backups])),
    ...value.extras.map((extra) => extra.itemId),
  ];
  return { event, value, hours, packages, itemIds };
}

type RecipeNames = Awaited<ReturnType<typeof recipeNames>>;
function workOutCard(
  { event, value, hours, packages }: ReturnType<typeof cardPackages>,
  { items, stock, menu, removedMenu }: { items: Awaited<ReturnType<typeof barItemsById>>; stock: Map<string, number>; menu: RecipeNames; removedMenu: RecipeNames },
) {
  const guests = guestsOf(event);
  // Prices use the event's guest count.
  const priceGuests = event.guestCount ?? 0;
  const item = (id: string) => items.get(id) ?? { id, name: "Removed item", unit: "", archived: true };
  // Stock left for the event as each line takes its share, so two lines that
  // draw on one item don't both count its whole stock.
  const left = new Map(stock);
  const available = (id: string) => (left.has(id) ? left.get(id)! : null);
  const take = (id: string, quantity: number) => {
    if (left.has(id)) left.set(id, Math.max(0, round(left.get(id)! - quantity)));
  };
  const shownPackages = packages.map((row) => {
    const saved = row.saved;
    const rows: EventDrinkRow[] = [];
    for (const line of row.lines) {
      if (saved.removed.includes(line.itemId)) continue;
      const hand = saved.quantities[line.itemId];
      const needed = hand ?? drinkQuantity(line.amount, guests);
      const chain = [line.itemId, ...line.backups];
      const split = splitAcrossBackups(needed, chain.map(available));
      chain.forEach((id, index) => take(id, split.parts[index]));
      const primary = item(line.itemId);
      rows.push({
        itemId: line.itemId,
        itemName: primary.name,
        unit: primary.unit,
        quantity: split.parts[0],
        stock: stock.get(line.itemId) ?? null,
        backupNumber: null,
        primaryName: null,
        lineItemId: line.itemId,
        handChanged: hand !== undefined,
        needed,
        shortfall: split.shortfall,
      });
      line.backups.forEach((id, index) => {
        if (split.parts[index + 1] <= 0) return;
        rows.push({
          itemId: id,
          itemName: item(id).name,
          unit: item(id).unit,
          quantity: split.parts[index + 1],
          stock: stock.get(id) ?? null,
          backupNumber: index + 1,
          primaryName: primary.name,
          lineItemId: line.itemId,
          handChanged: false,
          needed: 0,
          shortfall: 0,
        });
      });
    }
    return {
      packageId: row.id,
      custom: row.custom,
      name: row.name,
      clientDescription: row.clientDescription,
      type: row.type,
      pricing: row.pricing,
      barHours: row.barHours,
      // What its servings are worked out from, for the BEO.
      servings: servingsRule(row.pricing, row.servingsPerHour, { guests: event.guestCount, hours: row.barHours ?? 0 }),
      priceCents: drinkPackagePriceCents(row.pricing, { guests: priceGuests, barHours: row.barHours }),
      archived: row.archived,
      rows,
      removed: saved.removed.map((id) => ({ itemId: id, itemName: items.has(id) ? item(id).name : removedMenu.get(id)?.name ?? item(id).name })),
      menuItems: row.menuItems.map((recipeId) => ({ recipeId, name: menu.get(recipeId)?.name ?? "Removed menu item" })),
      customDrinks: row.customDrinks,
    };
  });
  const extras = value.extras.map((extra) => ({
    itemId: extra.itemId,
    itemName: item(extra.itemId).name,
    unit: item(extra.itemId).unit,
    quantity: extra.quantity,
    stock: stock.get(extra.itemId) ?? null,
  }));
  return { guests, eventHours: hours, packages: shownPackages, extras, noteOf: (recipeId: string) => menu.get(recipeId)?.beoNote ?? "" };
}

// The drinks that count, worked out as the event saved them, for the pull list,
// the kitchen and the proposal.
export async function eventDrinksFor(db: DbLike, event: EventRow) {
  return computeDrinks(db, event, await countedValue(db, event.id));
}

// The BEO's Drinks section of each of these events: each package with its items (a
// backup in use names its primary), then event-only items. An event with no drinks,
// or whose Drinks tab is removed, is left out.
export async function beoDrinksOf(db: DbLike, eventIds: string[]): Promise<Map<string, BeoContent["drinks"]>> {
  if (!eventIds.length) return new Map();
  const [rows, values] = await Promise.all([
    db.select().from(events).where(inArray(events.id, eventIds)),
    savedValues(db, eventIds, tabKept(eventDrinks.eventId, "drinks")),
  ]);
  const cards = await computeDrinksOf(db, rows.map((event) => ({ event, value: values.get(event.id) ?? emptyValue })));
  const inUse = rows.flatMap((event, index) => (cards[index].packages.length || cards[index].extras.length ? [{ eventId: event.id, computed: cards[index] }] : []));
  return new Map(inUse.map(({ eventId, computed }) => [eventId, {
    shown: true,
    packages: computed.packages.map((pack) => ({
      id: pack.packageId,
      name: pack.name,
      servings: pack.servings,
      items: [
        ...pack.rows.filter((row) => row.quantity > 0).map((row) => ({
          ref: `bar:${row.itemId}`, note: "", name: row.itemName, quantity: row.quantity, unit: row.unit, backupFor: row.backupNumber === null ? null : row.primaryName,
        })),
        // Drink menu items and custom drinks, by name.
        ...[
          ...pack.menuItems.map((each) => ({ ref: `menu:${each.recipeId}`, name: each.name, note: computed.noteOf(each.recipeId) })),
          ...pack.customDrinks.map((name, index) => ({ ref: `custom:${index}`, name, note: "" })),
        ].map((item) => ({ ...item, quantity: null, unit: "", backupFor: null })),
      ],
    })),
    others: computed.extras.filter((extra) => extra.quantity > 0)
      .map((extra) => ({ id: extra.itemId, name: extra.itemName, quantity: extra.quantity, unit: extra.unit })),
  }]));
}

export async function getEventDrinks(db: DbLike, actor: Actor, eventId: string): Promise<EventDrinks> {
  const event = await findVisibleEvent(db, actor, eventId);
  const value = await savedValue(db, eventId);
  const { guests, eventHours, packages, extras } = await computeDrinks(db, event as unknown as EventRow, value);
  return { eventId, guests, eventHours, packages, extras, value, canEdit: can(actor, "events.write") };
}

// The card's items as the event's bar requirements: every row's quantity, by
// item (primaries, backups and extras).
export async function syncDrinkRequirements(tx: DbLike, actor: Actor | null, event: EventRow) {
  const value = await countedValue(tx, event.id);
  if (!hasDrinks(value)) {
    const [any] = await tx
      .select({ id: eventRequirements.id })
      .from(eventRequirements)
      .where(and(eq(eventRequirements.eventId, event.id), eq(eventRequirements.source, "bar"), isNull(eventRequirements.archivedAt)))
      .limit(1);
    if (!any) return;
  }
  const computed = await computeDrinks(tx, event, value);
  const totals = new Map<string, number>();
  const add = (itemId: string, quantity: number) => {
    if (quantity > 0) totals.set(itemId, round((totals.get(itemId) ?? 0) + quantity));
  };
  for (const each of computed.packages) for (const row of each.rows) add(row.itemId, row.quantity);
  for (const extra of computed.extras) add(extra.itemId, extra.quantity);
  await replaceRequirements(
    tx,
    actor,
    event.id,
    "bar",
    [...totals].map(([itemId, quantity]) => ({ itemId, quantity, basis: "fixed" as const })),
  );
}

// The drinks an event may save: catalog packages that exist (a new one must be
// live) changed only in their own items and menu items, current Bar Inventory
// extras, and custom packages naming live items and drink menu items (lines a
// package already had keep theirs).
export async function checkEventDrinks(tx: DbLike, before: EventDrinksValue, input: EventDrinksValue) {
  const had = new Set(before.packages.map((each) => each.packageId));
  const rows = await packageRows(tx, input.packages.map((each) => each.packageId));
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const saved of input.packages) {
    const row = byId.get(saved.packageId);
    // A package already on the event stays when archived; a new one must be live.
    if (!row || (row.archivedAt && !had.has(saved.packageId)))
      throw new ApiError(400, "INVALID_REQUEST", "Choose a current drink package.");
    // Its drink menu items can be taken off the event too.
    const inPackage = new Set([...row.lines.map((line) => line.itemId), ...row.menuItems]);
    const barLines = new Set(row.lines.map((line) => line.itemId));
    if (Object.keys(saved.quantities).some((id) => !barLines.has(id)) || saved.removed.some((id) => !inPackage.has(id)))
      throw new ApiError(400, "INVALID_REQUEST", "Change only the package's own items.");
  }
  const hadExtras = new Set(before.extras.map((extra) => extra.itemId));
  const items = await barItemsById(tx, input.extras.map((extra) => extra.itemId));
  for (const extra of input.extras) {
    const found = items.get(extra.itemId);
    if (!found || (found.archived && !hadExtras.has(extra.itemId)))
      throw new ApiError(400, "INVALID_REQUEST", "Choose items from the current Bar Inventory.");
  }
  // A custom package's new lines name live Bar Inventory items and
  // drink menu items; lines it already had keep theirs.
  const hadLines = new Set((before.custom ?? []).flatMap((pack) =>
    pack.lines.flatMap((line) => (line.kind === "bar" ? [line.itemId] : line.kind === "menu" ? [line.recipeId] : []))));
  const customLines = input.custom.flatMap((pack) => pack.lines);
  const customItems = await barItemsById(tx, customLines.flatMap((line) => (line.kind === "bar" ? [line.itemId] : [])));
  const drinkMenu = await drinkMenuItems(tx, customLines.flatMap((line) => (line.kind === "menu" ? [line.recipeId] : [])));
  for (const line of customLines) {
    if (line.kind === "bar") {
      const found = customItems.get(line.itemId);
      if (!found || (found.archived && !hadLines.has(line.itemId)))
        throw new ApiError(400, "INVALID_REQUEST", "Choose items from the current Bar Inventory.");
    }
    if (line.kind === "menu" && !drinkMenu.has(line.recipeId) && !hadLines.has(line.recipeId))
      throw new ApiError(400, "INVALID_REQUEST", "Choose a menu item labeled as a drink.");
  }
}

// Saves the event's drinks and its bar requirements, inside the caller's
// transaction, the event locked. Also a structured proposal
// version's Drinks when the version is saved.
export async function writeEventDrinks(tx: DbLike, actor: Actor, event: EventRow, input: EventDrinksValue) {
  await checkEventDrinks(tx, await savedValue(tx, event.id), input);
  await tx
    .insert(eventDrinks)
    .values({ eventId: event.id, value: input, updatedBy: actor.userId })
    .onConflictDoUpdate({ target: eventDrinks.eventId, set: { value: input, updatedBy: actor.userId } });
  await syncDrinkRequirements(tx, actor, event);
}

export async function setEventDrinks(db: Db, actor: Actor, eventId: string, input: EventDrinksValue): Promise<EventDrinks> {
  if (!can(actor, "events.write")) throw forbidden();
  await db.transaction(async (tx) => {
    const event = await lockVisibleEvent(tx, actor, eventId);
    await requireTab(tx, eventId, "drinks");
    await writeEventDrinks(tx, actor, event as unknown as EventRow, input);
  });
  return getEventDrinks(db, actor, eventId);
}
