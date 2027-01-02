import type { Actor } from "../../../shared/access";
import type { InventoryItem } from "../../../shared/inventory";
import {
  bulkAccess,
  classified,
  type BulkEdit,
  type BulkEditResult,
  type BulkSet,
  type BulkTarget,
  type BulkUndo,
  type ItemValues,
} from "../../../shared/inventory-bulk";
import { counted } from "../../../shared/plural";
import { among } from "../../db/among";
import type { Db, DbLike } from "../../db/client";
import { vendors } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { can } from "../../policy";
import { withdrawApproval } from "./approvals";
import { requestClassifications } from "./inventory-approvals";
import { conflict } from "./inventory-common";
import {
  lockItems,
  readClassifications,
  reclassified,
  requireActive,
  requireClassification,
  valuesOf,
  writeItemValues,
  type Classifications,
} from "./item-values";
import { requireLiveVendor, vendorNamed } from "./vendors";

// Edit on several items at once, and its Undo. Each is one transaction: every
// item changes or none does, and a refusal names the item it is about.

// Every item must be one the person may change, whether or not a field reaches it.
function accessTo(actor: Actor, item: InventoryItem) {
  const access = bulkAccess(item, (action) => can(actor, action));
  if (!access) throw new ApiError(403, "FORBIDDEN", `You can't edit ${item.name}.`);
  return access;
}
const requireSameVersion = (item: InventoryItem, loaded: string, message: string) => {
  if (Date.parse(item.updatedAt) !== Date.parse(loaded)) throw conflict("STALE", message);
};

async function vendorOf(tx: DbLike, vendor: BulkSet["vendor"]) {
  if (vendor === undefined) return undefined;
  if (vendor === null) return { preferredVendorId: null, preferredVendor: "" };
  if ("name" in vendor) return vendorNamed(tx, vendor.name);
  const row = await requireLiveVendor(tx, vendor.id);
  return { preferredVendorId: row.id, preferredVendor: row.name };
}

// The chosen category and type, with what they belong to, and the items' own.
async function readTarget(tx: DbLike, set: BulkSet, items: InventoryItem[]): Promise<{ target: BulkTarget; known: Classifications }> {
  const known = await readClassifications(tx, [{ categoryId: set.categoryId ?? null, typeId: set.typeId ?? null }, ...items]);
  const type = set.typeId ? known.types.get(set.typeId) : undefined;
  if (set.typeId && !type) throw notFound("Type");
  const category = set.categoryId ? known.categories.get(set.categoryId) : undefined;
  if (set.categoryId && !category) throw notFound("Category");
  return {
    known,
    target: {
      category: category ?? (set.categoryId === null ? null : undefined),
      type: type ? { ...type, kind: known.categories.get(type.categoryId)!.kind } : set.typeId === null ? null : undefined,
    },
  };
}

// "Change Category on 8 items to Linens and Type to Napkins", for the approver.
function requestSummary(count: number, { category, type }: BulkTarget, known: Classifications) {
  const to = (row: { id: string } | null, names: Map<string, { name: string }>) => (row ? names.get(row.id)!.name : "none");
  const parts = [
    ...(category !== undefined ? [`Category on ${counted(count, "item")} to ${to(category, known.categories)}`] : []),
    ...(type !== undefined ? [`Type ${category === undefined ? `on ${counted(count, "item")} ` : ""}to ${to(type, known.types)}`] : []),
  ];
  return `Change ${parts.join(" and ")}`;
}

// Sets the fields on every item they apply to: a category on items of its kind,
// a type on those in its category, a vendor and a par on consumables. Rentals
// and services of someone who can't change them at once go to the approver as
// one request.
export async function bulkEditItems(db: Db, actor: Actor, { items: picked, set }: BulkEdit): Promise<BulkEditResult> {
  const loaded = new Map(picked.map((item) => [item.id, item.updatedAt]));
  return db.transaction(async (tx) => {
    const items = await lockItems(tx, [...loaded.keys()]);
    const access = new Map(items.map((item) => [item.id, accessTo(actor, item)]));
    const { target, known } = await readTarget(tx, set, items);
    const vendor = await vendorOf(tx, set.vendor);
    const edits: { item: InventoryItem; next: ItemValues }[] = [];
    for (const item of items) {
      const to = classified(item, target);
      if (!to.fits) throw conflict("CATEGORY_NEEDED", `${item.name} is in another category than that type. Pick the type's category too.`);
      const moved = to.categoryId !== item.categoryId || to.typeId !== item.typeId;
      const next = moved ? reclassified(item, { categoryId: to.categoryId, typeId: to.typeId }, known) : valuesOf(item);
      if (next.consumable) next.consumable = {
        ...next.consumable,
        ...vendor,
        ...(set.parLevel !== undefined && { parLevel: set.parLevel }),
      };
      if (JSON.stringify(next) === JSON.stringify(valuesOf(item))) continue;
      requireActive(item);
      requireSameVersion(item, loaded.get(item.id)!, `${item.name} changed since you opened this list, so nothing was saved. Check it and try again.`);
      edits.push({ item, next });
    }
    const direct = edits.filter(({ item }) => access.get(item.id) === "direct");
    const asked = edits.filter(({ item }) => access.get(item.id) === "request");
    const versions = await writeItemValues(tx, actor, direct);
    const approvalId = asked.length ? await requestClassifications(tx, actor, asked, requestSummary(asked.length, target, known)) : null;
    return {
      changed: direct.map(({ item }) => ({ id: item.id, updatedAt: versions.get(item.id)!, was: valuesOf(item) })),
      approvalId,
      requested: asked.length,
    };
  });
}

// Undo: every item gets back its own values, and a pending request is taken
// back. An item changed since, or a request already decided, stops all of it.
export async function undoBulkEdit(db: Db, actor: Actor, { items: changed, approvalId }: BulkUndo) {
  const was = new Map(changed.map((item) => [item.id, item]));
  return db.transaction(async (tx) => {
    if (approvalId) await withdrawApproval(tx, actor, approvalId);
    if (!was.size) return { restored: 0 };
    const items = await lockItems(tx, [...was.keys()]);
    const known = await readClassifications(tx, changed.map((item) => item.was));
    const vendorIds = [...new Set(changed.flatMap((item) => item.was.consumable?.preferredVendorId ?? []))];
    const names = new Map(vendorIds.length
      ? (await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(among(vendors.id, vendorIds))).map((row) => [row.id, row.name])
      : []);
    await writeItemValues(tx, actor, items.map((item) => {
      if (accessTo(actor, item) !== "direct") throw new ApiError(403, "FORBIDDEN", `You can't edit ${item.name}.`);
      const old = was.get(item.id)!;
      requireSameVersion(item, old.updatedAt, `${item.name} changed since, so nothing was undone.`);
      requireClassification(item, old.was, known);
      const now = valuesOf(item).consumable;
      const consumable = now && (old.was.consumable ?? now);
      // A directory vendor's name is the directory's.
      const vendorId = consumable?.preferredVendorId;
      if (vendorId && !names.has(vendorId)) throw notFound("Vendor");
      return { item, next: { ...old.was, consumable: consumable && { ...consumable, ...(vendorId && { preferredVendor: names.get(vendorId)! }) } } };
    }));
    return { restored: items.length };
  });
}
