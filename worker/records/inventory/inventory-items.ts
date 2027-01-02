/* eslint complexity: ["error", 100] -- flat lists of an item's fields, each with its empty value, for every kind of item. */
import {
  canSeeField,
  canSeeRentalCosts,
  redactFieldHistory,
  serializeFields,
} from "../../../shared/visibility";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Actor } from "../../../shared/access";
import type {
  Allergen,
  BarContainer,
  InventoryItem,
  ItemFlag,
  ItemInputParsed,
} from "../../../shared/inventory";
import {
  classificationKind,
  inventoryListOf,
  samePack,
  sectionKindFor,
  type InventoryList,
} from "../../../shared/inventory";
import { units, type Unit } from "../../../shared/units";
import type { Version } from "../../../shared/schema-primitives";
import { fullView, listHistoryPage, writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import {
  inventoryBarDetails,
  inventoryConsumableDetails,
  allInventoryItems,
  inventoryCategories,
  inventoryTypes,
  inventoryRentalDetails,
  inventoryLocations,
  inventoryServiceDetails,
  inventoryStock,
  stockMovements,
  users,
  vendors,
} from "../../db/schema";
import { ApiError, forbidden, notFound, requireVersion } from "../../hono";
import { recordNotesText, writeFirstNoteText } from "../notes/record-notes";
import { can } from "../../policy";
import { emitDomainEvent } from "../../jobs/queue";
import { setArchived } from "../settings/archive";
import { unlinkStockItem } from "../kitchen/menu-item-stock";
import {
  conflict,
  itemTableOf,
  type ItemRow,
  requireLockedItem,
  round,
} from "./inventory-common";
import { keepPackOfLatestPrice, recordCostChange } from "./inventory-costs";
import { requireStockSection } from "./inventory-sections";
import { findVendor, requireLiveVendor } from "./vendors";
import {
  groupBy,
  indexBy,
  keyset,
  type Page,
  type PageRequest,
} from "../core/paging";
import { notDeleted } from "../settings/deleted";

// ---- Items ----

const suppliers = alias(vendors, "suppliers");

export async function toItems(
  db: DbLike,
  actor: Actor,
  rows: ItemRow[],
): Promise<InventoryItem[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  // Two queries per page whatever its size: the kind-specific details
  // in one left-joined row per item, and the stock it holds.
  const [notes, details, stock, counted] = await Promise.all([
    // A rental's Notes are the Company notes of the item's Notes card, as one text.
    recordNotesText(db, "item", rows.filter((row) => row.kind === "rental").map((row) => row.id)),
    db
      .select({
        // Only the columns the item shows; each detail's item id keeps it
        // present (not null) whenever its row exists.
        itemId: allInventoryItems.id,
        rental: {
          itemId: inventoryRentalDetails.itemId,
          priceCents: inventoryRentalDetails.priceCents,
          internalCostCents: inventoryRentalDetails.internalCostCents,
          replacementCostCents: inventoryRentalDetails.replacementCostCents,
          dimensions: inventoryRentalDetails.dimensions,
          colors: inventoryRentalDetails.colors,
          assemblyNotes: inventoryRentalDetails.assemblyNotes,
          bufferDaysBefore: inventoryRentalDetails.bufferDaysBefore,
          bufferDaysAfter: inventoryRentalDetails.bufferDaysAfter,
          vendorId: inventoryRentalDetails.vendorId,
          supplierId: inventoryRentalDetails.supplierId,
          vendorCostCents: inventoryRentalDetails.vendorCostCents,
          leadTimeDays: inventoryRentalDetails.leadTimeDays,
          components: inventoryRentalDetails.components,
        },
        rentalVendorName: vendors.name,
        rentalSupplierName: suppliers.name,
        service: {
          itemId: inventoryServiceDetails.itemId,
          priceCents: inventoryServiceDetails.priceCents,
          priceBasis: inventoryServiceDetails.priceBasis,
          pricedByQuote: inventoryServiceDetails.pricedByQuote,
          includes: inventoryServiceDetails.includes,
          addons: inventoryServiceDetails.addons,
        },
        consumable: {
          itemId: inventoryConsumableDetails.itemId,
          purchaseUnit: inventoryConsumableDetails.purchaseUnit,
          packCount: inventoryConsumableDetails.packCount,
          eachSizeQuantity: inventoryConsumableDetails.eachSizeQuantity,
          eachSizeUnit: inventoryConsumableDetails.eachSizeUnit,
          recipeUnit: inventoryConsumableDetails.recipeUnit,
          unitCostCents: inventoryConsumableDetails.unitCostCents,
          preferredVendor: inventoryConsumableDetails.preferredVendor,
          preferredVendorId: inventoryConsumableDetails.preferredVendorId,
          parLevel: inventoryConsumableDetails.parLevel,
          allergens: inventoryConsumableDetails.allergens,
          storageSectionId: inventoryConsumableDetails.storageSectionId,
          storageOrder: inventoryConsumableDetails.storageOrder,
        },
        storageSectionName: inventoryLocations.name,
        bar: {
          itemId: inventoryBarDetails.itemId,
          brand: inventoryBarDetails.brand,
          subcategory: inventoryBarDetails.subcategory,
          container: inventoryBarDetails.container,
          housePick: inventoryBarDetails.housePick,
        },
      })
      .from(allInventoryItems)
      .leftJoin(
        inventoryRentalDetails,
        eq(inventoryRentalDetails.itemId, allInventoryItems.id),
      )
      .leftJoin(vendors, eq(vendors.id, inventoryRentalDetails.vendorId))
      .leftJoin(suppliers, eq(suppliers.id, inventoryRentalDetails.supplierId))
      .leftJoin(
        inventoryServiceDetails,
        eq(inventoryServiceDetails.itemId, allInventoryItems.id),
      )
      .leftJoin(
        inventoryConsumableDetails,
        eq(inventoryConsumableDetails.itemId, allInventoryItems.id),
      )
      .leftJoin(
        inventoryLocations,
        eq(inventoryConsumableDetails.storageSectionId, inventoryLocations.id),
      )
      .leftJoin(
        inventoryBarDetails,
        eq(inventoryBarDetails.itemId, allInventoryItems.id),
      )
      .where(inArray(allInventoryItems.id, ids)),
    db
      .select({
        itemId: inventoryStock.itemId,
        sectionId: inventoryStock.sectionId,
        sectionName: inventoryLocations.name,
        quantity: inventoryStock.quantity,
        color: inventoryStock.color,
      })
      .from(inventoryStock)
      .innerJoin(
        inventoryLocations,
        eq(inventoryStock.sectionId, inventoryLocations.id),
      )
      .where(
        and(
          inArray(inventoryStock.itemId, ids),
          sql`${inventoryStock.quantity} <> 0`,
        ),
      )
      .orderBy(asc(inventoryLocations.sortOrder), asc(inventoryLocations.name)),
    // Last counted and by whom: the newest count movement.
    db
      .selectDistinctOn([stockMovements.itemId], {
        itemId: stockMovements.itemId,
        at: stockMovements.createdAt,
        by: users.name,
      })
      .from(stockMovements)
      .leftJoin(users, eq(users.id, stockMovements.createdBy))
      .where(
        and(
          inArray(stockMovements.itemId, ids),
          eq(stockMovements.type, "count"),
        ),
      )
      .orderBy(stockMovements.itemId, desc(stockMovements.createdAt)),
  ]);
  const detailsById = indexBy(details, (detail) => detail.itemId);
  const countedById = indexBy(counted, (count) => count.itemId);
  const stockByItem = groupBy(stock, (level) => level.itemId);
  return rows.map((row): InventoryItem => {
    const detail = detailsById.get(row.id);
    const rental = detail?.rental;
    const service = detail?.service;
    const levels = (stockByItem.get(row.id) ?? [])
      .filter((level) => level.quantity !== 0)
      .map(({ sectionId, sectionName, quantity, color }) => ({
        sectionId,
        sectionName,
        quantity,
        ...(color && { color }),
      }));
    const totalQuantity = round(
      levels.reduce((sum, level) => sum + level.quantity, 0),
    );
    const c = detail?.consumable;
    const bar = detail?.bar;
    const par = c?.parLevel ?? null;
    const lastCount = countedById.get(row.id);
    return serializeFields<InventoryItem>(actor, "inventory_item", {
      id: row.id,
      list: inventoryListOf(row),
      kind: row.kind,
      subtype: row.subtype,
      code: row.code,
      name: row.name,
      item: row.item,
      subitem: row.subitem,
      category: row.category,
      categoryId: row.categoryId,
      typeId: row.typeId,
      description: row.description,
      unit: row.unit as Unit,
      group: row.group,
      subcategory: row.subcategory,
      pullOwner: row.pullOwner,
      flags: row.flags as ItemFlag[],
      color: row.color,
      tier: row.tier,
      ratio:
        row.ratioQuantity !== null && row.ratioBasis
          ? { quantity: row.ratioQuantity, basis: row.ratioBasis }
          : null,
      active: row.active,
      rental:
        row.kind === "rental"
          ? {
              priceCents: rental?.priceCents ?? null,
              internalCostCents: rental?.internalCostCents ?? null,
              replacementCostCents: rental?.replacementCostCents ?? null,
              dimensions: rental?.dimensions ?? "",
              colors: rental?.colors ?? [],
              notes: notes.get(row.id) ?? "",
              assemblyNotes: rental?.assemblyNotes ?? "",
              bufferDaysBefore: rental?.bufferDaysBefore ?? 1,
              bufferDaysAfter: rental?.bufferDaysAfter ?? 1,
              vendorId: rental?.vendorId ?? null,
              supplierId: rental?.supplierId ?? null,
              vendorCostCents: rental?.vendorCostCents ?? null,
              leadTimeDays: rental?.leadTimeDays ?? null,
              vendorName: detail?.rentalVendorName ?? null,
              supplierName: detail?.rentalSupplierName ?? null,
              components: rental?.components ?? [],
            }
          : null,
      service:
        row.kind === "service"
          ? {
              priceCents: service?.priceCents ?? null,
              priceBasis: service?.priceBasis ?? "per_event",
              pricedByQuote: service?.pricedByQuote ?? false,
              includes: service?.includes ?? [],
              addons: service?.addons ?? [],
            }
          : null,
      consumable: c
        ? {
            purchaseUnit: c.purchaseUnit as Unit,
            packCount: c.packCount,
            eachSize:
              c.eachSizeQuantity !== null && c.eachSizeUnit
                ? { quantity: c.eachSizeQuantity, unit: c.eachSizeUnit as Unit }
                : null,
            recipeUnit: (c.recipeUnit as Unit | null) ?? null,
            unitCostCents: c.unitCostCents,
            costHidden: false,
            preferredVendor: c.preferredVendor,
            preferredVendorId: c.preferredVendorId,
            parLevel: c.parLevel,
            allergens: c.allergens as Allergen[],
            storageSectionId: c.storageSectionId,
            storageSectionName: detail?.storageSectionName ?? null,
            storageOrder: c.storageOrder,
          }
        : null,
      bar:
        row.kind === "consumable" && row.subtype === "bar"
          ? {
              brand: bar?.brand ?? "",
              subcategory: bar?.subcategory ?? "",
              container: (bar?.container as BarContainer | null) ?? null,
              housePick: bar?.housePick ?? false,
            }
          : null,
      stock: levels,
      totalQuantity,
      // At or below par counts; a par of 0 means nothing to keep.
      belowPar: par === null ? null : par > 0 && totalQuantity <= par,
      lastCountedAt: lastCount?.at.toISOString() ?? null,
      lastCountedBy: lastCount?.by ?? null,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  });
}

export type ItemFilter = {
  archived?: boolean;
  // One of the three lists.
  list?: InventoryList;
  kind?: InventoryItem["kind"];
  subtype?: string;
  // Each list filter matches any of its values.
  category?: string[];
  categoryId?: string[];
  typeId?: string[];
  sectionId?: string[];
  vendor?: string[];
  belowPar?: boolean;
  // Only what can go on an order list: active, and bought and used up.
  orderable?: boolean;
  search?: string;
  tier?: string[];
  // Bar stock.
  subcategory?: string[];
  // Subtypes to leave out, e.g. bar and ingredient on the Inventory tab.
  excludeSubtypes?: string[];
};

export async function listItems(
  db: Db,
  actor: Actor,
  filter: ItemFilter,
  page: PageRequest = {},
): Promise<Page<InventoryItem>> {
  const paging = keyset<ItemRow>(
    [
      { column: allInventoryItems.group, type: "text", of: (row) => row.group },
      { column: allInventoryItems.name, type: "text", of: (row) => row.name },
      { column: allInventoryItems.id, type: "uuid", of: (row) => row.id },
    ],
    page,
  );
  // Every filter runs in SQL, so a page is exactly the next matching
  // rows. Each mirrors what the item shows: a section filter matches stock held
  // there or the storage section, below par compares total stock with par.
  const term = filter.search ? `%${filter.search}%` : undefined;
  const item = allInventoryItems.id;
  const rows = await db
    .select()
    .from(allInventoryItems)
    .where(
      and(
        filter.archived
          ? and(isNotNull(allInventoryItems.archivedAt), notDeleted("inventory_item", allInventoryItems.id))
          : isNull(allInventoryItems.archivedAt),
        filter.list ? inList(filter.list) : undefined,
        filter.kind ? eq(allInventoryItems.kind, filter.kind) : undefined,
        filter.subtype ? eq(allInventoryItems.subtype, filter.subtype) : undefined,
        // The Inventory tab leaves bar stock to the Bar tab and
        // ingredients to Kitchen. Items without a subtype stay.
        filter.excludeSubtypes?.length
          ? or(isNull(allInventoryItems.subtype), notInArray(allInventoryItems.subtype, filter.excludeSubtypes))
          : undefined,
        filter.category?.length ? inArray(allInventoryItems.category, filter.category) : undefined,
        filter.categoryId?.length ? inArray(allInventoryItems.categoryId, filter.categoryId) : undefined,
        filter.typeId?.length ? inArray(allInventoryItems.typeId, filter.typeId) : undefined,
        filter.tier?.length ? inArray(allInventoryItems.tier, filter.tier) : undefined,
        term
          ? or(
              ilike(allInventoryItems.name, term),
              ilike(allInventoryItems.code, term),
              ilike(allInventoryItems.group, term),
              sql`exists (select 1 from ${inventoryBarDetails} where ${inventoryBarDetails.itemId} = ${item} and ${inventoryBarDetails.brand} ilike ${term})`,
            )
          : undefined,
        filter.sectionId?.length
          ? or(
              ...filter.sectionId.flatMap((sectionId) => [
                sql`exists (select 1 from ${inventoryStock} where ${inventoryStock.itemId} = ${item} and ${inventoryStock.sectionId} = ${sectionId} and ${inventoryStock.quantity} <> 0)`,
                sql`exists (select 1 from ${inventoryConsumableDetails} where ${inventoryConsumableDetails.itemId} = ${item} and ${inventoryConsumableDetails.storageSectionId} = ${sectionId})`,
              ]),
            )
          : undefined,
        filter.vendor?.length
          ? or(...filter.vendor.map((vendor) =>
              sql`exists (select 1 from ${inventoryConsumableDetails} where ${inventoryConsumableDetails.itemId} = ${item} and ${inventoryConsumableDetails.preferredVendor} ilike ${`%${vendor}%`})`))
          : undefined,
        filter.belowPar
          ? sql`exists (select 1 from ${inventoryConsumableDetails} where ${inventoryConsumableDetails.itemId} = ${item} and ${inventoryConsumableDetails.parLevel} > 0 and coalesce((select sum(${inventoryStock.quantity}) from ${inventoryStock} where ${inventoryStock.itemId} = ${item}), 0) <= ${inventoryConsumableDetails.parLevel})`
          : undefined,
        filter.orderable
          ? and(
              eq(allInventoryItems.kind, "consumable"),
              eq(allInventoryItems.active, true),
              sql`exists (select 1 from ${inventoryConsumableDetails} where ${inventoryConsumableDetails.itemId} = ${item})`,
            )
          : undefined,
        filter.subcategory?.length
          ? and(
              eq(allInventoryItems.kind, "consumable"),
              eq(allInventoryItems.subtype, "bar"),
              or(...filter.subcategory.map((subcategory) =>
                sql`exists (select 1 from ${inventoryBarDetails} where ${inventoryBarDetails.itemId} = ${item} and ${inventoryBarDetails.subcategory} = ${subcategory})`)),
            )
          : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) => toItems(db, actor, kept));
}

// The view's rows of one list; each table's CHECK keeps its items to these kinds.
export const inList = (list: InventoryList) =>
  list === "bar"
    ? and(eq(allInventoryItems.kind, "consumable"), eq(allInventoryItems.subtype, "bar"))
    : list === "kitchen"
      ? and(eq(allInventoryItems.kind, "consumable"), eq(allInventoryItems.subtype, "ingredient"))
      : or(
          sql`${allInventoryItems.kind} <> 'consumable'`,
          eq(allInventoryItems.subtype, "supply"),
        );

export async function findItem(db: DbLike, id: string) {
  const [row] = await db
    .select()
    .from(allInventoryItems)
    .where(eq(allInventoryItems.id, id));
  if (!row) throw notFound("Item");
  return row;
}

// The item's Notes card: the item's list decides who reads its Company notes
// (kitchen ingredients follow the recipes permissions, every other item the
// inventory ones; 404 otherwise), and whoever may change the item directly
// writes them.
export async function mayWriteItemNotes(db: DbLike, actor: Actor, id: string): Promise<boolean> {
  const row = await findItem(db, id);
  const kitchen = inventoryListOf(row) === "kitchen";
  if (!can(actor, kitchen ? "recipes.read" : "inventory.read")) throw notFound("Item");
  return can(actor, kitchen ? "recipes.write" : "inventory.write") && (row.kind === "consumable" || can(actor, "rentals.apply_directly"));
}

export async function getItem(db: DbLike, actor: Actor, id: string) {
  const [item] = await toItems(db, actor, [await findItem(db, id)]);
  return item;
}

// Hydrate a vendor's item list together instead of fetching each row separately.
export async function getItemsByIds(db: DbLike, actor: Actor, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db.select().from(allInventoryItems)
    .where(inArray(allInventoryItems.id, ids));
  const items = await toItems(db, actor, rows);
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.map((id) => byId.get(id)).filter((item): item is InventoryItem => !!item);
}

// The item as an audit snapshot: every field, whoever is writing.
// Stock is left out; it changes only through movements, which the ledger audits
export const itemSnapshot = async (db: DbLike, id: string) => snapshotOf(await getItem(db, fullView, id));
export function snapshotOf(item: InventoryItem) {
  const snapshot: Record<string, unknown> = { ...item };
  delete snapshot.stock;
  delete snapshot.totalQuantity;
  delete snapshot.belowPar;
  return snapshot;
}

// History hides what toItems hides from the caller: consumable costs from users
// who can't see internal costs.
export async function itemHistory(
  db: DbLike,
  actor: Actor,
  id: string,
  page: PageRequest = {},
) {
  await findItem(db, id);
  return listHistoryPage(
    db,
    "inventory_item",
    id,
    (changes) => redactFieldHistory(actor, "inventory_item", changes),
    page,
  );
}

async function requireUniqueCode(db: DbLike, code: string, exceptId?: string) {
  if (!code) return;
  const [clash] = await db
    .select({ id: allInventoryItems.id, name: allInventoryItems.name })
    .from(allInventoryItems)
    .where(
      and(
        eq(allInventoryItems.code, code),
        isNull(allInventoryItems.archivedAt),
        exceptId ? sql`${allInventoryItems.id} <> ${exceptId}` : undefined,
      ),
    );
  if (clash)
    throw conflict(
      "DUPLICATE_CODE",
      `Code ${code} is already used by ${clash.name}.`,
    );
}

const itemValues = (input: ItemInputParsed, actor: Actor) => ({
  kind: input.kind,
  subtype: input.subtype,
  code: input.code,
  name: inventoryListOf(input) === "master" && input.item !== undefined ? [input.item, input.subitem].filter(Boolean).join(" – ") : input.name,
  item: inventoryListOf(input) === "master" ? (input.item ?? input.name) : input.name,
  subitem: inventoryListOf(input) === "master" ? (input.subitem ?? "") : "",
  category: input.category,
  ...(input.categoryId !== undefined && { categoryId: input.categoryId }),
  ...(input.typeId !== undefined && { typeId: input.typeId }),
  description: input.description,
  unit: input.unit,
  group: input.group,
  // Left out, a save keeps the stored value.
  ...(input.subcategory !== undefined && { subcategory: input.subcategory }),
  ...(input.pullOwner !== undefined && { pullOwner: input.pullOwner }),
  ...(input.flags !== undefined && { flags: input.flags }),
  color: input.color,
  tier: input.tier,
  ratioQuantity: input.ratio?.quantity ?? null,
  ratioBasis: input.ratio?.basis ?? null,
  active: input.active,
  updatedBy: actor.userId,
});

// Returns the Category's name, or null without one.
async function validateClassification(tx: DbLike, input: ItemInputParsed): Promise<string | null> {
  if (!input.categoryId) {
    if (input.typeId) throw new ApiError(400, "INVALID_TYPE", "Select a category before a type.");
    return null;
  }
  const [category] = await tx.select().from(inventoryCategories)
    .where(and(eq(inventoryCategories.id, input.categoryId), isNull(inventoryCategories.archivedAt)));
  if (!category || category.kind !== classificationKind(input))
    throw new ApiError(400, "INVALID_CATEGORY", "Category does not belong to this kind.");
  if (input.typeId) {
    const [type] = await tx.select().from(inventoryTypes)
      .where(and(eq(inventoryTypes.id, input.typeId), isNull(inventoryTypes.archivedAt)));
    if (!type || type.categoryId !== input.categoryId)
      throw new ApiError(400, "INVALID_TYPE", "Type does not belong to this category.");
  }
  return category.name;
}

// Outside Bar the old free-text category (still read by ratio
// defaults and proposal rental hints) is no longer shown or edited, so it takes
// the name of the Category the item is given: on create when none came with it
// (an import's sheet category stays), and when the Category changes. Bar keeps
// it as its Bar category.
const followCategory = (input: ItemInputParsed, categoryName: string | null) =>
  categoryName !== null && classificationKind(input) !== "bar" ? { category: categoryName } : {};

async function validateComponents(
  tx: DbLike,
  input: ItemInputParsed,
  itemId?: string,
) {
  // Serialize catalog graph edits so concurrent changes cannot introduce cycles.
  await tx.execute(sql`select pg_advisory_xact_lock(720798092)`);
  const rentals = await tx.select().from(inventoryRentalDetails);
  const components = input.rental?.components ?? input.service?.includes ?? [];
  const visited = new Set<string>();
  const visit = async (id: string, path: Set<string>): Promise<void> => {
    if (id === itemId || path.has(id))
      throw conflict(
        "KIT_CYCLE",
        "A kit cannot contain itself, even through another kit.",
      );
    if (visited.has(id)) return;
    const row = await findItem(tx, id);
    if (row.kind === "service" || !row.active || row.archivedAt)
      throw conflict(
        "INVALID_COMPONENT",
        `${row.name} must be an active rental or consumable.`,
      );
    for (const line of rentals.find((r) => r.itemId === id)?.components ?? [])
      await visit(line.itemId, new Set(path).add(id));
    visited.add(id);
  };
  for (const line of components) await visit(line.itemId, new Set());
  if (itemId) {
    const held = await tx
      .select()
      .from(inventoryStock)
      .where(eq(inventoryStock.itemId, itemId));
    if (
      held.some(
        (level) =>
          level.quantity > 0 &&
          level.color &&
          !input.rental?.colors.includes(level.color),
      )
    )
      throw conflict(
        "COLOR_HAS_STOCK",
        "Count or move out a color's stock before removing it.",
      );
  }
}

// Writes the item's kind-specific row. A part-time user can't set a cost or name
// who it is from; an omitted cost keeps the stored one.
async function saveDetails(
  tx: DbLike,
  actor: Actor,
  itemId: string,
  input: ItemInputParsed,
) {
  if (input.kind === "rental") {
    const r = input.rental;
    if (
      (r?.internalCostCents !== undefined ||
        r?.replacementCostCents !== undefined ||
        r?.vendorCostCents !== undefined) &&
      !canSeeRentalCosts(actor)
    )
      throw forbidden();
    const [stored] = await tx
      .select({
        vendorId: inventoryRentalDetails.vendorId,
        supplierId: inventoryRentalDetails.supplierId,
      })
      .from(inventoryRentalDetails)
      .where(eq(inventoryRentalDetails.itemId, itemId));
    const vendorId = r?.vendorId ?? null;
    // Like the vendor link, a new supplier must be live; an existing one may stay.
    if (r?.supplierId && r.supplierId !== (stored?.supplierId ?? null))
      await requireLiveVendor(tx, r.supplierId);
    // Linking to a vendor needs a live one; an existing link may stay after the
    // vendor is archived.
    if (vendorId && vendorId !== (stored?.vendorId ?? null))
      await requireLiveVendor(tx, vendorId);
    const values = {
      priceCents: r?.priceCents ?? null,
      dimensions: r?.dimensions ?? "",
      colors: r?.colors ?? [],
      assemblyNotes: r?.assemblyNotes ?? "",
      bufferDaysBefore: r?.bufferDaysBefore ?? 1,
      bufferDaysAfter: r?.bufferDaysAfter ?? 1,
      components: r?.components ?? [],
      vendorId,
      ...(r?.supplierId !== undefined && { supplierId: r.supplierId }),
      leadTimeDays: vendorId ? (r?.leadTimeDays ?? null) : null,
      // A rental that's no longer sub-rented has no vendor cost.
      ...(!vendorId
        ? { vendorCostCents: null }
        : r?.vendorCostCents !== undefined && {
            vendorCostCents: r.vendorCostCents,
          }),
      ...(r?.internalCostCents !== undefined && {
        internalCostCents: r.internalCostCents,
      }),
      ...(r?.replacementCostCents !== undefined && {
        replacementCostCents: r.replacementCostCents,
      }),
    };
    await tx
      .insert(inventoryRentalDetails)
      .values({ itemId, ...values })
      .onConflictDoUpdate({
        target: inventoryRentalDetails.itemId,
        set: values,
      });
  }
  if (input.kind === "service") {
    const values = {
      priceCents: input.service?.priceCents ?? null,
      priceBasis: input.service?.priceBasis ?? "per_event",
      pricedByQuote: input.service?.pricedByQuote ?? false,
      includes: input.service?.includes ?? [],
      addons: input.service?.addons ?? [],
    };
    await tx
      .insert(inventoryServiceDetails)
      .values({ itemId, ...values })
      .onConflictDoUpdate({
        target: inventoryServiceDetails.itemId,
        set: values,
      });
  }
  const c = input.consumable;
  if (input.kind === "consumable" && c) {
    if ((c.unitCostCents !== undefined || c.costVendorId !== undefined) && !canSeeField(actor, "internal_cost"))
      throw forbidden();
    const storageSectionId = c.storageSectionId;
    // Ingredients are kept in kitchen storage; supplies and drinks at a location.
    if (storageSectionId)
      await requireStockSection(tx, storageSectionId, sectionKindFor(input) ?? "location");
    const [stored] = await tx
      .select({
        unitCostCents: inventoryConsumableDetails.unitCostCents,
        preferredVendorId: inventoryConsumableDetails.preferredVendorId,
        purchaseUnit: inventoryConsumableDetails.purchaseUnit,
        packCount: inventoryConsumableDetails.packCount,
        eachSizeQuantity: inventoryConsumableDetails.eachSizeQuantity,
        eachSizeUnit: inventoryConsumableDetails.eachSizeUnit,
      })
      .from(inventoryConsumableDetails)
      .where(eq(inventoryConsumableDetails.itemId, itemId));
    // A directory vendor sets the preferred vendor's name.
    let preferredVendor = c.preferredVendor;
    if (c.preferredVendorId) {
      const vendor =
        c.preferredVendorId === (stored?.preferredVendorId ?? null)
          ? await findVendor(tx, c.preferredVendorId)
          : await requireLiveVendor(tx, c.preferredVendorId);
      preferredVendor = vendor.name;
    }
    const values = {
      purchaseUnit: c.purchaseUnit,
      packCount: c.packCount,
      eachSizeQuantity: c.eachSize?.quantity ?? null,
      eachSizeUnit: c.eachSize?.unit ?? null,
      recipeUnit: c.recipeUnit,
      preferredVendor,
      preferredVendorId: c.preferredVendorId,
      parLevel: c.parLevel,
      allergens: c.allergens,
      storageSectionId,
      storageOrder: c.storageOrder,
      ...(c.unitCostCents !== undefined && { unitCostCents: c.unitCostCents }),
    };
    await tx
      .insert(inventoryConsumableDetails)
      .values({ itemId, ...values })
      .onConflictDoUpdate({
        target: inventoryConsumableDetails.itemId,
        set: values,
      });
    const pack = { purchaseUnit: c.purchaseUnit, packCount: c.packCount, eachSize: c.eachSize };
    if (stored) {
      const storedPack = {
        purchaseUnit: stored.purchaseUnit,
        packCount: stored.packCount,
        eachSize: stored.eachSizeQuantity !== null && stored.eachSizeUnit
          ? { quantity: stored.eachSizeQuantity, unit: stored.eachSizeUnit }
          : null,
      };
      if (!samePack(pack, storedPack)) await keepPackOfLatestPrice(tx, { itemId, unitCostCents: stored.unitCostCents, ...storedPack });
    }
    // Another cost is a price, for the pack the item now buys. Another pack on
    // its own isn't: nobody has said what the new one costs.
    const previousCents = stored?.unitCostCents ?? null;
    const unitCostCents = c.unitCostCents === undefined ? previousCents : c.unitCostCents;
    if (unitCostCents !== previousCents) {
      // Only a vendor chosen for this price is recorded, never the preferred one.
      const vendor = c.costVendorId ? await requireLiveVendor(tx, c.costVendorId) : null;
      await recordCostChange(tx, actor, {
        ...pack,
        itemId,
        previousCents,
        unitCostCents,
        source: "manual",
        vendor: vendor && { id: vendor.id, name: vendor.name },
      });
    }
  }
  if (input.kind === "consumable" && input.subtype === "bar") {
    const values = {
      brand: input.bar?.brand ?? "",
      subcategory: input.bar?.subcategory ?? "",
      container: input.bar?.container ?? null,
      ...(input.bar?.housePick !== undefined && { housePick: input.bar.housePick }),
    };
    await tx
      .insert(inventoryBarDetails)
      .values({ itemId, ...values })
      .onConflictDoUpdate({ target: inventoryBarDetails.itemId, set: values });
  }
}

export async function createItem(
  db: Db,
  actor: Actor,
  input: ItemInputParsed,
): Promise<InventoryItem> {
  await requireUniqueCode(db, input.code);
  const id = await db.transaction(async (tx) => {
    const categoryName = await validateClassification(tx, input);
    await validateComponents(tx, input);
    // The item goes into its list's table.
    const table = itemTableOf(input);
    const [row] = await tx
      .insert(table)
      .values({ ...itemValues(input, actor), ...(!input.category.trim() && followCategory(input, categoryName)), createdBy: actor.userId })
      .returning({ id: table.id });
    await saveDetails(tx, actor, row.id, input);
    // Notes a rental is made with are its first Company note. An update
    // ignores them: they are written on the item's Notes card.
    if (input.kind === "rental") await writeFirstNoteText(tx, actor, "item", row.id, input.rental?.notes);
    await writeAudit(tx, actor, {
      entityType: "inventory_item",
      entityId: row.id,
      action: "create",
      before: null,
      after: await itemSnapshot(tx, row.id),
    });
    await emitDomainEvent(tx, {
      name: "inventory_item.created",
      entityId: row.id,
    });
    return row.id;
  });
  return getItem(db, actor, id);
}

export async function updateItem(
  db: Db,
  actor: Actor,
  id: string,
  input: ItemInputParsed & Partial<Version>,
): Promise<InventoryItem> {
  const current = await findItem(db, id);
  const categoryId = input.categoryId === undefined ? current.categoryId : input.categoryId;
  const typeId = input.typeId === undefined
    ? categoryId === current.categoryId ? current.typeId : null
    : input.typeId;
  input = { ...input, categoryId, typeId };
  if (current.kind !== input.kind)
    throw conflict(
      "KIND_CHANGE",
      "An item's kind can't change. Archive it and create a new item instead.",
    );
  await requireUniqueCode(db, input.code, id);
  await db.transaction(async (tx) => {
    // Locked before anything is read: recordMovement takes the same lock, so a
    // first stock movement and this save can't interleave.
    const locked = await requireLockedItem(tx, id);
    requireVersion(locked.updatedAt, input.updatedAt, "item");
    if (input.unit !== locked.unit) await requireNoStockHistory(tx, locked);
    const before = await itemSnapshot(tx, id);
    const categoryName = await validateClassification(tx, input);
    await validateComponents(tx, input, id);
    if (input.kind === "rental") {
      const [stored] = await tx
        .select()
        .from(inventoryRentalDetails)
        .where(eq(inventoryRentalDetails.itemId, id))
        .for("update");
      if (
        !can(actor, "rentals.apply_directly") &&
        (stored?.priceCents ?? null) !== (input.rental?.priceCents ?? null)
      )
        throw conflict(
          "PRICE_APPROVAL_REQUIRED",
          "Client price changes require approval. The approval workflow is not yet available.",
        );
    }
    const table = itemTableOf(locked);
    await tx
      .update(table)
      .set({ ...itemValues(input, actor), ...(input.categoryId !== current.categoryId && followCategory(input, categoryName)) })
      .where(eq(table.id, id));
    await saveDetails(tx, actor, id, input);
    await writeAudit(tx, actor, {
      entityType: "inventory_item",
      entityId: id,
      action: "update",
      before,
      after: await itemSnapshot(tx, id),
    });
    await emitDomainEvent(tx, { name: "inventory_item.updated", entityId: id });
  });
  return getItem(db, actor, id);
}

// Stock movements are recorded in the item's unit and keep no unit of their own,
// so once an item has any history its unit can't change: 10 lb would read as
// 10 oz. A zero balance doesn't erase history. No conversion.
async function requireNoStockHistory(
  tx: DbLike,
  item: { id: string; unit: string },
) {
  const unit = units[item.unit as Unit]?.label ?? item.unit;
  const [moved] = await tx
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(eq(stockMovements.itemId, item.id))
    .limit(1);
  if (moved)
    throw conflict(
      "UNIT_LOCKED",
      `This item's stock history is recorded in ${unit}, so its stock unit can't change. Keep ${unit}, or archive this item and create a new one in the new unit.`,
    );
}

export async function setItemArchived(
  db: Db,
  actor: Actor,
  id: string,
  archived: boolean,
): Promise<InventoryItem> {
  const current = await findItem(db, id);
  if (!archived) await requireUniqueCode(db, current.code, id);
  const table = itemTableOf(current);
  await setArchived(db, actor, id, archived, {
    lock: (tx) => tx.select({ id: table.id }).from(table)
      .where(eq(table.id, id)).for("update"),
    // Menu items linked to it stay, unlinked, keeping its last cost.
    update: async (tx, values) => {
      await tx.update(table).set(values).where(eq(table.id, id));
      if (values.archivedAt) await unlinkStockItem(tx, actor, id);
    },
    audit: { entityType: "inventory_item", snapshot: itemSnapshot },
    event: "inventory_item",
  });
  return getItem(db, actor, id);
}
