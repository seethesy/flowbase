import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  countReason,
  type InventoryItem,
  type StockCount,
  type StockCountSummary,
} from "../../../shared/inventory";
import type { Db, DbLike } from "../../db/client";
import {
  inventoryConsumableDetails,
  allInventoryItems,
  inventoryCategories,
  inventoryLocations,
  inventoryStock,
  inventoryTypes,
  stockCountLines,
  stockCounts,
  stockMovements,
} from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { can, canCountItem } from "../../policy";
import { conflict, type CountLineInput, round } from "./inventory-common";
import { findItem, toItems } from "./inventory-items";
import { recordCount } from "./inventory-ledger";
import { requireLiveSection } from "./inventory-sections";
import { keyset, type Page, type PageRequest } from "../core/paging";

// ---- Count mode ----

type CountRow = typeof stockCounts.$inferSelect;

async function countedItems(db: DbLike, countIds: string[]) {
  if (!countIds.length) return new Map<string, number>();
  const rows = await db
    .select({
      countId: stockCountLines.countId,
      total: sql<number>`count(*)::int`,
    })
    .from(stockCountLines)
    .where(inArray(stockCountLines.countId, countIds))
    .groupBy(stockCountLines.countId);
  return new Map(rows.map((row) => [row.countId, row.total]));
}

async function toCountSummaries(
  db: DbLike,
  rows: { count: CountRow; sectionName: string }[],
): Promise<StockCountSummary[]> {
  const counted = await countedItems(
    db,
    rows.map(({ count }) => count.id),
  );
  return rows.map(({ count, sectionName }) => ({
    id: count.id,
    sectionId: count.sectionId,
    sectionName,
    status: count.status,
    countedItems: counted.get(count.id) ?? 0,
    startedBy: count.createdBy,
    startedAt: count.createdAt.toISOString(),
    completedAt: count.completedAt?.toISOString() ?? null,
  }));
}

const countQuery = (db: DbLike) =>
  db
    .select({ count: stockCounts, sectionName: inventoryLocations.name })
    .from(stockCounts)
    .innerJoin(
      inventoryLocations,
      eq(stockCounts.sectionId, inventoryLocations.id),
    );

export async function listCounts(
  db: Db,
  filter: { status?: CountRow["status"] },
  page: PageRequest = {},
): Promise<Page<StockCountSummary>> {
  type Row = { count: CountRow; sectionName: string };
  const paging = keyset<Row>(
    [
      { column: stockCounts.createdAt, type: "timestamp", desc: true, of: (row) => row.count.createdAt },
      { column: stockCounts.id, type: "uuid", desc: true, of: (row) => row.count.id },
    ],
    page,
  );
  const rows = await countQuery(db)
    .where(
      and(
        filter.status ? eq(stockCounts.status, filter.status) : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) => toCountSummaries(db, kept));
}

// Everything count mode shows: the location's stocked items (kept there, holding
// stock there, or already counted) in storage order, with what the section holds
// and any count already saved, so a partial count resumes where it left off.
export async function getCount(
  db: DbLike,
  actor: Actor,
  id: string,
): Promise<StockCount> {
  const [row] = await countQuery(db).where(eq(stockCounts.id, id));
  if (!row) throw notFound("Count");
  const { count } = row;
  const [[summary], held, kept, lines] = await Promise.all([
    toCountSummaries(db, [row]),
    db
      .select({ itemId: inventoryStock.itemId })
      .from(inventoryStock)
      .where(
        and(
          eq(inventoryStock.sectionId, count.sectionId),
          ne(inventoryStock.quantity, 0),
        ),
      ),
    db
      .select({ itemId: inventoryConsumableDetails.itemId })
      .from(inventoryConsumableDetails)
      .where(eq(inventoryConsumableDetails.storageSectionId, count.sectionId)),
    db
      .select()
      .from(stockCountLines)
      .where(eq(stockCountLines.countId, count.id)),
  ]);
  const ids = [
    ...new Set([...held, ...kept, ...lines].map((line) => line.itemId)),
  ];
  const items = ids.length
    ? await toItems(
        db,
        actor,
        await db
          .select()
          .from(allInventoryItems)
          .where(
            and(
              inArray(allInventoryItems.id, ids),
              // Master and Bar items are counted at their location,
              // ingredients in kitchen storage. Services have no stock.
              ne(allInventoryItems.kind, "service"),
              isNull(allInventoryItems.archivedAt),
            ),
          ),
      )
    : [];
  const movementIds = lines.map((line) => line.movementId);
  const [differences, filed] = await Promise.all([
    movementIds.length
      ? db
          .select({ id: stockMovements.id, quantity: stockMovements.quantity })
          .from(stockMovements)
          .where(inArray(stockMovements.id, movementIds))
      : [],
    // What the count is filtered by.
    ids.length
      ? db
          .select({ itemId: allInventoryItems.id, category: inventoryCategories.name, type: inventoryTypes.name })
          .from(allInventoryItems)
          .leftJoin(inventoryCategories, eq(inventoryCategories.id, allInventoryItems.categoryId))
          .leftJoin(inventoryTypes, eq(inventoryTypes.id, allInventoryItems.typeId))
          .where(inArray(allInventoryItems.id, ids))
      : [],
  ]);
  const filedById = new Map(filed.map((row) => [row.itemId, row]));
  const order = (item: InventoryItem) =>
    item.consumable?.storageOrder ?? Number.MAX_SAFE_INTEGER;
  return {
    ...summary,
    lines: items
      .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))
      .map((item) => {
        const line = lines.find((other) => other.itemId === item.id);
        return {
          itemId: item.id,
          name: item.name,
          code: item.code,
          subtype: item.subtype,
          category: item.category,
          categoryName: filedById.get(item.id)?.category ?? item.category.trim(),
          typeId: item.typeId,
          typeName: filedById.get(item.id)?.type ?? "",
          unit: item.unit,
          storageOrder: item.consumable?.storageOrder ?? null,
          parLevel: item.consumable?.parLevel ?? null,
          belowPar: item.belowPar,
          systemQuantity:
            item.stock.find(
              (level) => level.sectionId === count.sectionId && !level.color,
            )?.quantity ?? 0,
          canCount: canCountInCountMode(actor, item),
          counted: line
            ? {
                quantity: line.quantity,
                difference:
                  differences.find((other) => other.id === line.movementId)
                    ?.quantity ?? 0,
                reason: line.reason,
                countedBy: line.updatedBy,
                countedAt: line.updatedAt.toISOString(),
              }
            : null,
        };
      }),
  };
}

// A rental's count is a Master inventory change: without rentals.apply_directly it
// goes through approval from the item page instead.
const canCountInCountMode = (
  actor: Actor,
  item: { kind: InventoryItem["kind"]; subtype: string | null },
) =>
  canCountItem(actor, item) &&
  (item.kind !== "rental" || can(actor, "rentals.apply_directly"));

// Starts a count of a location (or kitchen storage), or returns the one already
// open there so it can be resumed.
export async function startCount(
  db: Db,
  actor: Actor,
  sectionId: string,
): Promise<{ count: StockCount; created: boolean }> {
  await requireLiveSection(db, sectionId);
  const [open] = await db
    .select({ id: stockCounts.id })
    .from(stockCounts)
    .where(
      and(eq(stockCounts.sectionId, sectionId), eq(stockCounts.status, "open")),
    );
  if (open)
    return { count: await getCount(db, actor, open.id), created: false };
  const [row] = await db
    .insert(stockCounts)
    .values({ sectionId, createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoNothing()
    .returning({ id: stockCounts.id });
  // Someone else started one at the same moment: resume theirs.
  if (!row) return startCount(db, actor, sectionId);
  return { count: await getCount(db, actor, row.id), created: true };
}

async function findOpenCount(db: DbLike, id: string) {
  const [count] = await db
    .select()
    .from(stockCounts)
    .where(eq(stockCounts.id, id));
  if (!count) throw notFound("Count");
  if (count.status !== "open")
    throw conflict("COUNT_COMPLETED", "This count is already complete.");
  return count;
}

// Saves one item's counted quantity: a count movement for the difference, and the
// count's line for the item (a recount replaces the line and writes another
// movement).
export async function recordCountLine(
  db: Db,
  actor: Actor,
  countId: string,
  input: CountLineInput,
): Promise<StockCount> {
  await findOpenCount(db, countId);
  const item = await findItem(db, input.itemId);
  if (item.kind === "service")
    throw conflict(
      "SERVICE_HAS_NO_STOCK",
      "Service items don't have stock, so they can't be counted.",
    );
  // Who can't count the item at all is refused below (403); a Master rental
  // count needs approval from those who can't apply it directly.
  if (canCountItem(actor, item) && !canCountInCountMode(actor, item))
    throw new ApiError(
      409,
      "APPROVAL_REQUIRED",
      "Submit this Master inventory quantity for approval.",
    );
  await db.transaction(async (tx) => {
    const [lockedCount] = await tx.select().from(stockCounts)
      .where(eq(stockCounts.id, countId)).for("update");
    if (!lockedCount || lockedCount.status !== "open")
      throw conflict("COUNT_COMPLETED", "This count is already complete.");
    const { movementId } = await recordCount(
      tx,
      actor,
      item,
      lockedCount.sectionId,
      input.quantity,
      countReason(input.reason),
    );
    const values = {
      quantity: round(input.quantity),
      reason: countReason(input.reason),
      movementId,
      updatedBy: actor.userId,
    };
    await tx
      .insert(stockCountLines)
      .values({ countId, itemId: item.id, createdBy: actor.userId, ...values })
      .onConflictDoUpdate({
        target: [stockCountLines.countId, stockCountLines.itemId],
        set: { ...values, updatedAt: new Date() },
      });
  });
  return getCount(db, actor, countId);
}

export async function completeCount(
  db: Db,
  actor: Actor,
  countId: string,
): Promise<StockCount> {
  await findOpenCount(db, countId);
  await db
    .update(stockCounts)
    .set({
      status: "completed",
      completedAt: new Date(),
      updatedBy: actor.userId,
    })
    .where(and(eq(stockCounts.id, countId), eq(stockCounts.status, "open")));
  return getCount(db, actor, countId);
}
