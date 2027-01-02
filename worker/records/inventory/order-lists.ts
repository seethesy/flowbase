import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { datesOutOfOrder, estimatedTotalCents, isDeletableList, isPlaced, mergeOrderLines, orderListName, quantityNeeded, suggestOrderLines, type OrderCandidate, type OrderLine, type OrderList,
  type OrderListUpdate, type OrderQuantities, type ReceiveInput, type RecordOrderInput, type VendorOrder } from "../../../shared/order-lists";
import type { Unit } from "../../../shared/units";
import { utcToBusinessTime } from "../../../shared/time";
import type { Db, DbLike } from "../../db/client";
import { consumableAllocations, events, inventoryConsumableDetails, allInventoryItems, allInventoryItemFields,
  inventoryStock, orderLists, users, vendors } from "../../db/schema";
import { canSeeField } from "../../../shared/visibility";
import { listHistoryPage, writeAudit } from "../../audit/log";
import { among } from "../../db/among";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { registerApprovalSubject, requestApproval } from "./approvals";
import { stopAt, type Limited, type PageRequest } from "../core/paging";
import { cancelOrderList as cancelList, cancelVendorOrder, ordersByList, receiveVendorOrder,
  recordVendorOrder } from "./vendor-orders";

const requireEditor = (actor: Actor) => {
  if (!can(actor, "order_lists.write")) throw forbidden();
};
type ListRow = typeof orderLists.$inferSelect;
type Extras = { estTotalCents: number | null; createdBy: OrderList["createdBy"] };
const toList = (row: ListRow, orders: VendorOrder[] = [], extras?: Extras): OrderList => ({
  id: row.id, title: row.title, from: row.fromDate, to: row.toDate, status: row.status,
  lines: row.lines, approvalId: row.approvalId, orders, notes: row.notes,
  estTotalCents: extras?.estTotalCents ?? null, createdBy: extras?.createdBy ?? null,
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
});

// The Purchasing tab's Est. total and Created by. Unit costs are
// internal costs, so the total stays null for people who can't see them.
async function listExtras(db: DbLike, actor: Actor, rows: ListRow[]): Promise<Map<string, Extras>> {
  const canSeeCosts = canSeeField(actor, "internal_cost");
  const itemIds = [...new Set(rows.flatMap((row) => row.lines.map((line) => line.itemId)))];
  const creatorIds = [...new Set(rows.map((row) => row.createdBy).filter((value): value is string => !!value))];
  const costs: { itemId: string; cents: number | null }[] = itemIds.length && canSeeCosts
    ? await db.select({ itemId: inventoryConsumableDetails.itemId, cents: inventoryConsumableDetails.unitCostCents })
      .from(inventoryConsumableDetails).where(inArray(inventoryConsumableDetails.itemId, itemIds))
    : [];
  const creators: { id: string; name: string }[] = creatorIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, creatorIds))
    : [];
  const unitCosts = new Map<string, number | null>(costs.map((row) => [row.itemId, row.cents]));
  const names = new Map(creators.map((row) => [row.id, row.name]));
  return new Map(rows.map((row) => [row.id, {
    estTotalCents: canSeeCosts ? estimatedTotalCents(row.lines, unitCosts) : null,
    createdBy: row.createdBy ? { id: row.createdBy, name: names.get(row.createdBy) ?? "" } : null,
  }]));
}

// What the approval request and its notifications say is waiting: the list's
// name with its dates, and that it is an order list when a title doesn't say so.
const approvalSummary = (row: ListRow) => {
  const name = orderListName({ title: row.title, from: row.fromDate, to: row.toDate }, { dated: true });
  return row.title ? `Order List: ${name}` : name;
};
registerApprovalSubject("order_list", {
  approverRole: "admin",
  onApproved: async (tx, actor, request) => {
    await tx.update(orderLists)
      .set({ status: "approved", updatedBy: actor.userId, updatedAt: new Date() })
      .where(and(eq(orderLists.id, request.subjectId), eq(orderLists.status, "submitted")));
  },
  onRejected: async (tx, actor, request) => {
    await tx.update(orderLists)
      .set({ status: "rejected", updatedBy: actor.userId, updatedAt: new Date() })
      .where(and(eq(orderLists.id, request.subjectId), eq(orderLists.status, "submitted")));
  },
});

// What can be ordered: an active, unarchived item that is bought and used up,
// with how it is bought (its details are joined by the query).
const orderable = () => and(eq(allInventoryItems.kind, "consumable"), eq(allInventoryItems.active, true),
  isNull(allInventoryItems.archivedAt));

// Lines for the events and low stock from `from` to `to`; with itemIds, only
// those items' lines (the Order tab's Add to order list).
export async function suggestOrderList(db: DbLike, from: string, to: string, itemIds?: string[],
  options: { atPar?: boolean; quantities?: OrderQuantities } = {}): Promise<OrderLine[]> {
  const [items, stock, allocations] = await Promise.all([
    db.select({ item: allInventoryItemFields, detail: inventoryConsumableDetails, vendor: vendors })
      .from(allInventoryItems)
      .innerJoin(inventoryConsumableDetails, eq(inventoryConsumableDetails.itemId, allInventoryItems.id))
      .leftJoin(vendors, eq(vendors.id, inventoryConsumableDetails.preferredVendorId))
      .where(and(orderable(), itemIds ? inArray(allInventoryItems.id, itemIds) : undefined)),
    db.select({ itemId: inventoryStock.itemId,
      onHand: sql<string>`coalesce(sum(${inventoryStock.quantity}), 0)` })
      .from(inventoryStock).where(isNull(inventoryStock.archivedAt))
      .groupBy(inventoryStock.itemId),
    db.select({ allocation: consumableAllocations, event: events })
      .from(consumableAllocations).innerJoin(events, eq(events.id, consumableAllocations.eventId))
      .where(and(isNull(consumableAllocations.archivedAt), isNull(events.archivedAt),
        sql`(${events.startsAt} at time zone 'America/New_York')::date between ${from}::date and ${to}::date`,
        sql`${consumableAllocations.shortage} > 0`)),
  ]);
  const onHand = new Map(stock.map((row) => [row.itemId, Number(row.onHand)]));
  const shortages = new Map<string, OrderCandidate["shortages"]>();
  for (const { allocation, event } of allocations) {
    const rows = shortages.get(allocation.itemId) ?? [];
    rows.push({ eventId: event.id, eventTitle: event.title, quantity: allocation.shortage, orderBy: allocation.orderBy });
    shortages.set(allocation.itemId, rows);
  }
  return suggestOrderLines(items.map(({ item, detail, vendor }) => ({
    itemId: item.id, itemName: item.name, unit: item.unit as Unit,
    purchaseUnit: detail.purchaseUnit as Unit, packCount: detail.packCount,
    eachSize: detail.eachSizeQuantity !== null && detail.eachSizeUnit
      ? { quantity: detail.eachSizeQuantity, unit: detail.eachSizeUnit as Unit } : null,
    vendorId: vendor?.id ?? null, vendorName: vendor?.name ?? detail.preferredVendor,
    orderingInstructions: vendor?.orderingInstructions ?? "",
    onHand: onHand.get(item.id) ?? 0, parLevel: detail.parLevel,
    shortages: shortages.get(item.id) ?? [],
  })), options);
}

// The lines adding these items makes: an item at or below par gets what it needs
// to get back to par in purchase units (one for an item exactly at par) unless a
// quantity is given, and any other item needs one. All of the items are added or
// none is, and the refusal says which are in the way.
async function addedLines(db: DbLike, itemIds: string[], quantities: OrderQuantities): Promise<OrderLine[]> {
  const today = utcToBusinessTime(new Date()).date;
  const lines = await suggestOrderList(db, today, today, itemIds, { atPar: true, quantities });
  const made = new Set(lines.map((line) => line.itemId));
  const left = [...new Set(itemIds)].filter((id) => !made.has(id));
  if (!left.length) return lines;
  const waiting = await db.select({ name: allInventoryItems.name }).from(allInventoryItems)
    .innerJoin(inventoryConsumableDetails, eq(inventoryConsumableDetails.itemId, allInventoryItems.id))
    .where(and(orderable(), among(allInventoryItems.id, left))).orderBy(allInventoryItems.name);
  if (waiting.length < left.length)
    throw new ApiError(409, "NOT_ORDERABLE", "Some of these items are archived or can't be ordered. Reload the page and choose again.");
  throw new ApiError(400, "QUANTITY_NEEDED", quantityNeeded(waiting.map((item) => item.name)));
}

// A new list with what its dates need, or with no lines (`empty`).
export async function createOrderList(db: Db, actor: Actor, { from, to, empty }: { from: string; to: string; empty: boolean }) {
  requireEditor(actor);
  const lines = empty ? [] : await suggestOrderList(db, from, to);
  const [row] = await db.insert(orderLists).values({ fromDate: from, toDate: to, lines,
    createdBy: actor.userId, updatedBy: actor.userId }).returning();
  return toList(row, [], (await listExtras(db, actor, [row])).get(row.id));
}
// The Order tab's Add to order list: puts each item on the newest
// draft order list, replacing a line the item already has there. With no draft
// list, a new one starts today. The list is returned.
// A list's own Add items names it (`listId`), which must be a draft.
export async function addToDraftOrderList(db: Db, actor: Actor,
  { itemIds, quantities, listId }: { itemIds: string[]; quantities: OrderQuantities; listId?: string }) {
  requireEditor(actor);
  const today = utcToBusinessTime(new Date()).date;
  const id = await db.transaction(async (tx) => {
    const [draft] = await tx.select().from(orderLists)
      .where(and(eq(orderLists.status, "draft"), isNull(orderLists.archivedAt),
        listId ? eq(orderLists.id, listId) : undefined))
      .orderBy(sql`${orderLists.createdAt} desc`).limit(1).for("update");
    if (listId && !draft)
      throw new ApiError(409, "ORDER_LIST_NOT_DRAFT", "Items can only be added to a draft order list.");
    const added = await addedLines(tx, itemIds, quantities);
    if (!draft) {
      const [row] = await tx.insert(orderLists).values({ fromDate: today, toDate: today, lines: added,
        createdBy: actor.userId, updatedBy: actor.userId }).returning({ id: orderLists.id });
      return row.id;
    }
    const lines = mergeOrderLines(draft.lines, added);
    await tx.update(orderLists).set({ lines, updatedBy: actor.userId, updatedAt: new Date() })
      .where(eq(orderLists.id, draft.id));
    return draft.id;
  });
  return getOrderList(db, actor, id);
}

// The order list page's Add items in Edit: the lines the selected items would
// add, saved with the rest of the page's Save changes.
export async function suggestedOrderLines(db: DbLike, actor: Actor, itemIds: string[], quantities: OrderQuantities) {
  requireEditor(actor);
  return addedLines(db, itemIds, quantities);
}

const MAX_LISTED = 100;
export async function listOrderLists(db: DbLike, actor: Actor): Promise<Limited<OrderList>> {
  requireEditor(actor);
  const { rows, more } = stopAt(await db.select().from(orderLists).where(isNull(orderLists.archivedAt))
    .orderBy(sql`${orderLists.createdAt} desc`).limit(MAX_LISTED + 1), MAX_LISTED);
  const [orders, extras] = await Promise.all([
    ordersByList(db, actor, rows.map((row) => row.id)), listExtras(db, actor, rows)]);
  return { rows: rows.map((row) => toList(row, orders.get(row.id), extras.get(row.id))), more };
}
export async function getOrderList(db: DbLike, actor: Actor, id: string) {
  requireEditor(actor);
  const [row] = await db.select().from(orderLists)
    .where(and(eq(orderLists.id, id), isNull(orderLists.archivedAt)));
  if (!row) throw notFound("Order list");
  const [orders, extras] = await Promise.all([
    ordersByList(db, actor, [row.id]), listExtras(db, actor, [row])]);
  return toList(row, orders.get(row.id), extras.get(row.id));
}

// What the dates need: the lines a new list for them would start with, for the
// order list page's Update Suggestions. Nothing is saved.
export async function suggestionsFor(db: DbLike, actor: Actor, from: string, to: string) {
  requireEditor(actor);
  return suggestOrderList(db, from, to);
}
// The list's changes: its title and dates, and its delete and restore.
export async function orderListHistory(db: DbLike, actor: Actor, id: string, page: PageRequest = {}) {
  await getOrderList(db, actor, id);
  return listHistoryPage(db, "order_list", id, (changes) => changes, page);
}

// The list's notes, edited inline on the Purchasing tab, in any status.
export async function updateOrderListNotes(db: Db, actor: Actor, id: string, notes: string) {
  requireEditor(actor);
  const [row] = await db.update(orderLists).set({ notes, updatedBy: actor.userId, updatedAt: new Date() })
    .where(and(eq(orderLists.id, id), isNull(orderLists.archivedAt))).returning({ id: orderLists.id });
  if (!row) throw notFound("Order list");
  return getOrderList(db, actor, id);
}

// Bulk delete: only Draft, Rejected and Cancelled lists; the others
// wait for approval or have orders recorded against them.
export async function orderListDeleteName(db: Db, actor: Actor, id: string) {
  return orderListName(await getOrderList(db, actor, id), { dated: true });
}
export async function orderListDeleteBlocked(db: DbLike, actor: Actor, id: string) {
  const list = await getOrderList(db, actor, id);
  return isDeletableList(list.status) ? null : "only Draft, Rejected and Cancelled lists can be deleted";
}
export async function setOrderListArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  requireEditor(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(orderLists).where(eq(orderLists.id, id)).for("update");
    if (!row || (archived && row.archivedAt)) throw notFound("Order list");
    if (archived && !isDeletableList(row.status))
      throw new ApiError(409, "ORDER_LIST_NOT_DELETABLE", "Only Draft, Rejected and Cancelled lists can be deleted.");
    const [updated] = await tx.update(orderLists)
      .set({ archivedAt: archived ? new Date() : null, updatedBy: actor.userId, updatedAt: new Date() })
      .where(eq(orderLists.id, id)).returning();
    const snapshot = (value: ListRow) => ({ title: value.title, status: value.status, from: value.fromDate, to: value.toDate,
      archivedAt: value.archivedAt?.toISOString() ?? null });
    await writeAudit(tx, actor, { entityType: "order_list", entityId: id,
      action: archived ? "archive" : "restore", before: snapshot(row), after: snapshot(updated) });
  });
}
// The list page's Save Changes, with only what changed. New lines send an
// approved list back to draft; a new title or dates alone keep its approval, and
// are in the list's history.
export async function updateOrderList(db: Db, actor: Actor, id: string, change: OrderListUpdate) {
  requireEditor(actor);
  const { lines } = change;
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(orderLists)
      .where(and(eq(orderLists.id, id), isNull(orderLists.archivedAt))).for("update");
    if (!row) throw notFound("Order list");
    if (row.status === "submitted") throw new ApiError(409, "ORDER_LIST_SUBMITTED", "Wait for the approval decision before editing.");
    if (isPlaced(row.status) && row.status !== "approved")
      throw new ApiError(409, "ORDER_LIST_ORDERED", "Orders are recorded against this list, so it can't change.");
    const before = { title: row.title, from: row.fromDate, to: row.toDate };
    const after = { title: change.title ?? before.title, from: change.from ?? before.from, to: change.to ?? before.to };
    if (after.from > after.to) throw new ApiError(400, "INVALID_REQUEST", datesOutOfOrder, { field: "to" });
    if (lines) {
      const ids = [...new Set(lines.map((line) => line.itemId))];
      const valid = ids.length ? await tx.select({ id: allInventoryItems.id }).from(allInventoryItems)
        .where(and(inArray(allInventoryItems.id, ids), eq(allInventoryItems.kind, "consumable"))) : [];
      if (valid.length !== ids.length || ids.length !== lines.length)
        throw new ApiError(400, "INVALID_REQUEST", "Each line must name a different consumable item.");
    }
    await tx.update(orderLists).set({ title: after.title, fromDate: after.from, toDate: after.to,
      ...(lines && { lines, status: "draft" as const, approvalId: null }),
      updatedBy: actor.userId, updatedAt: new Date() }).where(eq(orderLists.id, id));
    await writeAudit(tx, actor, { entityType: "order_list", entityId: id, action: "update", before, after });
  });
  return getOrderList(db, actor, id);
}
export async function submitOrderList(db: Db, actor: Actor, id: string) {
  requireEditor(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(orderLists)
      .where(and(eq(orderLists.id, id), isNull(orderLists.archivedAt))).for("update");
    if (!row) throw notFound("Order list");
    if (row.status === "submitted") throw new ApiError(409, "ORDER_LIST_SUBMITTED", "This list is already waiting for approval.");
    if (isPlaced(row.status)) throw new ApiError(409, "ORDER_LIST_APPROVED", "This list is already approved.");
    if (!row.lines.length) throw new ApiError(400, "INVALID_REQUEST", "Add at least one line before submitting.");
    if (row.lines.some((line) => line.quantity <= 0))
      throw new ApiError(400, "INVALID_REQUEST", "Set a purchase quantity above zero for every line.");
    const approvalId = await requestApproval(tx, actor, { subjectType: "order_list", subjectId: id,
      summary: approvalSummary(row), link: `/inventory/orders/${id}` });
    await tx.update(orderLists).set({ status: "submitted", approvalId,
      updatedBy: actor.userId, updatedAt: new Date() }).where(eq(orderLists.id, id));
  });
  return getOrderList(db, actor, id);
}

// Ordering record and receiving: worker/records/inventory/vendor-orders.ts.
export async function recordOrder(db: Db, actor: Actor, id: string, input: RecordOrderInput) {
  await db.transaction((tx) => recordVendorOrder(tx, actor, id, input));
  return getOrderList(db, actor, id);
}
export async function receiveOrder(db: Db, actor: Actor, id: string, orderId: string, input: ReceiveInput) {
  await db.transaction((tx) => receiveVendorOrder(tx, actor, id, orderId, input));
  return getOrderList(db, actor, id);
}
export async function cancelOrder(db: Db, actor: Actor, id: string, orderId: string) {
  await db.transaction((tx) => cancelVendorOrder(tx, actor, id, orderId));
  return getOrderList(db, actor, id);
}
export async function cancelOrderList(db: Db, actor: Actor, id: string) {
  await db.transaction((tx) => cancelList(tx, actor, id));
  return getOrderList(db, actor, id);
}
