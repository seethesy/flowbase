import { and, asc, count, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { LIST_PAGE } from "../../../shared/list-pages";
import {
  OPEN_ORDERS_SHOWN,
  closedOrderStatuses,
  isOpenOrder,
  trackingUrl,
  type MarketingOrder,
  type MarketingOrderStatus,
  type OpenOrders,
  type marketingOrderInputSchema,
} from "../../../shared/marketing-orders";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, marketingOrders, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can } from "../../policy";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { findOpenableEvent, opensForActor } from "../events/events";
import type { z } from "zod";

// Marketing › Orders: UPS orders typed by hand. marketing.read reads
// them; marketing.write adds, edits, archives and changes any status; the
// person named as Pickup by may mark an order Picked up (from the notification
// or the tab) without marketing.write, and is told when the order is ready
// (the notification type pickup_ready).

type Row = typeof marketingOrders.$inferSelect;
type Input = z.output<typeof marketingOrderInputSchema>;

const snapshot = (row: Row) => ({
  title: row.title, placed: row.placed, placedOn: row.placedOn, orderedFrom: row.orderedFrom, trackingNumber: row.trackingNumber,
  status: row.status, pickupById: row.pickupById, pickupDate: row.pickupDate, eventId: row.eventId, costCents: row.costCents, notes: row.notes,
});

// The day an order is listed by: the day it was placed, or the day it was added.
const listedDay = sql<string>`to_char(coalesce(${marketingOrders.placedOn}, ${marketingOrders.createdAt}::date), 'YYYY-MM-DD')`;

// Orders with the names of the person picking up and of the event, which only
// someone who may open the event gets. Every answer with an order is built from it.
const orderRows = (db: DbLike, actor: Actor) =>
  db
    .select({ order: marketingOrders, day: listedDay, pickupByName: users.name, eventTitle: events.title })
    .from(marketingOrders)
    .leftJoin(users, eq(users.id, marketingOrders.pickupById))
    .leftJoin(events, and(eq(events.id, marketingOrders.eventId), opensForActor(actor)));
type OrderRow = Awaited<ReturnType<typeof orderRows>>[number];

const toOrder = (actor: Actor, { order: row, pickupByName, eventTitle }: OrderRow): MarketingOrder => ({
  id: row.id,
  title: row.title,
  placed: row.placed,
  placedOn: row.placedOn,
  orderedFrom: row.orderedFrom,
  trackingNumber: row.trackingNumber,
  trackingUrl: trackingUrl(row.trackingNumber),
  status: row.status,
  pickupBy: row.pickupById ? { id: row.pickupById, name: pickupByName ?? "" } : null,
  pickupDate: row.pickupDate,
  event: row.eventId ? { id: row.eventId, title: eventTitle } : null,
  costCents: row.costCents,
  notes: row.notes,
  canEdit: can(actor, "marketing.write"),
  canMarkPickedUp: can(actor, "marketing.write") || row.pickupById === actor.userId,
  archivedAt: row.archivedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

// A page of the orders, open ones first (not Picked up or Canceled), then by the
// date placed (the newest first), then the newest added. One event's orders are
// for the people who may open the event (404).
export async function listMarketingOrders(
  db: Db,
  actor: Actor,
  filter: { archived?: boolean; statuses?: MarketingOrderStatus[]; pickupById?: string; eventId?: string } = {},
  request: PageRequest = {},
): Promise<Page<MarketingOrder>> {
  if (filter.eventId) await findOpenableEvent(db, actor, filter.eventId);
  const list = keyset<OrderRow>([
    {
      column: sql`case when ${inArray(marketingOrders.status, [...closedOrderStatuses])} then 1 else 0 end`,
      type: "number", of: ({ order }) => (isOpenOrder(order.status) ? 0 : 1),
    },
    { column: listedDay, type: "text", desc: true, of: ({ day }) => day },
    { column: marketingOrders.createdAt, type: "timestamp", desc: true, of: ({ order }) => order.createdAt },
    { column: marketingOrders.id, type: "uuid", of: ({ order }) => order.id },
  ], request, LIST_PAGE.marketingOrders);
  const rows = await orderRows(db, actor)
    .where(
      and(
        filter.archived ? isNotNull(marketingOrders.archivedAt) : isNull(marketingOrders.archivedAt),
        filter.statuses?.length ? inArray(marketingOrders.status, filter.statuses) : undefined,
        filter.pickupById ? eq(marketingOrders.pickupById, filter.pickupById) : undefined,
        filter.eventId ? eq(marketingOrders.eventId, filter.eventId) : undefined,
        list.where,
      ),
    )
    .orderBy(...list.orderBy)
    .limit(list.limit);
  return list.page(rows, (kept) => kept.map((row) => toOrder(actor, row)));
}

// Marketing › Overview's Open Orders card: how many are open, and the few to pick
// up soonest, those without a pickup date last, the one added first among equals.
export async function listOpenOrders(db: Db, actor: Actor): Promise<OpenOrders> {
  const open = and(isNull(marketingOrders.archivedAt), notInArray(marketingOrders.status, [...closedOrderStatuses]));
  const [[counted], rows] = await Promise.all([
    db.select({ orders: count() }).from(marketingOrders).where(open),
    orderRows(db, actor).where(open)
      .orderBy(sql`${marketingOrders.pickupDate} asc nulls last`, asc(marketingOrders.createdAt), asc(marketingOrders.id))
      .limit(OPEN_ORDERS_SHOWN),
  ]);
  return { count: counted.orders, orders: rows.map((row) => toOrder(actor, row)) };
}

async function findOrder(db: DbLike, id: string, archived = false) {
  const [row] = await db
    .select()
    .from(marketingOrders)
    .where(and(eq(marketingOrders.id, id), archived ? isNotNull(marketingOrders.archivedAt) : isNull(marketingOrders.archivedAt)))
    .for("update");
  if (!row) throw notFound("Order");
  return row;
}

export async function getMarketingOrder(db: Db, actor: Actor, id: string): Promise<MarketingOrder> {
  const [row] = await orderRows(db, actor).where(eq(marketingOrders.id, id));
  if (!row) throw notFound("Order");
  return toOrder(actor, row);
}

// The person picking up must be active staff with an account; an event that is new
// to the order one the person can open (`before` is the order as it was, whose
// event stays as it is). Placed on implies Placed; a status past Not placed too.
async function checkInput(tx: DbLike, actor: Actor, input: Input, before?: Row): Promise<Input> {
  if (input.pickupById) {
    const [person] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, input.pickupById), eq(users.status, "active"), eq(users.hasAccount, true), isNull(users.archivedAt)));
    if (!person) throw new ApiError(400, "INVALID_REQUEST", "Pick an active staff member with an account.");
  }
  if (input.eventId && input.eventId !== before?.eventId) await findOpenableEvent(tx, actor, input.eventId);
  const placed = input.placed || input.placedOn !== null || input.status !== "not_placed";
  return { ...input, placed, trackingNumber: input.trackingNumber.trim() };
}

// Tells the person named as Pickup by that the order is ready, inside the saving
// transaction.
async function notifyReady(tx: DbLike, actor: Actor, row: Row) {
  if (!row.pickupById) return;
  const from = row.orderedFrom ? ` from ${row.orderedFrom}` : "";
  await emitDomainEvent(tx, {
    name: "marketing.pickup_ready",
    entityId: row.id,
    data: {
      recipientIds: [row.pickupById],
      title: `Ready for pickup${from}: ${row.title}`,
      body: [row.pickupDate ? `Pickup ${row.pickupDate}.` : "", row.trackingNumber ? `Tracking ${row.trackingNumber}.` : ""].filter(Boolean).join(" "),
      link: `/marketing/orders?order=${row.id}`,
      actorId: actor.userId,
    },
  });
}

export async function createMarketingOrder(db: Db, actor: Actor, input: Input): Promise<MarketingOrder> {
  const id = await db.transaction(async (tx) => {
    const checked = await checkInput(tx, actor, input);
    const [row] = await tx
      .insert(marketingOrders)
      .values({ ...checked, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "marketing_order", entityId: row.id, action: "create", before: null, after: snapshot(row) });
    if (row.status === "ready") await notifyReady(tx, actor, row);
    return row.id;
  });
  return getMarketingOrder(db, actor, id);
}

export async function updateMarketingOrder(db: Db, actor: Actor, id: string, input: Input): Promise<MarketingOrder> {
  await db.transaction(async (tx) => {
    const before = await findOrder(tx, id);
    const checked = await checkInput(tx, actor, input, before);
    const [row] = await tx
      .update(marketingOrders)
      .set({ ...checked, updatedBy: actor.userId })
      .where(eq(marketingOrders.id, id))
      .returning();
    await writeAudit(tx, actor, { entityType: "marketing_order", entityId: id, action: "update", before: snapshot(before), after: snapshot(row) });
    if (row.status === "ready" && (before.status !== "ready" || row.pickupById !== before.pickupById)) await notifyReady(tx, actor, row);
  });
  return getMarketingOrder(db, actor, id);
}

// The status chip: marketing.write picks any status; the person named as
// Pickup by may only mark it Picked up.
export async function changeMarketingOrderStatus(db: Db, actor: Actor, id: string, status: MarketingOrderStatus): Promise<MarketingOrder> {
  await db.transaction(async (tx) => {
    const before = await findOrder(tx, id);
    if (!can(actor, "marketing.write") && !(before.pickupById === actor.userId && status === "picked_up")) throw forbidden();
    if (before.status === status) return;
    const [row] = await tx
      .update(marketingOrders)
      .set({ status, placed: before.placed || status !== "not_placed", updatedBy: actor.userId })
      .where(eq(marketingOrders.id, id))
      .returning();
    await writeAudit(tx, actor, { entityType: "marketing_order", entityId: id, action: "update", before: snapshot(before), after: snapshot(row) });
    if (status === "ready") await notifyReady(tx, actor, row);
  });
  return getMarketingOrder(db, actor, id);
}

// Remove (and Undo): the order is archived, never deleted.
export async function setMarketingOrderArchived(db: Db, actor: Actor, id: string, archived: boolean): Promise<MarketingOrder> {
  await db.transaction(async (tx) => {
    const before = await findOrder(tx, id, !archived);
    await tx
      .update(marketingOrders)
      .set({ archivedAt: archived ? new Date() : null, updatedBy: actor.userId })
      .where(eq(marketingOrders.id, id));
    await writeAudit(tx, actor, {
      entityType: "marketing_order", entityId: id, action: archived ? "archive" : "restore", before: snapshot(before), after: snapshot(before),
    });
  });
  return getMarketingOrder(db, actor, id);
}
