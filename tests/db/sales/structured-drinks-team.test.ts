import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { DrinkPackage, EventDrinks, EventDrinksInput } from "../../../shared/drinks";
import type { EventActivity } from "../../../shared/event-activity";
import type { EventCardState } from "../../../shared/event-cards";
import { DOCX_TYPE, PDF_TYPE, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import { structuredDocumentSchema, type StructuredCatalog, type StructuredContext } from "../../../shared/structured-document";
import { insertItems } from "../../fixtures/inventory-tables";

// The proposal editor's Drinks section (reads and writes the event's
// drinks) and The Team (its titles and bios from staff profiles, kept
// as sent), through the real API and Postgres. The invented event: 45
// guests, 4 hours (19:00–23:00); synthetic names only.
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
const adminId = "f5190000-0000-4000-8000-000000000001";
const chefId = "f5190000-0000-4000-8000-000000000002";
const plainId = "f5190000-0000-4000-8000-000000000003";
const actor: Actor = { userId: adminId, role: "admin", employmentType: "full_time" };
const app = createApp({ withDb, resolveActor: async () => actor });
const call = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const response = await call(method, path, body);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
};

// The stock ledger goes with the stock cache; a ledger left behind
// stops `seedDatabase` from re-creating opening stock in a later file.
const tables = sql`truncate table marketing_orders, event_drinks, food_packages, drink_packages, recipes, consumable_allocations, event_requirements, event_bar_tiers, inventory_stock, stock_movements, master_inventory_items, bar_inventory_items, kitchen_ingredients, event_inventory_links, proposal_edit_locks, proposal_versions, proposal_stage_history, proposals, document_template_versions, document_templates, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, attachments, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, [adminId, chefId, plainId]));
  await db.insert(schema.users).values([
    { id: adminId, email: "admin@drinks-team.example", name: "Synthetic Admin", role: "admin", status: "active", mobile: "555-0190" },
    { id: chefId, email: "chef@drinks-team.example", name: "Synthetic Chef", role: "kitchen_staff", status: "active", mobile: "555-0191", positions: ["Chef"],
      proposalTitle: "Head Chef", proposalBio: "Cooks invented food for invented guests." },
    { id: plainId, email: "plain@drinks-team.example", name: "Synthetic Server", role: "kitchen_staff", status: "active", mobile: "555-0192", positions: ["Server"] },
  ]);
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, [adminId, chefId, plainId]));
  await client.end();
});

async function setUp() {
  const juniper = await send<Client>("POST", "/api/clients", { name: "Juniper Example", kind: "organization", contacts: [] }, 201);
  const event = await send<FlowEvent>("POST", "/api/events", { title: "Winter gala", date: "2026-12-05", startTime: "19:00", endTime: "23:00", guestCount: 45, clientId: juniper.id }, 201);
  await leadOfEvent(db, event.id);
  const proposal = await send<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Gala dinner" }, 201);
  const [vodka] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Synthetic rail vodka", unit: "bottle" });
  const [lemonade] = await db.insert(schema.recipes).values({ name: "Synthetic lemonade", category: "Drinks" }).returning();
  const [mocktail, rail] = await db.insert(schema.drinkPackages).values([
    { name: "Mocktail Duo", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 1_000 }, lines: [], menuItems: [lemonade.id] },
    { name: "Synthetic Rail Bar", type: "alcoholic", pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 },
      lines: [{ itemId: vodka.id, backups: [], amount: { type: "fixed", value: 4 } }] },
  ]).returning();
  return { event, proposal, vodka, lemonade, mocktail, rail };
}
const files = { docx: { fileName: "Winter gala - Proposal.docx", contentType: DOCX_TYPE, size: 2048 }, pdf: { fileName: "Winter gala - Proposal.pdf", contentType: PDF_TYPE, size: 4096 } };
async function saveVersion(proposalId: string, document: StructuredContext["document"]) {
  const ticket = await send<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`, { ...files, document }, 201);
  for (const upload of ticket.uploads)
    stored.set(decodeURIComponent(new URL(upload.url).pathname.replace("/storage/v1/s3/files/", "")), files[upload.name].size);
  return send<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`);
}
const drinksTab = async (eventId: string) =>
  (await send<EventCardState>("GET", `/api/events/${eventId}/cards`)).tabs.find((each) => each.tab === "drinks");
const holiday = {
  id: "f5190000-0000-4000-8000-00000000c001",
  name: "Holiday Signature Cocktails",
  type: "alcoholic" as const,
  pricing: { mode: "single" as const, priceCents: 30_000 },
  lines: ["Synthetic Spiced Mule", "Synthetic Cranberry Fizz", "Synthetic Pine Sour"].map((name) => ({ kind: "custom" as const, name })),
};

describe("structured proposal Drinks", () => {
  it("prices the three packages $450, $2,160 and $300 for a $2,910 Drinks total", async () => {
    const { proposal, mocktail, rail } = await setUp();
    const catalog = await send<StructuredCatalog>("GET", `/api/proposals/${proposal.id}/structured/catalog`);
    expect(catalog.drinkPackages.map((pack) => pack.name)).toEqual(["Mocktail Duo", "Synthetic Rail Bar"]);
    expect(catalog.drinkMenuItems.map((item) => item.name)).toEqual(["Synthetic lemonade"]);

    const eventDrinks: EventDrinksInput = { packages: [{ packageId: mocktail.id }, { packageId: rail.id }], extras: [], custom: [holiday] };
    const { drinks } = await send<{ drinks: StructuredContext["document"]["drinks"] }>("POST", `/api/proposals/${proposal.id}/structured/drinks`, { eventDrinks });
    expect(drinks.map((pack) => [pack.name, pack.alcoholic, pack.priceCents])).toEqual([
      ["Mocktail Duo", false, 45_000],
      ["Synthetic Rail Bar", true, 216_000],
      ["Holiday Signature Cocktails", true, 30_000],
    ]);
    expect(drinks[0].lines).toEqual(["Synthetic lemonade"]);
    expect(drinks[1]).toMatchObject({ lines: ["Synthetic rail vodka"], barHours: 4, custom: false });
    expect(drinks[2]).toMatchObject({ custom: true, lines: holiday.lines.map((line) => line.name), lineRefs: ["custom:0", "custom:1", "custom:2"] });
    // For other guests than the lead's 45, as an option of the proposal has.
    const ten = await send<{ drinks: StructuredContext["document"]["drinks"] }>("POST", `/api/proposals/${proposal.id}/structured/drinks`, { eventDrinks: { packages: [{ packageId: mocktail.id }] }, guestCount: 10 });
    expect(ten.drinks.map((pack) => pack.priceCents)).toEqual([10_000]);

    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    await saveVersion(proposal.id, { ...fresh.document, values: fresh.values, eventDrinks: { ...eventDrinks, packages: eventDrinks.packages!.map((one) => ({ ...one, quantities: {}, removed: [] })), extras: [], custom: [holiday] }, drinks });
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, proposal.id));
    expect(version.pricing?.lines.filter((line) => line.kind === "drink").reduce((sum, line) => sum + (line.unitPriceCents ?? 0), 0)).toBe(291_000);
  });

  it("writes the event's drinks on save, and the editor reads them back from the event", async () => {
    const { event, proposal, mocktail, rail } = await setUp();
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect(fresh.document.drinks).toEqual([]);
    const eventDrinks = { packages: [mocktail.id, rail.id].map((packageId) => ({ packageId, quantities: {}, removed: [] })), extras: [], custom: [holiday] };
    const { drinks } = await send<{ drinks: StructuredContext["document"]["drinks"] }>("POST", `/api/proposals/${proposal.id}/structured/drinks`, { eventDrinks });
    await saveVersion(proposal.id, { ...fresh.document, values: fresh.values, eventDrinks, drinks });

    const card = await send<EventDrinks>("GET", `/api/events/${event.id}/drinks`);
    expect(card.packages.map((pack) => pack.name)).toEqual(["Mocktail Duo", "Synthetic Rail Bar", "Holiday Signature Cocktails"]);

    // Removed on the Drinks tab: the editor shows two.
    await send("PUT", `/api/events/${event.id}/drinks`, { ...card.value, packages: card.value.packages.filter((pack) => pack.packageId !== rail.id) });
    const reopened = await send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(reopened.document.drinks.map((pack) => pack.name)).toEqual(["Mocktail Duo", "Holiday Signature Cocktails"]);
    expect(reopened.document.eventDrinks?.packages.map((pack) => pack.packageId)).toEqual([mocktail.id]);
    // The saved version keeps its own copy of what it showed.
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, proposal.id));
    expect(structuredDocumentSchema.parse(version.document).drinks).toHaveLength(3);
  });

  it("takes a line off this event only, never off the package in Settings", async () => {
    const { event, proposal, vodka, lemonade, mocktail, rail } = await setUp();
    const eventDrinks = { packages: [
      { packageId: mocktail.id, quantities: {}, removed: [lemonade.id] },
      { packageId: rail.id, quantities: {}, removed: [vodka.id] },
    ], extras: [], custom: [] };
    const { drinks } = await send<{ drinks: StructuredContext["document"]["drinks"] }>("POST", `/api/proposals/${proposal.id}/structured/drinks`, { eventDrinks });
    expect(drinks.map((pack) => pack.lines)).toEqual([[], []]);
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    await saveVersion(proposal.id, { ...fresh.document, values: fresh.values, eventDrinks, drinks });

    const packages = await send<DrinkPackage[]>("GET", "/api/drink-packages");
    expect(packages.find((pack) => pack.id === mocktail.id)?.menuItems.map((item) => item.name)).toEqual(["Synthetic lemonade"]);
    expect(packages.find((pack) => pack.id === rail.id)?.lines.map((line) => line.itemName)).toEqual(["Synthetic rail vodka"]);
    const card = await send<EventDrinks>("GET", `/api/events/${event.id}/drinks`);
    expect(card.packages.find((pack) => pack.packageId === mocktail.id)?.removed.map((one) => one.itemName)).toEqual(["Synthetic lemonade"]);
  });

  it("has no drinks once the event's Drinks tab is removed, and a save with none keeps the tab's rows", async () => {
    const { event, proposal, mocktail } = await setUp();
    await send("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: mocktail.id }] });
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect(fresh.document.drinks.map((pack) => pack.name)).toEqual(["Mocktail Duo"]);
    await saveVersion(proposal.id, fresh.document);
    await send("PUT", `/api/events/${event.id}/tabs/drinks`, { on: false });
    const opened = await send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(opened.document).toMatchObject({ drinks: [], eventDrinks: { packages: [], extras: [], custom: [] } });
    expect((await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {})).document.drinks).toEqual([]);
    expect((await saveVersion(proposal.id, opened.document)).pricing?.lines.filter((line) => line.kind === "drink")).toEqual([]);
    expect(await drinksTab(event.id)).toMatchObject({ on: false, rows: 1 });
    await send("PUT", `/api/events/${event.id}/tabs/drinks`, { on: true });
    expect((await send<EventDrinks>("GET", `/api/events/${event.id}/drinks`)).packages.map((pack) => pack.name)).toEqual(["Mocktail Duo"]);
  });

  it("puts a removed Drinks tab back on with exactly the drinks a proposal is saved with, and says so in History", async () => {
    const { event, proposal, mocktail, rail } = await setUp();
    await send("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: mocktail.id }] });
    await send("PUT", `/api/events/${event.id}/tabs/drinks`, { on: false });
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    const eventDrinks = { packages: [{ packageId: rail.id, quantities: {}, removed: [] }], extras: [], custom: [] };
    const { drinks } = await send<{ drinks: StructuredContext["document"]["drinks"] }>("POST", `/api/proposals/${proposal.id}/structured/drinks`, { eventDrinks });
    await saveVersion(proposal.id, { ...fresh.document, eventDrinks, drinks });
    expect(await drinksTab(event.id)).toMatchObject({ on: true, rows: 1 });
    expect((await send<EventDrinks>("GET", `/api/events/${event.id}/drinks`)).packages.map((pack) => pack.name)).toEqual(["Synthetic Rail Bar"]);
    const [latest] = await send<EventActivity[]>("GET", `/api/events/${event.id}/activity?filter=menu`);
    expect(latest).toMatchObject({ actorId: adminId, automatic: false, changes: { drinksTab: { before: false, after: true } } });
  });

  it("refuses drinks the event couldn't save", async () => {
    const { proposal, vodka } = await setUp();
    const bad = { packages: [{ packageId: vodka.id, quantities: {}, removed: [] }], extras: [], custom: [] };
    expect((await call("POST", `/api/proposals/${proposal.id}/structured/drinks`, { eventDrinks: bad })).status).toBe(400);
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect((await call("POST", `/api/proposals/${proposal.id}/versions`, { ...files, document: { ...fresh.document, eventDrinks: bad } })).status).toBe(400);
  });
});

describe("structured proposal The Team", () => {
  const member = (userId: string, name: string, title = "", bio = "") => ({ id: `team-${userId}`, userId, name, title, bio });

  it("starts with the lead's salesperson and the event's production lead, and offers active staff with live titles and bios", async () => {
    const { event, proposal } = await setUp();
    await db.update(schema.events).set({ assignedSalespersonId: adminId, productionLeadId: chefId }).where(eq(schema.events.id, event.id));
    await db.update(schema.leads).set({ assignedSalespersonId: adminId }).where(eq(schema.leads.eventId, event.id));
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect(fresh.document.team.map((one) => [one.userId, one.name, one.title])).toEqual([[adminId, "Synthetic Admin", ""], [chefId, "Synthetic Chef", "Head Chef"]]);
    const catalog = await send<StructuredCatalog>("GET", `/api/proposals/${proposal.id}/structured/catalog`);
    expect(catalog.staff.find((one) => one.id === chefId)).toMatchObject({ title: "Head Chef", bio: "Cooks invented food for invented guests.", positions: ["Chef"] });
  });

  it("re-reads the approved bio for an unsent version, and keeps a sent version's wording", async () => {
    const { proposal } = await setUp();
    const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    await saveVersion(proposal.id, { ...fresh.document, values: fresh.values,
      team: [member(chefId, "Synthetic Chef", "Head Chef", "Cooks invented food for invented guests."), member(plainId, "Synthetic Server")] });

    // An approved change (the live profile value) shows when the unsent version opens.
    await db.update(schema.users).set({ proposalBio: "A newer invented bio." }).where(eq(schema.users.id, chefId));
    const unsent = await send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(unsent.document.team.map((one) => one.bio)).toEqual(["A newer invented bio.", ""]);

    // Once sent, the version keeps the wording it went out with.
    await db.update(schema.proposals).set({ sentAt: new Date() }).where(eq(schema.proposals.id, proposal.id));
    await db.update(schema.users).set({ proposalBio: "Changed after sending." }).where(eq(schema.users.id, chefId));
    const sent = await send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(sent.document.team[0].bio).toBe("Cooks invented food for invented guests.");
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, proposal.id));
    expect(structuredDocumentSchema.parse(version.document).team[0]).toMatchObject({ userId: chefId, title: "Head Chef", bio: "Cooks invented food for invented guests." });
  });
});

it("preserves a quoted food package across kitchen edits and archive but refuses a new archived choice", async () => {
  const { proposal } = await setUp();
  const [dish] = await db.insert(schema.recipes).values({ name: "Synthetic rolls", category: "Lunch" }).returning();
  const [pack, other] = await db.insert(schema.foodPackages).values(["Lunch", "Tea"].map((name) => ({
    name, menuItems: [dish.id], mode: "per_guest" as const, priceCents: 500,
  }))).returning();
  const path = `/api/proposals/${proposal.id}`;
  const fresh = await send<StructuredContext>("POST", path + "/structured/new", {});
  const copy = { id: pack.id, name: pack.name, mode: pack.mode, priceCents: 500, clientDescription: "", menuItems: [{ recipeId: dish.id, name: dish.name }] };
  const document = { ...fresh.document, catering: { ...fresh.document.catering, packages: [copy] } };
  await saveVersion(proposal.id, document);
  await db.update(schema.foodPackages).set({ archivedAt: new Date(), priceCents: 975 });
  const reopened = await send<StructuredContext>("GET", path + "/structured");
  expect(reopened.document.catering.packages).toEqual([copy]);
  await saveVersion(proposal.id, reopened.document);
  const bad = { ...document, catering: { ...document.catering, packages: [{ ...copy, id: other.id }] } };
  expect((await call("POST", path + "/versions", { ...files, document: bad })).status).toBe(400);
});
