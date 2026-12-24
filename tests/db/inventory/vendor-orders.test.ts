import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs } from "../../../worker/jobs/queue";
import { recomputeItem, requestRecompute } from "../../../worker/records/inventory/allocations";
import type { RunWithDb } from "../../../worker/hono";
import { insertItems } from "../../fixtures/inventory-tables";

// Ordering record and receiving.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c8700000-0000-4000-8000-000000000001",
  lead: "c8700000-0000-4000-8000-000000000002",
};
const as = (who: keyof typeof people) => {
  const role = who === "admin" ? "admin" as const : "kitchen_lead" as const;
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role }) });
  return async (method: string, path: string, body?: unknown) => {
    const response = await app.request(path, {
      method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
    return { status: response.status, body: await response.json() };
  };
};
const admin = as("admin");
const lead = as("lead");
const sectionName = "walk-in";
const directoryVendors = ["Synthetic Harbor Wine", "Synthetic Valley Cellars"];
const tables = sql`truncate table marketing_orders, vendor_orders, order_lists, approval_requests, audit_log, jobs, consumable_allocations, event_requirements, event_bar_tiers, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, clients, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_rental_details, inventory_service_details, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(Object.entries(people).map(([name, id]) => ({
    id, email: `${name}@vendor-orders.example`, name,
    role: name === "admin" ? "admin" as const : "kitchen_lead" as const, status: "active" as const, mobile: "555-0100",
  }))).onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.vendors).where(inArray(schema.vendors.name, directoryVendors));
  await db.delete(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  await db.delete(schema.users).where(sql`${schema.users.id} in (${sql.join(Object.values(people).map((id) => sql`${id}`), sql`, `)})`);
  await client.end();
});

// A case of 12 wine bottles at $120, stored in the walk-in, and an approved list
// ordering 3 cases of it from "Wine vendor".
async function approvedList() {
  let [section] = await db.select().from(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  section ??= (await db.insert(schema.inventoryLocations).values({ name: sectionName, kind: "location" }).returning())[0];
  const [item] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Pinot Grigio", unit: "each" });
  await db.insert(schema.inventoryConsumableDetails).values({ itemId: item.id, purchaseUnit: "case", packCount: 12,
    unitCostCents: 12000, storageSectionId: section.id });
  return { listId: await approve(item.id), itemId: item.id, sectionId: section.id };
}
async function approve(itemId: string, vendor: { id: string | null; name: string } = { id: null, name: "Wine vendor" }) {
  const line = { itemId, itemName: "Pinot Grigio", vendorId: vendor.id, vendorName: vendor.name,
    orderingInstructions: "", quantity: 3, purchaseUnit: "case", shortage: 36, orderBy: null,
    eventIds: [], eventTitles: [], note: "" };
  const created = await lead("POST", "/api/order-lists", { from: "2026-11-01", to: "2026-11-30" });
  await lead("PUT", `/api/order-lists/${created.body.id}`, { lines: [line] });
  const submitted = await lead("POST", `/api/order-lists/${created.body.id}/submit`);
  expect((await admin("POST", `/api/approvals/${submitted.body.approvalId}/approve`, {})).status).toBe(200);
  return created.body.id as string;
}
const order = { vendorName: "Wine vendor", portalOrderNumber: "WV-4471", orderedOn: "2026-11-03",
  expectedDelivery: "2026-11-10", totalCents: 36000 };
const stockOf = async (itemId: string) =>
  Number((await db.select({ total: sql<string>`coalesce(sum(${schema.inventoryStock.quantity}), 0)` })
    .from(schema.inventoryStock).where(eq(schema.inventoryStock.itemId, itemId)))[0].total);

it("records a portal order only for Admin, with the order number and expected delivery", async () => {
  const { listId } = await approvedList();
  expect((await lead("POST", `/api/order-lists/${listId}/orders`, order)).status).toBe(403);
  expect((await admin("POST", `/api/order-lists/${listId}/orders`, { ...order, portalOrderNumber: "" })).status).toBe(400);
  expect((await admin("POST", `/api/order-lists/${listId}/orders`, { ...order, expectedDelivery: undefined })).status).toBe(400);
  const recorded = await admin("POST", `/api/order-lists/${listId}/orders`, order);
  expect(recorded.status).toBe(201);
  expect(recorded.body.status).toBe("ordered");
  expect(recorded.body.orders).toMatchObject([{ portalOrderNumber: "WV-4471", status: "ordered",
    expectedDelivery: "2026-11-10", totalCents: 36000, lines: [{ ordered: 3, approvedQuantity: 3, received: 0 }] }]);
  // One order per vendor, and the list's lines are fixed once it is ordered.
  expect((await admin("POST", `/api/order-lists/${listId}/orders`, order)).status).toBe(409);
  expect((await lead("PUT", `/api/order-lists/${listId}`, { lines: [] })).status).toBe(409);
});

it("records changes from the approved lines", async () => {
  const { listId, itemId } = await approvedList();
  const recorded = await admin("POST", `/api/order-lists/${listId}/orders`, { ...order, notes: "Portal capped at 2",
    lines: [{ itemId, ordered: 2 }] });
  expect(recorded.body.orders[0]).toMatchObject({ notes: "Portal capped at 2", lines: [{ approvedQuantity: 3, ordered: 2 }] });
});

it("counts ordered quantities as on order in projected stock from the expected delivery date", async () => {
  const { listId, itemId } = await approvedList();
  const [clientRow] = await db.insert(schema.clients).values({ name: "Gala client", kind: "organization" }).returning();
  const event = async (title: string, startsAt: string, bookedAt: string) => (await db.insert(schema.events).values({
    clientId: clientRow.id, title, startsAt: new Date(startsAt), status: "preparation", bookedAt: new Date(bookedAt),
  }).returning())[0];
  const early = await event("Before delivery", "2026-11-08T23:00:00.000Z", "2026-10-01T12:00:00.000Z");
  const late = await event("After delivery", "2026-11-14T23:00:00.000Z", "2026-10-02T12:00:00.000Z");
  await db.insert(schema.eventRequirements).values([early, late].map((row) => ({ eventId: row.id, itemId, quantity: 24 })));
  const shortages = async () => {
    await db.transaction((tx) => recomputeItem(tx, itemId));
    const rows = await db.select().from(schema.consumableAllocations).where(eq(schema.consumableAllocations.itemId, itemId));
    return Object.fromEntries(rows.map((row) => [row.eventId === early.id ? "early" : "late", row.shortage]));
  };
  expect(await shortages()).toEqual({ early: 24, late: 24 });
  await admin("POST", `/api/order-lists/${listId}/orders`, order);
  // 3 cases = 36 bottles due Nov 10: too late for Nov 8, in time for Nov 14.
  expect(await shortages()).toEqual({ early: 24, late: 0 });
  const recompute = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "allocation.recompute"));
  expect(recompute.length).toBeGreaterThan(0);
});

it("receives 2 of 3 cases into storage as a partial delivery with the actual cost", async () => {
  const { listId, itemId, sectionId } = await approvedList();
  const recorded = await admin("POST", `/api/order-lists/${listId}/orders`, order);
  const orderId = recorded.body.orders[0].id as string;
  const received = await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/receive`, {
    lines: [{ itemId, quantity: 2, unitCostCents: 12600, note: "1 case short" }],
  });
  expect(received.status).toBe(200);
  expect(received.body.status).toBe("partially_received");
  expect(received.body.orders[0]).toMatchObject({ status: "partially_received",
    lines: [{ received: 2, note: "1 case short" }] });
  expect(await stockOf(itemId)).toBe(24);
  const [movement] = await db.select().from(schema.stockMovements).where(eq(schema.stockMovements.itemId, itemId));
  expect(movement).toMatchObject({ type: "receive", quantity: 24, sectionId, linkType: "order", linkId: orderId });
  const [detail] = await db.select().from(schema.inventoryConsumableDetails).where(eq(schema.inventoryConsumableDetails.itemId, itemId));
  expect(detail.unitCostCents).toBe(12600);
  expect(await db.select().from(schema.inventoryCostHistory).where(eq(schema.inventoryCostHistory.itemId, itemId)))
    .toMatchObject([{ previousCents: 12000, unitCostCents: 12600, source: "receiving" }]);

  const rest = await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/receive`, {
    lines: [{ itemId, quantity: 1 }],
  });
  expect(rest.body.status).toBe("received");
  expect(rest.body.orders[0].receipts).toHaveLength(2);
  expect(await stockOf(itemId)).toBe(36);
  // The same cost again isn't a change.
  expect(await db.select().from(schema.inventoryCostHistory).where(eq(schema.inventoryCostHistory.itemId, itemId))).toHaveLength(1);
  const [done] = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:order.received"));
  expect(done).toBeTruthy();
  expect((await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/receive`, { lines: [{ itemId, quantity: 1 }] })).status).toBe(409);
});

// What a received line adds to the item's cost history.
const pricesOf = (itemId: string) => db.select().from(schema.inventoryCostHistory)
  .where(eq(schema.inventoryCostHistory.itemId, itemId)).orderBy(asc(schema.inventoryCostHistory.createdAt));
const costEvents = () => db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:inventory_item.cost_changed"));
const directoryVendor = async (name: string) => {
  const [found] = await db.select().from(schema.vendors).where(eq(schema.vendors.name, name));
  return found ?? (await db.insert(schema.vendors).values({ name, type: "beverage_distributor" }).returning())[0];
};
// Orders 3 cases of the item from the vendor and receives them at the cost.
async function receiveFrom(itemId: string, vendor: { id: string | null; name: string }, unitCostCents: number | null, quantity = 3) {
  const listId = await approve(itemId, vendor);
  const recorded = await admin("POST", `/api/order-lists/${listId}/orders`, { ...order, vendorName: vendor.name });
  const received = await lead("POST", `/api/order-lists/${listId}/orders/${recorded.body.orders[0].id}/receive`, {
    lines: [{ itemId, quantity, unitCostCents }], complete: true });
  expect(received.status).toBe(200);
}

it("records the order's vendor, the pack and the date with a received price", async () => {
  const { itemId } = await approvedList();
  const harbor = await directoryVendor(directoryVendors[0]);
  await db.update(schema.inventoryConsumableDetails).set({ eachSizeQuantity: 750, eachSizeUnit: "ml" })
    .where(eq(schema.inventoryConsumableDetails.itemId, itemId));
  await receiveFrom(itemId, harbor, 12600);
  const [price, ...rest] = await pricesOf(itemId);
  expect(rest).toEqual([]);
  expect(price).toMatchObject({ source: "receiving", previousCents: 12000, unitCostCents: 12600,
    vendorId: harbor.id, vendorName: directoryVendors[0],
    purchaseUnit: "case", packCount: 12, eachSizeQuantity: 750, eachSizeUnit: "ml" });
  expect(Date.now() - price.createdAt.getTime()).toBeLessThan(60_000);
  // A delivery with no cost entered adds no price.
  await receiveFrom(itemId, harbor, null);
  expect(await pricesOf(itemId)).toHaveLength(1);
});

it("keeps a second vendor's first price at the same cost, and not the same price again", async () => {
  const { itemId } = await approvedList();
  const [harbor, valley] = [await directoryVendor(directoryVendors[0]), await directoryVendor(directoryVendors[1])];
  await receiveFrom(itemId, harbor, 12600);
  await receiveFrom(itemId, harbor, 12600);
  expect(await pricesOf(itemId)).toHaveLength(1);
  await receiveFrom(itemId, valley, 12600);
  await receiveFrom(itemId, valley, 12600);
  expect((await pricesOf(itemId)).map((price) => [price.vendorName, price.previousCents, price.unitCostCents])).toEqual([
    [directoryVendors[0], 12000, 12600],
    [directoryVendors[1], 12600, 12600],
  ]);
  // Recipes cost the same from either vendor, so only the first price recosts them.
  expect(await costEvents()).toHaveLength(1);
});

it("records a received price that was typed by hand first, once", async () => {
  const { itemId } = await approvedList();
  const harbor = await directoryVendor(directoryVendors[0]);
  await db.update(schema.inventoryConsumableDetails).set({ unitCostCents: 12600 }).where(eq(schema.inventoryConsumableDetails.itemId, itemId));
  await db.insert(schema.inventoryCostHistory).values({ itemId, previousCents: 12000, unitCostCents: 12600, source: "manual",
    vendorId: harbor.id, vendorName: harbor.name, purchaseUnit: "case", packCount: 12, createdAt: new Date("2026-01-05T15:00:00Z") });
  await receiveFrom(itemId, harbor, 12600);
  await receiveFrom(itemId, harbor, 12600);
  expect((await pricesOf(itemId)).map((price) => [price.source, price.unitCostCents])).toEqual([["manual", 12600], ["receiving", 12600]]);
  // The item cost that already, so no recipe is worked out again.
  expect(await costEvents()).toHaveLength(0);
});

it("keeps the same cost from the same vendor when it buys another pack", async () => {
  const { itemId } = await approvedList();
  const harbor = await directoryVendor(directoryVendors[0]);
  await receiveFrom(itemId, harbor, 12600);
  await db.update(schema.inventoryConsumableDetails).set({ packCount: 15 })
    .where(eq(schema.inventoryConsumableDetails.itemId, itemId));
  await receiveFrom(itemId, harbor, 12600);
  expect((await pricesOf(itemId)).map((price) => price.packCount)).toEqual([12, 15]);
});

it("records a vendor known only by name, and none for items ordered without one", async () => {
  const { itemId } = await approvedList();
  await receiveFrom(itemId, { id: null, name: "Wine vendor" }, 12600);
  await receiveFrom(itemId, { id: null, name: "Unassigned vendor" }, 12600);
  expect((await pricesOf(itemId)).map((price) => [price.vendorId, price.vendorName])).toEqual([[null, "Wine vendor"], [null, null]]);
});

it("closes a short order when nothing more is coming, and stops counting it as on order", async () => {
  const { listId, itemId } = await approvedList();
  const orderId = (await admin("POST", `/api/order-lists/${listId}/orders`, order)).body.orders[0].id;
  const closed = await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/receive`, {
    lines: [{ itemId, quantity: 2, note: "Last case back-ordered" }], complete: true,
  });
  expect(closed.body.orders[0].status).toBe("received");
  const open = await db.select().from(schema.vendorOrders)
    .where(and(eq(schema.vendorOrders.id, orderId), eq(schema.vendorOrders.status, "ordered")));
  expect(open).toEqual([]);
});

it("refuses to receive an item with no storage section, leaving stock and the order unchanged", async () => {
  const { listId, itemId } = await approvedList();
  await db.update(schema.inventoryConsumableDetails).set({ storageSectionId: null })
    .where(eq(schema.inventoryConsumableDetails.itemId, itemId));
  const orderId = (await admin("POST", `/api/order-lists/${listId}/orders`, order)).body.orders[0].id;
  const refused = await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/receive`, { lines: [{ itemId, quantity: 1 }] });
  expect(refused.status).toBe(409);
  expect(await stockOf(itemId)).toBe(0);
  const [row] = await db.select().from(schema.vendorOrders).where(eq(schema.vendorOrders.id, orderId));
  expect(row.status).toBe("ordered");
});

it("cancels an order nothing has arrived for, and the list when every vendor's order is cancelled", async () => {
  const { listId } = await approvedList();
  const orderId = (await admin("POST", `/api/order-lists/${listId}/orders`, order)).body.orders[0].id;
  expect((await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/cancel`)).status).toBe(403);
  const cancelled = await admin("POST", `/api/order-lists/${listId}/orders/${orderId}/cancel`);
  expect(cancelled.body.orders[0].status).toBe("cancelled");
  expect(cancelled.body.status).toBe("cancelled");
});

// Orders on the way in projected stock. Order changes queue the recompute
// in their own transaction (worker/records/inventory/vendor-orders.ts); these run the queued
// jobs the way the cron does and read what the allocation says.
const drain = async () => {
  const registry = createJobRegistry({ emailProvider: () => undefined });
  for (let i = 0; i < 20; i += 1)
    if (!(await runDueJobs(db, registry, { maxAttempts: 1 })).claimed) return;
};
async function needing(itemId: string, quantity: number, startsAt: string) {
  const [clientRow] = await db.insert(schema.clients).values({ name: "Delivery client", kind: "organization" }).returning();
  const [event] = await db.insert(schema.events).values({ clientId: clientRow.id, title: "Needs the wine", startsAt: new Date(startsAt),
    status: "preparation", bookedAt: new Date("2026-10-02T12:00:00.000Z") }).returning();
  await db.insert(schema.eventRequirements).values({ eventId: event.id, itemId, quantity });
  await db.transaction((tx) => requestRecompute(tx, itemId));
  return event.id;
}
const shortageOf = async (eventId: string, itemId: string) => {
  await drain();
  const [row] = await db.select().from(schema.consumableAllocations).where(and(
    eq(schema.consumableAllocations.eventId, eventId), eq(schema.consumableAllocations.itemId, itemId),
    isNull(schema.consumableAllocations.archivedAt)));
  return row?.shortage;
};

it("counts an order due by the event date, and stops counting it when it is cancelled", async () => {
  const { listId, itemId } = await approvedList();
  // 3 cases = 36 bottles due Nov 10; the event is on Nov 14 and needs all 36.
  const eventId = await needing(itemId, 36, "2026-11-14T23:00:00.000Z");
  expect(await shortageOf(eventId, itemId)).toBe(36);
  const orderId = (await admin("POST", `/api/order-lists/${listId}/orders`, order)).body.orders[0].id;
  expect(await shortageOf(eventId, itemId)).toBe(0);
  expect((await admin("POST", `/api/order-lists/${listId}/orders/${orderId}/cancel`)).status).toBe(200);
  expect(await shortageOf(eventId, itemId)).toBe(36);
});

it("does not count an order due after the event, and counts the stock once it is received", async () => {
  const { listId, itemId } = await approvedList();
  const eventId = await needing(itemId, 24, "2026-11-08T23:00:00.000Z");
  const orderId = (await admin("POST", `/api/order-lists/${listId}/orders`, order)).body.orders[0].id;
  // Due Nov 10, after the Nov 8 event.
  expect(await shortageOf(eventId, itemId)).toBe(24);
  const received = await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/receive`, { lines: [{ itemId, quantity: 3 }] });
  expect(received.status).toBe(200);
  expect(await shortageOf(eventId, itemId)).toBe(0);
});

it("recomputes when an order is closed short, since what never arrived is no longer on order", async () => {
  const { listId, itemId } = await approvedList();
  const eventId = await needing(itemId, 36, "2026-11-14T23:00:00.000Z");
  const orderId = (await admin("POST", `/api/order-lists/${listId}/orders`, order)).body.orders[0].id;
  expect(await shortageOf(eventId, itemId)).toBe(0);
  await lead("POST", `/api/order-lists/${listId}/orders/${orderId}/receive`, {
    lines: [{ itemId, quantity: 2, note: "Last case back-ordered" }], complete: true });
  // 24 bottles arrived and nothing more is coming.
  expect(await shortageOf(eventId, itemId)).toBe(12);
});
