import { z } from "zod";
import { id, localDate, text, timestamp } from "./schema-primitives";
import { formatBusinessDate } from "./time";
import { orderQuantity, type Unit } from "./units";

export const orderLineSchema = z.object({
  itemId: id,
  itemName: z.string(),
  vendorId: id.nullable(),
  vendorName: z.string(),
  orderingInstructions: z.string(),
  quantity: z.number().finite().min(0),
  purchaseUnit: z.string(),
  shortage: z.number().finite().min(0),
  orderBy: localDate.nullable(),
  eventIds: z.array(id),
  eventTitles: z.array(z.string()),
  note: text(1000).default(""),
  // A person added the item while nothing asked for it: no event is short of it
  // and it isn't at or below par.
  byHand: z.boolean().optional(),
});
export type OrderLine = z.infer<typeof orderLineSchema>;
export const datesOutOfOrder = "End date must be on or after start date.";
export const orderListInputSchema = z.object({ from: localDate, to: localDate })
  .refine((value) => value.from <= value.to, { message: datesOutOfOrder, path: ["to"] });
// POST /api/order-lists: a new list with what its dates need, or with no lines.
export const newOrderListSchema = orderListInputSchema.safeExtend({ empty: z.boolean().default(false) });
// PUT /api/order-lists/<id>: what was changed on the list's page. What is left
// out stays as it is, so a title or date saved on its own leaves the lines, and
// their approval, alone. An empty title goes back to the dates.
export const ORDER_LIST_TITLE_MAX = 200;
export const orderListUpdateSchema = z.object({
  lines: z.array(orderLineSchema).max(500).optional(),
  title: text(ORDER_LIST_TITLE_MAX).optional(),
  from: localDate.optional(),
  to: localDate.optional(),
});
export type OrderListUpdate = z.infer<typeof orderListUpdateSchema>;
// The items to put on a list, and how many purchase units of each. An item at or
// below par can leave its quantity out and gets what it needs; any other item
// must have one.
export const orderQuantitiesSchema = z.record(id, z.number().finite().positive().max(1_000_000));
export type OrderQuantities = z.infer<typeof orderQuantitiesSchema>;
// POST /api/order-lists/suggested-lines: the lines Add items would add, unsaved.
export const suggestedLinesInputSchema = z.object({ itemIds: z.array(id).min(1).max(200), quantities: orderQuantitiesSchema.default({}) });
// POST /api/order-lists/draft/lines: the same lines, saved onto a draft list.
export const draftLinesInputSchema = suggestedLinesInputSchema.extend({ listId: id.optional() });
const NAMED_ITEMS = 3;
export const quantityNeeded = (names: readonly string[]) => {
  const rest = names.length - NAMED_ITEMS;
  const named = rest > 0 ? [...names.slice(0, NAMED_ITEMS), `${rest} more`] : names;
  const items = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0];
  return `Enter a quantity above zero for ${items}. Only items at or below par start with one.`;
};
// Why a line is on its list: the events short of the item, its par level, or
// the person who added it.
export const lineReason = (line: Pick<OrderLine, "eventTitles" | "byHand">): "hand" | "events" | "par" =>
  line.byHand ? "hand" : line.eventTitles.length ? "events" : "par";
// Added lines onto a list's lines (Add items): a line for an item already on
// the list replaces it, and added lines go last.
export function mergeOrderLines<L extends { itemId: string }>(lines: readonly L[], added: readonly L[]): L[] {
  const replaced = new Set(added.map((line) => line.itemId));
  return [...lines.filter((line) => !replaced.has(line.itemId)), ...added];
}
// What the list's dates need now against the lines on it: each item to add
// (`was` null) and each line whose quantity, order-by date or events would
// change, as it would be. A line added by hand is never touched, a line the dates
// no longer need stays, and a changed line keeps its vendor and note.
export type SuggestedChange = { line: OrderLine; was: number | null };
export function suggestedChanges(lines: readonly OrderLine[], suggested: readonly OrderLine[]): SuggestedChange[] {
  const current = new Map(lines.map((line) => [line.itemId, line]));
  return suggested.flatMap((next): SuggestedChange[] => {
    const line = current.get(next.itemId);
    if (!line) return [{ line: next, was: null }];
    if (line.byHand) return [];
    // 0: its units can't be converted, so the quantity is the person's to set.
    const quantity = next.quantity || line.quantity;
    const same = quantity === line.quantity && next.orderBy === line.orderBy && next.eventTitles.join() === line.eventTitles.join();
    if (same) return [];
    return [{ was: line.quantity, line: { ...line, quantity, shortage: next.shortage, orderBy: next.orderBy,
      eventIds: next.eventIds, eventTitles: next.eventTitles } }];
  });
}
// PATCH /api/order-lists/<id>: the list's notes, edited inline.
export const orderListNotesSchema = z.object({ notes: text(2000) });

// Order list statuses: draft → submitted → approved → ordered →
// partially_received → received | cancelled. A rejected list goes back to editing.
export const orderListStatuses = ["draft", "submitted", "approved", "rejected", "ordered",
  "partially_received", "received", "cancelled"] as const;
export type OrderListStatus = (typeof orderListStatuses)[number];
// Statuses after approval, when the list's lines are fixed and orders are recorded.
export const placedListStatuses = ["approved", "ordered", "partially_received", "received", "cancelled"] as const;
export const isPlaced = (status: OrderListStatus) => (placedListStatuses as readonly string[]).includes(status);
// Only these lists can be deleted from the Purchasing tab.
export const deletableListStatuses = ["draft", "rejected", "cancelled"] as const;
export const isDeletableList = (status: OrderListStatus) =>
  (deletableListStatuses as readonly string[]).includes(status);

// The list's estimated cost: quantity × the item's unit cost per line,
// in cents. Lines whose item has no cost add nothing; null when none has one.
export function estimatedTotalCents(
  lines: Pick<OrderLine, "itemId" | "quantity">[],
  unitCosts: Map<string, number | null>,
): number | null {
  let total: number | null = null;
  for (const line of lines) {
    const cost = unitCosts.get(line.itemId);
    if (cost == null) continue;
    total = (total ?? 0) + Math.round(line.quantity * cost);
  }
  return total;
}

// One vendor's order, placed by hand on the vendor's portal and recorded here,
// then received line by line.
export const vendorOrderStatuses = ["ordered", "partially_received", "received", "cancelled"] as const;
export type VendorOrderStatus = (typeof vendorOrderStatuses)[number];
export const receiptLineSchema = z.object({
  // Purchase units that arrived in usable condition.
  quantity: z.number().finite().min(0),
  // Actual cost of one purchase unit; null when not entered.
  unitCostCents: z.number().int().min(0).nullable(),
  note: z.string(),
});
export const vendorOrderLineSchema = z.object({
  itemId: id,
  itemName: z.string(),
  purchaseUnit: z.string(),
  // From the approved list; ordered differs when the portal order changed it.
  approvedQuantity: z.number().finite().min(0),
  ordered: z.number().finite().min(0),
  received: z.number().finite().min(0),
  // Short or damaged deliveries, noted per line.
  note: z.string(),
});
export type VendorOrderLine = z.infer<typeof vendorOrderLineSchema>;
export const vendorOrderReceiptSchema = z.object({
  at: timestamp,
  by: id.nullable(),
  lines: z.array(receiptLineSchema.safeExtend({ itemId: id })),
});
export type VendorOrderReceipt = z.infer<typeof vendorOrderReceiptSchema>;
export const vendorOrderSchema = z.object({
  id,
  vendorId: id.nullable(),
  vendorName: z.string(),
  status: z.enum(vendorOrderStatuses),
  portalOrderNumber: z.string(),
  orderedOn: localDate,
  expectedDelivery: localDate,
  // Null when the user can't see costs, or none was entered.
  totalCents: z.number().int().nullable(),
  notes: z.string(),
  lines: z.array(vendorOrderLineSchema),
  receipts: z.array(vendorOrderReceiptSchema),
  createdAt: timestamp,
});
export type VendorOrder = z.infer<typeof vendorOrderSchema>;

export const orderListSchema = orderListInputSchema.safeExtend({
  id, status: z.enum(orderListStatuses),
  lines: z.array(orderLineSchema), approvalId: id.nullable(),
  orders: z.array(vendorOrderSchema).default([]),
  title: z.string().default(""),
  // List-level notes.
  notes: z.string().default(""),
  // Sum of each line's quantity × its item's unit cost. Null when the
  // user can't see internal costs, or no line has a cost.
  estTotalCents: z.number().int().nullable().default(null),
  createdBy: z.object({ id, name: z.string() }).nullable().default(null),
  createdAt: timestamp, updatedAt: timestamp,
});
export type OrderList = z.infer<typeof orderListSchema>;

// "Dec 7": month and day, without the year.
export const monthDay = (date: string) => formatBusinessDate(date).replace(/, \d{4}$/, "");
type ListDates = Pick<OrderList, "from" | "to">;
// "Dec 7 – Dec 21", or "Dec 7" for one day.
export const listDates = ({ from, to }: ListDates) => from === to ? monthDay(from) : `${monthDay(from)} – ${monthDay(to)}`;
// What a list is called wherever it is named: its title, or its dates when it
// has none ("Order List Dec 7 – Dec 21"). `dated` puts the dates beside a title,
// for a place that shows them nowhere else.
export const orderListName = (list: ListDates & Pick<OrderList, "title">, { dated = false } = {}) =>
  !list.title ? `Order List ${monthDay(list.from)} – ${monthDay(list.to)}`
    : dated ? `${list.title} (${listDates(list)})` : list.title;

// POST /api/order-lists/<id>/orders: Admin records one vendor's portal order (
// the portal order number and expected delivery date are required).
export const recordOrderInputSchema = z.object({
  vendorName: z.string().min(1),
  portalOrderNumber: text(100).min(1, "Enter the portal order number."),
  orderedOn: localDate,
  expectedDelivery: localDate,
  totalCents: z.number().int().min(0).nullable().default(null),
  notes: text(1000).default(""),
  // Changes from the approved lines: the quantity actually ordered per item.
  // Items left out are ordered as approved; 0 drops the item.
  lines: z.array(z.object({ itemId: id, ordered: z.number().finite().min(0).max(1_000_000) }))
    .max(500).default([]),
}).refine((value) => value.expectedDelivery >= value.orderedOn,
  { message: "Expected delivery must be on or after the order date.", path: ["expectedDelivery"] });
export type RecordOrderInput = z.input<typeof recordOrderInputSchema>;

// POST /api/order-lists/<id>/orders/<orderId>/receive: one delivery.
export const receiveInputSchema = z.object({
  lines: z.array(z.object({
    itemId: id,
    quantity: z.number().finite().min(0).max(1_000_000),
    unitCostCents: z.number().int().min(0).nullable().default(null),
    note: text(500).default(""),
  })).min(1).max(500),
  // Nothing more is coming: close the order even if lines are short.
  complete: z.boolean().default(false),
});
export type ReceiveInput = z.input<typeof receiveInputSchema>;

const tidy = (value: number) => Math.round(value * 10_000) / 10_000;

// What is still to arrive on a line, in purchase units.
export const outstanding = (line: Pick<VendorOrderLine, "ordered" | "received">) =>
  Math.max(0, tidy(line.ordered - line.received));

// Adds one delivery to the order's lines and works out its status:
// received once every line has arrived in full, or when the user says nothing more
// is coming; otherwise partially received.
export function applyReceipt(
  lines: VendorOrderLine[],
  receipt: { itemId: string; quantity: number; note: string }[],
  complete: boolean,
): { lines: VendorOrderLine[]; status: VendorOrderStatus } {
  const byItem = new Map(receipt.map((row) => [row.itemId, row]));
  const next = lines.map((line) => {
    const row = byItem.get(line.itemId);
    if (!row) return line;
    return { ...line, received: tidy(line.received + row.quantity),
      note: row.note ? (line.note ? `${line.note}\n${row.note}` : row.note) : line.note };
  });
  const done = complete || next.every((line) => outstanding(line) === 0);
  return { lines: next, status: done ? "received" : "partially_received" };
}

// The list's status follows its vendor orders: ordered until something arrives,
// then partially received until every vendor's order has been received or
// cancelled. Vendors not ordered yet keep the list from being received.
export function listStatusFromOrders(
  vendors: string[],
  orders: Pick<VendorOrder, "vendorName" | "status">[],
): OrderListStatus {
  const active = orders.filter((order) => order.status !== "cancelled");
  if (!active.length)
    return orders.length && vendors.every((vendor) => orders.some((order) => order.vendorName === vendor))
      ? "cancelled" : "approved";
  const covered = vendors.every((vendor) => orders.some((order) => order.vendorName === vendor));
  if (covered && active.every((order) => order.status === "received")) return "received";
  if (active.some((order) => order.status !== "ordered")) return "partially_received";
  return "ordered";
}

// The vendor group of items nobody named a vendor for.
export const unassignedVendor = "Unassigned vendor";
// Vendors the list orders from: the groups of lines with something to buy.
export const listVendors = (lines: Pick<OrderLine, "vendorName" | "quantity">[]) =>
  [...new Set(lines.filter((line) => line.quantity > 0).map((line) => line.vendorName))].sort();

export type OrderCandidate = {
  itemId: string; itemName: string; unit: Unit; purchaseUnit: Unit;
  packCount: number | null; eachSize: { quantity: number; unit: Unit } | null;
  vendorId: string | null; vendorName: string; orderingInstructions: string;
  onHand: number; parLevel: number | null;
  shortages: { eventId: string; eventTitle: string; quantity: number; orderBy: string | null }[];
};

// Event shortages and the par gap describe the same demand; use the larger gap,
// then convert once and round to whole purchase units. With atPar (the Order
// tab), an item exactly at its par level is ordered too: one purchase
// unit. An item with a quantity of its own in `quantities` is ordered in that
// quantity, and is added by hand when nothing needs it.
export function suggestOrderLines(candidates: OrderCandidate[], { atPar = false, quantities = {} }: { atPar?: boolean; quantities?: OrderQuantities } = {}): OrderLine[] {
  return candidates.flatMap((item) => {
    const shortage = item.shortages.reduce((sum, row) => sum + row.quantity, 0);
    const gap = Math.max(shortage, Math.max(0, (item.parLevel ?? 0) - item.onHand));
    const restock = gap <= 0 && atPar && item.parLevel !== null && item.parLevel > 0 && item.onHand <= item.parLevel;
    const needed = gap > 0 || restock;
    const chosen: number | undefined = quantities[item.itemId];
    if (!needed && chosen === undefined) return [];
    const purchased = chosen !== undefined ? { ok: true as const, value: chosen } : restock ? { ok: true as const, value: 1 } : orderQuantity(gap, item.unit, item.purchaseUnit, {
      packCount: item.packCount, eachSize: item.eachSize,
    });
    return [{ itemId: item.itemId, itemName: item.itemName, vendorId: item.vendorId,
      vendorName: item.vendorName || unassignedVendor,
      orderingInstructions: item.orderingInstructions,
      quantity: purchased.ok ? purchased.value : 0, purchaseUnit: item.purchaseUnit,
      shortage: gap,
      orderBy: item.shortages.map((row) => row.orderBy).filter((value): value is string => !!value).sort()[0] ?? null,
      eventIds: [...new Set(item.shortages.map((row) => row.eventId))],
      eventTitles: [...new Set(item.shortages.map((row) => row.eventTitle))],
      note: purchased.ok ? "" : "Set purchase quantity: stock and purchase units cannot be converted.",
      ...(!needed && { byHand: true }) }];
  });
}
