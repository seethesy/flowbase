import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  associatedBufferPercent,
  associatedRawQuantity,
  combineAssociatedNeeds,
  type AssociatedNeed,
} from "../../../shared/associated-items";
import type { PullLineValue } from "../../../shared/pull-list";
import { businessDefaultsSchema } from "../../../shared/settings";
import type { DbLike } from "../../db/client";
import {
  associatedItems,
  events,
  kitchenMenuLines,
  kitchenMenus,
  masterInventoryItems,
  pullLists,
  recipes,
  settings,
} from "../../db/schema";
import { eventDrinksFor } from "./drinks";
import { tabKept } from "./event-tabs";

// What the menu and drinks bring to the pull lists when the Admin
// generates or regenerates them, beside the proposal's lines (pull-list.ts):
// - every item on the event's Drinks tab, backups in use and
//   event-only items included, on the Bar Pull List at the card's quantity;
// - every associated item of each kitchen menu line's recipe and each
//   of those drinks, worked out from its formula, added up across sources (Count
//   once rows take the largest), buffered and rounded up, on the Rental Pull List.
// These are generated lines with source keys, so the Regenerate rules apply.

export type GeneratedPullLine = { sourceKey: string; value: PullLineValue; kitPart?: boolean };

const base = { sectionId: null, setupDay: false };
const lower = (value: string) => value.toLocaleLowerCase();
// The source key of an associated line: its Item and Subitem, `*` for "Each event picks".
export const associatedSourceKey = (item: string, subitem: string | null) =>
  `assoc:${lower(item)}:${subitem === null ? "*" : lower(subitem)}`;
// The Item of an "Each event picks" line, from its source key.
export const eachEventPicksItem = (sourceKey: string | null) => {
  const match = sourceKey?.match(/^assoc:(.+):\*$/);
  return match ? match[1] : null;
};

// Live Master Inventory rows for these Items (lower-case names), by Item.
export async function masterRowsByItem(db: DbLike, items: string[]) {
  const keys = [...new Set(items.map(lower))];
  const byItem = new Map<string, { id: string; name: string; subitem: string }[]>();
  if (!keys.length) return byItem;
  const rows = await db
    .select({ id: masterInventoryItems.id, name: masterInventoryItems.name, item: masterInventoryItems.item, subitem: masterInventoryItems.subitem })
    .from(masterInventoryItems)
    .where(and(
      inArray(sql`lower(${masterInventoryItems.item})`, keys),
      isNull(masterInventoryItems.archivedAt),
      sql`${masterInventoryItems.kind} <> 'service'`,
    ))
    .orderBy(masterInventoryItems.subitem, masterInventoryItems.name);
  for (const row of rows) byItem.set(lower(row.item), [...(byItem.get(lower(row.item)) ?? []), row]);
  return byItem;
}

export async function drinkAndAssociatedPullLines(
  db: DbLike,
  eventId: string,
  guests: number,
): Promise<{ lines: GeneratedPullLine[]; skipped: string[] }> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) return { lines: [], skipped: [] };
  const lines: GeneratedPullLine[] = [];

  // The Drinks tab's items, one line per Bar Inventory item.
  const drinks = await eventDrinksFor(db, event);
  const drinkTotals = new Map<string, { name: string; quantity: number; notes: string[] }>();
  const addDrink = (itemId: string, name: string, quantity: number, note: string) => {
    if (quantity <= 0) return;
    const entry = drinkTotals.get(itemId) ?? { name, quantity: 0, notes: [] };
    entry.quantity = Math.round((entry.quantity + quantity) * 10_000) / 10_000;
    if (note && !entry.notes.includes(note)) entry.notes.push(note);
    drinkTotals.set(itemId, entry);
  };
  for (const pack of drinks.packages)
    for (const row of pack.rows)
      addDrink(row.itemId, row.itemName, row.quantity,
        row.backupNumber === null ? pack.name : `Backup ${row.backupNumber} for ${row.primaryName}`);
  for (const extra of drinks.extras) addDrink(extra.itemId, extra.itemName, extra.quantity, "Other drinks");
  for (const [itemId, drink] of drinkTotals)
    lines.push({
      sourceKey: `drink:${itemId}`,
      value: { ...base, list: "bar", itemId: null, barItemId: itemId, name: drink.name, quantity: drink.quantity, notes: drink.notes.join("; ") },
    });

  // Associated items of the kitchen menu's recipes and of the drinks.
  const menu = await db
    .select({ recipeId: kitchenMenuLines.recipeId, name: recipes.name, planned: kitchenMenuLines.plannedQuantity })
    .from(kitchenMenuLines)
    .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
    .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
    .where(and(eq(kitchenMenus.eventId, eventId), isNull(kitchenMenuLines.archivedAt), tabKept(kitchenMenus.eventId, "food")));
  const recipeIds = [...new Set(menu.map((row) => row.recipeId))];
  const barIds = [...drinkTotals.keys()];
  const sourceFilters = [
    ...(recipeIds.length ? [and(eq(associatedItems.sourceType, "recipe"), inArray(associatedItems.sourceId, recipeIds))] : []),
    ...(barIds.length ? [and(eq(associatedItems.sourceType, "bar"), inArray(associatedItems.sourceId, barIds))] : []),
  ];
  if (!sourceFilters.length) return { lines, skipped: [] };
  const [rows, [settingRow], [pullList]] = await Promise.all([
    db.select({ sourceType: associatedItems.sourceType, sourceId: associatedItems.sourceId, items: associatedItems.items })
      .from(associatedItems)
      .where(and(isNull(associatedItems.archivedAt), or(...sourceFilters))),
    db.select({ value: settings.value }).from(settings).where(eq(settings.key, "defaults")),
    db.select({ picks: pullLists.subitemPicks }).from(pullLists).where(eq(pullLists.eventId, eventId)),
  ]);
  const parsed = businessDefaultsSchema.safeParse(settingRow?.value ?? {});
  const defaultBuffer = parsed.success ? parsed.data.pullListBufferPercent : 0;
  const itemsOf = (type: "recipe" | "bar", id: string) =>
    rows.find((row) => row.sourceType === type && row.sourceId === id)?.items ?? [];
  const needs: AssociatedNeed[] = [];
  const addNeeds = (type: "recipe" | "bar", id: string, source: string, units: number) => {
    for (const row of itemsOf(type, id))
      needs.push({
        item: row.item,
        subitem: row.subitem,
        raw: associatedRawQuantity(row, { guests, sourceUnits: units }),
        countOnce: row.countOnce,
        bufferPercent: associatedBufferPercent(row, defaultBuffer),
        source,
      });
  };
  for (const line of menu) addNeeds("recipe", line.recipeId, line.name, line.planned ?? 0);
  for (const [itemId, drink] of drinkTotals) addNeeds("bar", itemId, drink.name, drink.quantity);

  const combined = combineAssociatedNeeds(needs);
  const master = await masterRowsByItem(db, combined.map((need) => need.item));
  const picks = pullList?.picks ?? {};
  const skipped: string[] = [];
  for (const need of combined) {
    const live = master.get(lower(need.item)) ?? [];
    const notes = `From: ${need.sources.join(", ")}`;
    const line = (itemId: string | null, name: string) =>
      lines.push({
        sourceKey: associatedSourceKey(need.item, need.subitem),
        value: { ...base, list: "rental", itemId, barItemId: null, name, quantity: need.quantity, notes },
      });
    if (need.subitem !== null) {
      const row = live.find((each) => lower(each.subitem) === lower(need.subitem!));
      if (row) line(row.id, row.name);
      else skipped.push(`${need.item} – ${need.subitem}`);
      continue;
    }
    if (!live.length) {
      skipped.push(need.item);
      continue;
    }
    if (live.length === 1) {
      line(live[0].id, live[0].name);
      continue;
    }
    // Each event picks: the Admin's pick, kept through regenerations; until
    // then a line for the Item that asks for one.
    const picked = live.find((each) => each.id === picks[lower(need.item)]);
    if (picked) line(picked.id, picked.name);
    else line(null, need.item);
  }
  return { lines, skipped };
}
