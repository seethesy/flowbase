import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { LinkedInventory } from "../../../shared/linked-inventory";
import { DOCX_TYPE, PDF_TYPE, type Proposal, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import type { RentalLine, StructuredCatalog, StructuredContext } from "../../../shared/structured-document";
import { insertItems } from "../../fixtures/inventory-tables";

// The structured editor's priced sections against Postgres: Rentals
// start from the event's linked inventory items and saving a version writes
// them back (one source); the version keeps proposal_versions.pricing
// filled; a menu item's associated rental goes to Rentals. Invented
// event: 45 guests; synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const stored = new Map<string, number>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: { head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null) },
};
const samId = "f5180000-0000-4000-8000-000000000002";
const actor: Actor = { userId: samId, role: "salesperson", employmentType: "full_time" };
const app = createApp({ withDb, resolveActor: async () => actor });
const call = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const response = await call(method, path, body);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
};

const tables = sql`truncate table marketing_orders, event_inventory_links, associated_items, recipes, inventory_rental_details, master_inventory_items, proposal_edit_locks, proposal_versions, proposal_stage_history, proposals, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, attachments, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
  await db.insert(schema.users).values({ id: samId, email: "sam@pricing.example", name: "Sam Sample", role: "salesperson", status: "active", mobile: "555-0101" })
    .onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, [samId]));
  await client.end();
});

async function rental(name: string, priceCents: number) {
  const [item] = await insertItems(db, { kind: "rental", subtype: "equipment", name, item: name, category: "Synthetic" });
  await db.insert(schema.inventoryRentalDetails).values({ itemId: item.id, priceCents });
  return item;
}
async function setUp() {
  const juniper = await send<Client>("POST", "/api/clients", { name: "Juniper Example", kind: "organization", contacts: [] }, 201);
  const event = await send<FlowEvent>("POST", "/api/events", { title: "Winter gala", date: "2026-12-05", startTime: "19:00", endTime: "23:00", guestCount: 45, clientId: juniper.id }, 201);
  await leadOfEvent(db, event.id);
  const proposal = await send<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Gala dinner" }, 201);
  return { event, proposal };
}
const files = { docx: { fileName: "Winter gala - Proposal.docx", contentType: DOCX_TYPE, size: 2048 }, pdf: { fileName: "Winter gala - Proposal.pdf", contentType: PDF_TYPE, size: 4096 } };
async function saveVersion(proposalId: string, document: StructuredContext["document"]) {
  const ticket = await send<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`, { ...files, document }, 201);
  for (const upload of ticket.uploads)
    stored.set(decodeURIComponent(new URL(upload.url).pathname.replace("/storage/v1/s3/files/", "")), files[upload.name].size);
  return send<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`);
}
const line = (item: { id: string; name: string }, unitPriceCents: number, quantity: number): RentalLine => ({
  id: `r-${item.id}`, itemId: item.id, item: item.name, details: "", category: "Synthetic", unitPriceCents, quantity,
  source: "manual", generatedQuantity: null, associatedFrom: [],
});

describe("structured proposal priced sections", () => {
  it("starts Rentals from the linked inventory, saves them back and keeps pricing filled", async () => {
    const buffet = await rental("Synthetic premium buffet", 60_000);
    const chafing = await rental("Synthetic chafing dish", 2_000);
    const lamps = await rental("Synthetic heat lamp", 3_500);
    const ice = await rental("Synthetic ice and coolers", 15_000);
    const dispenser = await rental("Synthetic beverage dispenser", 1_500);
    const { event, proposal } = await setUp();
    await send("PUT", `/api/events/${event.id}/linked-inventory`, { lines: [{ itemId: chafing.id, quantity: 2, note: "By the buffet" }] });

    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect(fresh.document.rentals).toMatchObject([{ itemId: chafing.id, item: "Synthetic chafing dish", details: "By the buffet", unitPriceCents: 2_000, quantity: 2 }]);

    const catalog = await send<StructuredCatalog>("GET", `/api/proposals/${proposal.id}/structured/catalog`);
    expect(catalog.rentals.find((item) => item.id === lamps.id)).toMatchObject({ rentalPriceCents: 3_500 });

    const rentals = [line(buffet, 60_000, 1), { ...fresh.document.rentals[0] }, line(lamps, 3_500, 2), line(ice, 15_000, 1), line(dispenser, 1_500, 3)];
    await saveVersion(proposal.id, { ...fresh.document, values: fresh.values, rentals, catering: { perGuestCents: 4_500, menuItems: [], customItems: [] } });

    const linked = await send<LinkedInventory>("GET", `/api/events/${event.id}/linked-inventory`);
    expect(linked.lines.map((one) => [one.name, one.quantity, one.effectivePriceCents])).toEqual([
      ["Synthetic premium buffet", 1, 60_000],
      ["Synthetic chafing dish", 2, 2_000],
      ["Synthetic heat lamp", 2, 3_500],
      ["Synthetic ice and coolers", 1, 15_000],
      ["Synthetic beverage dispenser", 3, 1_500],
    ]);
    // A price equal to the rental price follows the item's price.
    expect(linked.lines.every((one) => one.unitPriceCents === null)).toBe(true);

    const [version] = await db.select().from(schema.proposalVersions)
      .where(and(eq(schema.proposalVersions.proposalId, proposal.id), eq(schema.proposalVersions.status, "ready")));
    // Rentals $905.00 + Food $45 × 45 = $2,025.00.
    expect(version.pricing?.subtotalCents).toBe(90_500 + 202_500);
    expect(version.pricing?.lines.filter((one) => one.kind === "rental")).toHaveLength(5);

    // The next New from template starts from that price per guest.
    const next = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect(next.document.catering.perGuestCents).toBe(4_500);
    expect(next.document.rentals).toHaveLength(5);

    // The lead's list names each proposal's own total, and none for one with no prices.
    const unpriced = await send<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Second menu" }, 201);
    const listed = await send<Proposal[]>("GET", `/api/proposals?eventId=${event.id}`);
    expect(listed.map((each) => [each.title, each.totalCents])).toEqual([["Gala dinner", version.pricing!.totalCents], ["Second menu", null]]);
    const empty = await send<StructuredContext>("POST", `/api/proposals/${unpriced.id}/structured/new`, {});
    await saveVersion(unpriced.id, { ...empty.document, values: empty.values, rentals: [], catering: { perGuestCents: null, menuItems: [], customItems: [] }, drinks: [], staffing: [], fees: [] });
    expect((await send<Proposal>("GET", `/api/proposals/${unpriced.id}`)).totalCents).toBeNull();
  });

  it("refuses a Rentals line that isn't a live rental item, or one listed twice", async () => {
    const lamps = await rental("Synthetic heat lamp", 3_500);
    const { proposal } = await setUp();
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    const twice = await call("POST", `/api/proposals/${proposal.id}/versions`, { ...files, document: { ...fresh.document, rentals: [line(lamps, 3_500, 1), { ...line(lamps, 3_500, 2), id: "other" }] } });
    expect(twice.status).toBe(400);
    await db.update(schema.masterInventoryItems).set({ archivedAt: new Date() }).where(eq(schema.masterInventoryItems.id, lamps.id));
    const archived = await call("POST", `/api/proposals/${proposal.id}/versions`, { ...files, document: { ...fresh.document, rentals: [line(lamps, 3_500, 1)] } });
    expect(archived.status).toBe(400);
  });

  it("brings a menu item's associated rental into Rentals, and takes it out with the item", async () => {
    await rental("Synthetic chafing dish", 2_000);
    const [dish] = await db.insert(schema.recipes).values({ name: "Synthetic cocoa cake", category: "Desserts" }).returning();
    await db.insert(schema.associatedItems).values({ sourceType: "recipe", sourceId: dish.id, items: [
      { item: "Synthetic chafing dish", subitem: null, quantity: 1, basis: "guests", perGuests: 20, countOnce: false, buffer: { mode: "none" } },
    ] });
    const { proposal } = await setUp();
    const catalog = await send<StructuredCatalog>("GET", `/api/proposals/${proposal.id}/structured/catalog`);
    expect(catalog.menuItems).toEqual([{ id: dish.id, name: "Synthetic cocoa cake", category: "Desserts", kind: "recipe" }]);

    const added = await send<{ rentals: RentalLine[] }>("POST", `/api/proposals/${proposal.id}/structured/rentals`, { rentals: [], recipeIds: [dish.id] });
    // 45 guests ÷ 20, rounded up.
    expect(added.rentals).toMatchObject([{ item: "Synthetic chafing dish", quantity: 3, unitPriceCents: 2_000, source: "associated" }]);
    // For other guests than the lead's, as an option of the proposal has.
    const more = await send<{ rentals: RentalLine[] }>("POST", `/api/proposals/${proposal.id}/structured/rentals`, { rentals: [], recipeIds: [dish.id], guestCount: 90 });
    expect(more.rentals).toMatchObject([{ quantity: 5 }]);

    const removed = await send<{ rentals: RentalLine[] }>("POST", `/api/proposals/${proposal.id}/structured/rentals`, { rentals: added.rentals, recipeIds: [] });
    expect(removed.rentals).toEqual([]);
    // A quantity changed by hand stays.
    const kept = await send<{ rentals: RentalLine[] }>("POST", `/api/proposals/${proposal.id}/structured/rentals`, { rentals: [{ ...added.rentals[0], quantity: 5 }], recipeIds: [] });
    expect(kept.rentals).toMatchObject([{ quantity: 5 }]);
    // Nothing is written until the version is saved.
    expect(await db.select().from(schema.eventInventoryLinks).where(isNull(schema.eventInventoryLinks.archivedAt))).toEqual([]);
  });
});
