import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import type { AssociatedItem } from "../../../shared/associated-items";
import {
  effectiveUnitPrice,
  syncAssociatedLines,
  type AssociatedSource,
  type LinkedInventory,
  type LinkedInventoryLine,
  type StoredLinkedLine,
  linkedInventoryInputSchema,
} from "../../../shared/linked-inventory";
import { can } from "../../../shared/policy";
import { canSeeRentalCosts } from "../../../shared/visibility";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { associatedItems, eventInventoryLinks, events, inventoryRentalDetails, masterInventoryItems } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { findVisibleEvent, lockVisibleEvent } from "./events";

// An event's linked inventory items. Read with the event; replaced as
// a whole by anyone who edits proposals or events (and may see the event).
// Prices: the line's own, else the item's rental price. Internal costs only for
// roles that see rental costs. Every change is on the event's History.
type Input = z.output<typeof linkedInventoryInputSchema>;
type Row = typeof eventInventoryLinks.$inferSelect;

export const mayEditLinkedInventory = (actor: Actor) => can(actor, "proposals.write") || can(actor, "events.write");

async function storedLines(db: DbLike, eventId: string): Promise<Row[]> {
  return db
    .select()
    .from(eventInventoryLinks)
    .where(and(eq(eventInventoryLinks.eventId, eventId), isNull(eventInventoryLinks.archivedAt)))
    .orderBy(asc(eventInventoryLinks.sortOrder), asc(eventInventoryLinks.createdAt));
}

// Whether the event has linked inventory items of its own.
export async function hasLinkedInventory(db: DbLike, eventId: string): Promise<boolean> {
  return (await storedLines(db, eventId)).length > 0;
}

async function itemDetails(db: DbLike, ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; kind: string; archived: boolean; priceCents: number | null; internalCostCents: number | null }>();
  const rows = await db
    .select({
      id: masterInventoryItems.id,
      name: masterInventoryItems.name,
      kind: masterInventoryItems.kind,
      archivedAt: masterInventoryItems.archivedAt,
      priceCents: inventoryRentalDetails.priceCents,
      internalCostCents: inventoryRentalDetails.internalCostCents,
    })
    .from(masterInventoryItems)
    .leftJoin(inventoryRentalDetails, eq(inventoryRentalDetails.itemId, masterInventoryItems.id))
    .where(inArray(masterInventoryItems.id, [...new Set(ids)]));
  return new Map(rows.map((row) => [row.id, {
    name: row.name, kind: row.kind, archived: row.archivedAt !== null,
    priceCents: row.priceCents ?? null, internalCostCents: row.internalCostCents ?? null,
  }]));
}

const stored = (row: Row): StoredLinkedLine => ({
  itemId: row.itemId,
  quantity: row.quantity,
  unitPriceCents: row.unitPriceCents,
  note: row.note,
  source: row.source,
  generatedQuantity: row.generatedQuantity,
  associatedFrom: row.associatedFrom,
});

export async function linkedInventoryLines(db: DbLike, actor: Actor, eventId: string): Promise<LinkedInventoryLine[]> {
  const rows = await storedLines(db, eventId);
  const items = await itemDetails(db, rows.map((row) => row.itemId));
  const costs = canSeeRentalCosts(actor);
  return rows.map((row, index) => {
    const item = items.get(row.itemId);
    const rentalPriceCents = item?.priceCents ?? null;
    return {
      itemId: row.itemId,
      name: item?.name ?? "Removed item",
      quantity: row.quantity,
      unitPriceCents: row.unitPriceCents,
      rentalPriceCents,
      effectivePriceCents: effectiveUnitPrice(row, rentalPriceCents),
      internalCostCents: costs ? (item?.internalCostCents ?? null) : null,
      costHidden: !costs,
      note: row.note,
      sortOrder: index,
      source: row.source,
      handChanged: row.source === "associated" && row.generatedQuantity !== null && row.quantity !== row.generatedQuantity,
      archived: item?.archived ?? true,
    };
  });
}

export async function getLinkedInventory(db: DbLike, actor: Actor, eventId: string): Promise<LinkedInventory> {
  await findVisibleEvent(db, actor, eventId);
  return { eventId, lines: await linkedInventoryLines(db, actor, eventId), canEdit: mayEditLinkedInventory(actor) };
}

const snapshotOf = async (db: DbLike, eventId: string) => {
  const rows = await storedLines(db, eventId);
  const items = await itemDetails(db, rows.map((row) => row.itemId));
  return rows.map((row) => `${items.get(row.itemId)?.name ?? row.itemId} × ${row.quantity}${row.unitPriceCents === null ? "" : ` @ ${row.unitPriceCents}`}`);
};

// The list replaced by these lines, in order: archive what went, write the rest.
async function writeLines(tx: DbLike, actor: Actor | null, eventId: string, lines: readonly StoredLinkedLine[]) {
  const before = await storedLines(tx, eventId);
  const keep = new Set(lines.map((line) => line.itemId));
  const gone = before.filter((row) => !keep.has(row.itemId)).map((row) => row.id);
  if (gone.length)
    await tx.update(eventInventoryLinks).set({ archivedAt: new Date(), updatedBy: actor?.userId ?? null }).where(inArray(eventInventoryLinks.id, gone));
  const byItem = new Map(before.map((row) => [row.itemId, row]));
  for (const [index, line] of lines.entries()) {
    const values = {
      quantity: line.quantity, unitPriceCents: line.unitPriceCents, note: line.note, sortOrder: index, source: line.source,
      generatedQuantity: line.generatedQuantity, associatedFrom: line.associatedFrom, updatedBy: actor?.userId ?? null,
    };
    const row = byItem.get(line.itemId);
    if (row) await tx.update(eventInventoryLinks).set(values).where(eq(eventInventoryLinks.id, row.id));
    else await tx.insert(eventInventoryLinks).values({ ...values, eventId, itemId: line.itemId, createdBy: actor?.userId ?? null });
  }
}

async function audit(tx: DbLike, actor: Actor | null, eventId: string, before: string[]) {
  const after = await snapshotOf(tx, eventId);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  await writeAudit(tx, actor, {
    entityType: "event", entityId: eventId, action: "update",
    before: { linkedInventory: before }, after: { linkedInventory: after },
  });
}

export async function setLinkedInventory(db: Db, actor: Actor, eventId: string, input: Input): Promise<LinkedInventory> {
  if (!mayEditLinkedInventory(actor)) throw forbidden();
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    const items = await itemDetails(tx, input.lines.map((line) => line.itemId));
    input.lines.forEach((line, index) => {
      const item = items.get(line.itemId);
      if (!item || item.archived || item.kind !== "rental")
        throw new ApiError(400, "INVALID_REQUEST", "Choose current rental items from the Master Inventory.", {
          fields: { [`lines.${index}.itemId`]: "Choose a current rental item." },
        });
    });
    const current = new Map((await storedLines(tx, eventId)).map((row) => [row.itemId, stored(row)]));
    const before = await snapshotOf(tx, eventId);
    // A line the list already had keeps where it came from (and, for an
    // associated line, what the sync set, so a changed quantity counts as a
    // hand change); a new one is manual unless it says it was imported.
    await writeLines(tx, actor, eventId, input.lines.map((line) => {
      const had = current.get(line.itemId);
      return {
        itemId: line.itemId,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
        note: line.note,
        source: had?.source ?? (line.source === "import" ? "import" : "manual"),
        generatedQuantity: had?.generatedQuantity ?? null,
        associatedFrom: had?.associatedFrom ?? [],
      };
    }));
    await audit(tx, actor, eventId, before);
  });
  return getLinkedInventory(db, actor, eventId);
}

// The associated rows of these sources and the live rental Master Inventory row
// each Item (and Subitem) names; an Item with several Subitems and none named
// is each event's pick, so it isn't linked.
async function associatedFor(tx: DbLike, sources: { type: "recipe" | "bar"; id: string; name: string; units: number }[]) {
  const ids = (type: "recipe" | "bar") => [...new Set(sources.filter((s) => s.type === type).map((s) => s.id))];
  const filters = (["recipe", "bar"] as const).flatMap((type) =>
    ids(type).length ? [and(eq(associatedItems.sourceType, type), inArray(associatedItems.sourceId, ids(type)))] : []);
  const rows = filters.length
    ? await tx.select({ sourceType: associatedItems.sourceType, sourceId: associatedItems.sourceId, items: associatedItems.items })
      .from(associatedItems).where(and(isNull(associatedItems.archivedAt), sql`(${sql.join(filters, sql` or `)})`))
    : [];
  const itemsOf = (type: string, id: string): AssociatedItem[] =>
    rows.find((row) => row.sourceType === type && row.sourceId === id)?.items ?? [];
  const associated: AssociatedSource[] = sources.map((source) => ({
    key: `${source.type}:${source.id}`, name: source.name, units: source.units, items: itemsOf(source.type, source.id),
  }));
  const names = [...new Set(associated.flatMap((source) => source.items.map((row) => row.item.toLocaleLowerCase())))];
  const master = names.length
    ? await tx.select({ id: masterInventoryItems.id, item: masterInventoryItems.item, subitem: masterInventoryItems.subitem })
      .from(masterInventoryItems)
      .where(and(inArray(sql`lower(${masterInventoryItems.item})`, names), isNull(masterInventoryItems.archivedAt), eq(masterInventoryItems.kind, "rental")))
    : [];
  const resolve = (item: string, subitem: string | null) => {
    const live = master.filter((row) => row.item.toLocaleLowerCase() === item.toLocaleLowerCase());
    if (subitem !== null) return live.find((row) => row.subitem.toLocaleLowerCase() === subitem.toLocaleLowerCase())?.id ?? null;
    return live.length === 1 ? live[0].id : null;
  };
  return { associated, resolve };
}

// The associated rentals of the menu items and drinks on the event's
// proposal. Each source is a recipe or a Bar Inventory item with the units it
// brings its items for (a menu line's quantity, a drink's).
export async function syncLinkedAssociatedItems(
  tx: DbLike,
  actor: Actor | null,
  eventId: string,
  sources: { type: "recipe" | "bar"; id: string; name: string; units: number }[],
) {
  const [event] = await tx.select({ guestCount: events.guestCount }).from(events).where(eq(events.id, eventId));
  if (!event) return;
  const { associated, resolve } = await associatedFor(tx, sources);
  const before = await storedLines(tx, eventId);
  const next = syncAssociatedLines(before.map(stored), associated, event.guestCount ?? 0, resolve);
  const snapshot = await snapshotOf(tx, eventId);
  await writeLines(tx, actor, eventId, next);
  await audit(tx, actor, eventId, snapshot);
}

// The structured editor's Rentals lines brought in line with its
// menu items' associated rentals, without writing anything: the same sync as
// above on the editor's own lines. A menu item is one serving per guest.
export async function previewAssociatedRentals(
  tx: DbLike,
  guests: number,
  lines: readonly StoredLinkedLine[],
  recipes: { id: string; name: string }[],
) {
  const { associated, resolve } = await associatedFor(tx, recipes.map((recipe) => ({ type: "recipe" as const, id: recipe.id, name: recipe.name, units: guests })));
  return syncAssociatedLines(lines, associated, guests, resolve);
}

// Live rental Master Inventory items by id, with their rental price and
// category (for the editor's Rentals lines).
export async function rentalItems(db: DbLike, ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; category: string; rentalPriceCents: number | null; live: boolean }>();
  const rows = await db
    .select({ id: masterInventoryItems.id, name: masterInventoryItems.name, category: masterInventoryItems.category, kind: masterInventoryItems.kind,
      archivedAt: masterInventoryItems.archivedAt, priceCents: inventoryRentalDetails.priceCents })
    .from(masterInventoryItems)
    .leftJoin(inventoryRentalDetails, eq(inventoryRentalDetails.itemId, masterInventoryItems.id))
    .where(inArray(masterInventoryItems.id, [...new Set(ids)]));
  return new Map(rows.map((row) => [row.id, {
    name: row.name, category: row.category, rentalPriceCents: row.priceCents ?? null, live: row.archivedAt === null && row.kind === "rental",
  }]));
}

// Saving a structured version writes the event's linked inventory
// list from its Rentals lines (one source): every line with an item and a
// quantity, in order. A price equal to the item's rental price is stored as
// "use the rental price". Audited on the event's History.
export async function writeLinkedFromProposal(
  tx: DbLike,
  actor: Actor,
  eventId: string,
  lines: readonly { itemId: string; quantity: number; unitPriceCents: number; note: string; source: StoredLinkedLine["source"]; generatedQuantity: number | null; associatedFrom: string[] }[],
) {
  const items = await rentalItems(tx, lines.map((line) => line.itemId));
  const snapshot = await snapshotOf(tx, eventId);
  await writeLines(tx, actor, eventId, lines.map((line) => ({
    itemId: line.itemId,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents === items.get(line.itemId)?.rentalPriceCents ? null : line.unitPriceCents,
    note: line.note,
    source: line.source,
    generatedQuantity: line.generatedQuantity,
    associatedFrom: line.associatedFrom,
  })));
  await audit(tx, actor, eventId, snapshot);
}
