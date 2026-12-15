import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { LinkedInventory } from "../../../shared/linked-inventory";
import { insertItems } from "../../fixtures/inventory-tables";

// An event's linked inventory items (a hidden field) against
// Postgres: read with the event, replaced as a whole, validated, permissions
// and rental costs. Synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c5120000-0000-4000-8000-0000000000a1",
  sales: "c5120000-0000-4000-8000-0000000000a2",
  staff: "c5120000-0000-4000-8000-0000000000a3",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["sales", "salesperson", "full_time"],
  ["staff", "staff", "full_time"],
];
const as = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role, employmentType }) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = as("admin");
const sales = as("sales");
const staff = as("staff");
const tables = sql`truncate table marketing_orders, event_inventory_links, jobs, audit_log, event_salespeople, events, clients, inventory_rental_details, master_inventory_items cascade`;

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
let clientId = "";
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(directory.map(([name, role]) => ({
    id: people[name], email: `${name}@linked.example`, name, role, status: "active" as const, mobile: "555-0100",
  }))).onConflictDoNothing({ target: schema.users.id });
  [{ id: clientId }] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

async function rental(name: string, priceCents: number | null, internalCostCents: number | null = null) {
  const [item] = await insertItems(db, { kind: "rental", subtype: "equipment", name });
  await db.insert(schema.inventoryRentalDetails).values({ itemId: item.id, priceCents, internalCostCents });
  return item;
}
async function newEvent() {
  const event = await admin.send<FlowEvent>("POST", "/api/events", {
    title: "Synthetic gala", clientId, date: "2026-12-12", startTime: "17:00", endTime: "22:00", guestCount: 120,
  }, 201);
  // The staff member leads production, so they can open it.
  await db.update(schema.events).set({ productionLeadId: people.staff, assignedSalespersonId: people.sales }).where(eq(schema.events.id, event.id));
  return event;
}
const path = (eventId: string) => `/api/events/${eventId}/linked-inventory`;

describe("linked inventory items", () => {
  it("saves two items and reads them back in order, with the event and on its History", async () => {
    const chafing = await rental("Synthetic chafing dish", 2000, 900);
    const lamp = await rental("Synthetic heat lamp", 3500);
    const event = await newEvent();
    const saved = await sales.send<LinkedInventory>("PUT", path(event.id), { lines: [
      { itemId: lamp.id, quantity: 2, unitPriceCents: 3000, note: "By the buffet" },
      { itemId: chafing.id, quantity: 1 },
    ] });
    expect(saved.lines.map((line) => [line.name, line.quantity, line.unitPriceCents, line.effectivePriceCents, line.source, line.note]))
      .toEqual([
        ["Synthetic heat lamp", 2, 3000, 3000, "manual", "By the buffet"],
        ["Synthetic chafing dish", 1, null, 2000, "manual", ""],
      ]);
    const detail = await admin.send<FlowEvent>("GET", `/api/events/${event.id}`);
    expect(detail.linkedInventory?.map((line) => line.itemId)).toEqual([lamp.id, chafing.id]);
    const history = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityType, "event"), eq(schema.auditLog.entityId, event.id)));
    expect(history.some((row) => JSON.stringify(row.changes).includes("Synthetic heat lamp × 2"))).toBe(true);
    // Replacing the list as a whole drops what isn't sent.
    const replaced = await admin.send<LinkedInventory>("PUT", path(event.id), { lines: [{ itemId: chafing.id, quantity: 4 }] });
    expect(replaced.lines.map((line) => [line.itemId, line.quantity])).toEqual([[chafing.id, 4]]);
  });

  it("refuses the same item twice, a quantity of 0 and an archived item with 400", async () => {
    const chafing = await rental("Synthetic chafing dish", 2000);
    const old = await rental("Synthetic old urn", 500);
    await db.update(schema.masterInventoryItems).set({ archivedAt: new Date() }).where(eq(schema.masterInventoryItems.id, old.id));
    const event = await newEvent();
    const refused = async (lines: unknown[], message: string) => {
      const response = await admin.call("PUT", path(event.id), { lines });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { message: string } }).error.message).toBe(message);
    };
    await refused([{ itemId: chafing.id, quantity: 1 }, { itemId: chafing.id, quantity: 2 }], "List each item once.");
    await refused([{ itemId: chafing.id, quantity: 0 }], "Enter more than 0.");
    await refused([{ itemId: old.id, quantity: 1 }], "Choose current rental items from the Master Inventory.");
    expect(await db.select().from(schema.eventInventoryLinks)).toEqual([]);
  });

  it("refuses a user without proposal or event edit rights (403), and hides internal costs from them", async () => {
    const chafing = await rental("Synthetic chafing dish", 2000, 900);
    const event = await newEvent();
    await admin.send("PUT", path(event.id), { lines: [{ itemId: chafing.id, quantity: 2 }] });
    expect((await staff.call("PUT", path(event.id), { lines: [] })).status).toBe(403);
    const read = await staff.send<LinkedInventory>("GET", path(event.id));
    expect(read).toMatchObject({ canEdit: false, lines: [{ name: "Synthetic chafing dish", effectivePriceCents: 2000, internalCostCents: null, costHidden: true }] });
    expect((await admin.send<LinkedInventory>("GET", path(event.id))).lines[0]).toMatchObject({ internalCostCents: 900, costHidden: false });
  });
});
