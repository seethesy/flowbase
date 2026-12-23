import { readFileSync } from "node:fs";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { DrinkPackage, EventDrinks } from "../../../shared/drinks";
import type { EventCardState } from "../../../shared/event-cards";
import { insertItems } from "../../fixtures/inventory-tables";
import { leadOfEvent } from "../lead-of-event";

// An event's Cards, drink packages and the
// Drinks tab against Postgres. Synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c4830000-0000-4000-8000-000000000001",
  sue: "c4830000-0000-4000-8000-000000000002",
  cook: "c4830000-0000-4000-8000-000000000003",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["sue", "sales_manager", "full_time"],
  ["cook", "kitchen_lead", "full_time"],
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
const sue = as("sue");
const cook = as("cook");
const sectionName = "synthetic bar shelf";
// The stock ledger goes with the stock cache; a ledger left behind
// stops `seedDatabase` from re-creating opening stock in a later file.
const tables = sql`truncate table marketing_orders, event_card_choices, event_drinks, food_packages, drink_packages, jobs, audit_log, consumable_allocations, event_requirements, event_bar_tiers, event_salespeople, events, clients, inventory_stock, stock_movements, inventory_consumable_details, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
let clientId = "";
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(directory.map(([name, role]) => ({
    id: people[name], email: `${name}@drinks.example`, name, role, status: "active" as const, mobile: "555-0100",
  }))).onConflictDoNothing({ target: schema.users.id });
  [{ id: clientId }] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

async function shelf() {
  const [found] = await db.select().from(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  return found ?? (await db.insert(schema.inventoryLocations).values({ name: sectionName, kind: "location" }).returning())[0];
}
async function barItem(name: string, onHand: number) {
  const [item] = await insertItems(db, { kind: "consumable", subtype: "bar", name, unit: "each" });
  if (onHand) await db.insert(schema.inventoryStock).values({ itemId: item.id, sectionId: (await shelf()).id, quantity: onHand });
  return item;
}
const newEvent = (guestCount: number) =>
  admin.send<FlowEvent>("POST", "/api/events", {
    title: "Synthetic gala", clientId, date: "2026-12-12", startTime: "17:00", endTime: "22:00", guestCount,
  }, 201);
const setGuests = async (eventId: string, guestCount: number) => {
  const current = await admin.send<FlowEvent>("GET", `/api/events/${eventId}`);
  await admin.send("PUT", `/api/events/${eventId}`, {
    title: current.title, date: current.date, startTime: current.startTime, endTime: current.endTime,
    clientId: current.client!.id, guestCount, updatedAt: current.updatedAt,
  });
};
const barNeeds = async (eventId: string) =>
  (await db.select().from(schema.eventRequirements).where(and(
    eq(schema.eventRequirements.eventId, eventId), eq(schema.eventRequirements.source, "bar"), isNull(schema.eventRequirements.archivedAt),
  ))).map((row) => [row.itemId, row.quantity]).sort();

describe("event cards", () => {
  it("saves an event's choice for everyone, follows the Settings default otherwise, and isn't audited", async () => {
    const event = await newEvent(40);
    const path = `/api/events/${event.id}/cards`;
    // Poster is hidden by default on an event that isn't on Marketing,
    // and Influencers on one with no one tagged too.
    expect((await admin.send<EventCardState>("GET", path)).hidden).toEqual(["poster", "influencers"]);
    const saved = await admin.send<EventCardState>("PUT", path, { cards: { staff: false, poster: true } });
    expect(saved.hidden).toEqual(["staff", "influencers"]);
    expect((await sue.send<EventCardState>("GET", path)).hidden).toContain("staff");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, event.id));
    expect(audit.some((row) => "poster" in row.changes)).toBe(false);
  });

  it("ignores choices saved for cards the page doesn't have", async () => {
    const event = await newEvent(40);
    await db.insert(schema.eventCardChoices).values(["event-details", "payments", "client"].map((cardId) => ({ eventId: event.id, cardId, shown: false })));
    await db.insert(schema.eventCardChoices).values({ eventId: event.id, cardId: "staff", shown: false });
    const cards = await admin.send<EventCardState>("GET", `/api/events/${event.id}/cards`);
    expect(cards.hidden).toEqual(["staff", "poster", "influencers"]);
    await admin.send("PUT", `/api/events/${event.id}/cards`, { cards: { staff: true } });
    expect((await admin.send<EventCardState>("GET", `/api/events/${event.id}/cards`)).hidden).toEqual(["poster", "influencers"]);
  });

  it("refuses a user without Events write (403) and a card that isn't on the page (400)", async () => {
    const event = await newEvent(40);
    const path = `/api/events/${event.id}/cards`;
    expect((await cook.call("PUT", path, { cards: { "kitchen-menu": false } })).status).toBe(403);
    expect((await admin.call("PUT", path, { cards: { "event-details": false } })).status).toBe(400);
    expect(await db.select().from(schema.eventCardChoices)).toEqual([]);
  });
});

describe("drink packages", () => {
  it("lets the Admin create, change and archive a package, audited; planners read; others get 403", async () => {
    const prosecco = await barItem("Synthetic prosecco", 0);
    const cava = await barItem("Synthetic cava", 0);
    const input = { name: "Synthetic Bubbles", type: "alcoholic", pricing: { mode: "per_guest", priceCents: 1200 },
      lines: [{ itemId: prosecco.id, backups: [cava.id], amount: { type: "per_guests", value: 6 } }] };
    const created = await admin.send<DrinkPackage>("POST", "/api/drink-packages", input, 201);
    expect(created.lines[0]).toMatchObject({ itemName: "Synthetic prosecco", backups: [{ itemName: "Synthetic cava", archived: false }] });
    const renamed = await admin.send<DrinkPackage>("PUT", `/api/drink-packages/${created.id}`, { ...input, name: "Synthetic Fizz" });
    expect(renamed.name).toBe("Synthetic Fizz");
    expect((await admin.send<DrinkPackage>("POST", `/api/drink-packages/${created.id}/archive`, {})).archived).toBe(true);
    const actions = (await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, created.id))).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["create", "update", "archive"]));

    expect((await sue.send<DrinkPackage[]>("GET", "/api/drink-packages")).map((pkg) => pkg.name)).toEqual(["Synthetic Fizz"]);
    expect((await sue.call("POST", "/api/drink-packages", input)).status).toBe(403);
    expect((await sue.call("PUT", `/api/drink-packages/${created.id}`, input)).status).toBe(403);
    expect((await cook.call("GET", "/api/drink-packages")).status).toBe(403);
  });

  it("takes live Bar Inventory items only, and flags a line whose item was archived since", async () => {
    const prosecco = await barItem("Synthetic prosecco", 0);
    const [chair] = await insertItems(db, { kind: "rental", subtype: "furniture", name: "Synthetic chair" });
    const line = (itemId: string) => ({ name: "Synthetic", lines: [{ itemId, amount: { type: "fixed", value: 1 } }] });
    expect((await admin.call("POST", "/api/drink-packages", line(chair.id))).status).toBe(400);
    const created = await admin.send<DrinkPackage>("POST", "/api/drink-packages", line(prosecco.id), 201);
    await db.update(schema.barInventoryItems).set({ archivedAt: new Date() }).where(eq(schema.barInventoryItems.id, prosecco.id));
    const [listed] = await admin.send<DrinkPackage[]>("GET", "/api/drink-packages");
    expect(listed).toMatchObject({ warnings: 1, lines: [{ archived: true }] });
    // Saving the package unchanged keeps the line; a new archived item is refused.
    await admin.send("PUT", `/api/drink-packages/${created.id}`, line(prosecco.id));
    const other = await barItem("Synthetic cava", 0);
    await db.update(schema.barInventoryItems).set({ archivedAt: new Date() }).where(eq(schema.barInventoryItems.id, other.id));
    expect((await admin.call("POST", "/api/drink-packages", line(other.id))).status).toBe(400);
  });
});

describe("the Drinks tab", () => {
  async function bubbles(onHand: { prosecco: number; cava: number }) {
    const prosecco = await barItem("Synthetic prosecco", onHand.prosecco);
    const cava = await barItem("Synthetic cava", onHand.cava);
    const pkg = await admin.send<DrinkPackage>("POST", "/api/drink-packages", { name: "Synthetic Bubbles",
      lines: [{ itemId: prosecco.id, backups: [cava.id], amount: { type: "per_guests", value: 6 } }] }, 201);
    return { prosecco, cava, pkg };
  }

  it("works out quantities from the guests, takes the shortfall from the backup and writes the bar requirements", async () => {
    const { prosecco, cava, pkg } = await bubbles({ prosecco: 3, cava: 1 });
    const event = await newEvent(30);
    const drinks = await admin.send<EventDrinks>("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: pkg.id }] });
    expect(drinks.guests).toBe(30);
    expect(drinks.packages[0].rows.map((row) => [row.itemName, row.quantity, row.backupNumber, row.shortfall])).toEqual([
      ["Synthetic prosecco", 3, null, 1],
      ["Synthetic cava", 1, 1, 0],
    ]);
    expect(await barNeeds(event.id)).toEqual([[cava.id, 1], [prosecco.id, 3]].sort());
  });

  it("recalculates when the guest count changes, except a quantity changed by hand", async () => {
    const { prosecco, pkg } = await bubbles({ prosecco: 100, cava: 100 });
    const event = await newEvent(30);
    const path = `/api/events/${event.id}/drinks`;
    await admin.send("PUT", path, { packages: [{ packageId: pkg.id }] });
    expect(await barNeeds(event.id)).toEqual([[prosecco.id, 5]]);
    await setGuests(event.id, 60);
    expect(await barNeeds(event.id)).toEqual([[prosecco.id, 10]]);
    await admin.send("PUT", path, { packages: [{ packageId: pkg.id, quantities: { [prosecco.id]: 4 } }] });
    await setGuests(event.id, 90);
    expect(await barNeeds(event.id)).toEqual([[prosecco.id, 4]]);
    // The package in Settings is unchanged.
    const [stored] = await db.select().from(schema.drinkPackages);
    expect(stored.lines[0].amount).toEqual({ type: "per_guests", value: 6 });
  });

  it("lets planners edit and everyone else read; refuses an archived package and another package's item", async () => {
    const { pkg } = await bubbles({ prosecco: 10, cava: 10 });
    const event = await newEvent(12);
    // The kitchen lead sees the events they lead.
    await db.update(schema.events).set({ productionLeadId: people.cook }).where(eq(schema.events.id, event.id));
    const path = `/api/events/${event.id}/drinks`;
    await sue.send("PUT", path, { packages: [{ packageId: pkg.id }] });
    expect((await cook.send<EventDrinks>("GET", path)).canEdit).toBe(false);
    expect((await cook.call("PUT", path, { packages: [] })).status).toBe(403);
    expect((await sue.call("PUT", path, { packages: [{ packageId: pkg.id, removed: [people.sue] }] })).status).toBe(400);
    const other = await admin.send<DrinkPackage>("POST", "/api/drink-packages", { name: "Synthetic Old", lines: [] }, 201);
    await admin.send("POST", `/api/drink-packages/${other.id}/archive`, {});
    expect((await sue.call("PUT", path, { packages: [{ packageId: pkg.id }, { packageId: other.id }] })).status).toBe(400);
  });
});

// Package types and pricing on the event, this event's price changes,
// custom packages, and drink menu items that are not stock.
describe("drink package pricing and custom packages", () => {
  const recipeIds: string[] = [];
  afterAll(async () => {
    if (recipeIds.length) await db.delete(schema.recipes).where(inArray(schema.recipes.id, recipeIds));
  });
  const price = (drinks: EventDrinks, name: string) => drinks.packages.find((each) => each.name === name)?.priceCents;

  it("prices each package for the guest count, reprices when it changes, and keeps this event's price apart", async () => {
    const lager = await barItem("Synthetic lager", 500);
    const duo = await admin.send<DrinkPackage>("POST", "/api/drink-packages", {
      name: "Mocktail Duo", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 1000 } }, 201);
    const hourly = await admin.send<DrinkPackage>("POST", "/api/drink-packages", {
      name: "Synthetic Beer Bar", type: "alcoholic", pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 },
      lines: [{ itemId: lager.id, amount: { type: "per_guest", value: 1 } }] }, 201);
    expect((await admin.call("POST", "/api/drink-packages", { name: "Synthetic Mocktails", type: "non_alcoholic",
      pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 } })).status).toBe(400);
    const event = await newEvent(45);
    const path = `/api/events/${event.id}/drinks`;
    let drinks = await admin.send<EventDrinks>("PUT", path, { packages: [{ packageId: duo.id }, { packageId: hourly.id, barHours: 4 }] });
    expect([price(drinks, "Mocktail Duo"), price(drinks, "Synthetic Beer Bar")]).toEqual([45000, 216000]);
    expect(drinks.packages.map((each) => each.type)).toEqual(["non_alcoholic", "alcoholic"]);
    await setGuests(event.id, 50);
    drinks = await admin.send<EventDrinks>("GET", path);
    expect([price(drinks, "Mocktail Duo"), price(drinks, "Synthetic Beer Bar")]).toEqual([50000, 240000]);
    drinks = await admin.send<EventDrinks>("PUT", path, { packages: [{ packageId: duo.id }, { packageId: hourly.id, barHours: 4, priceCents: 900 }] });
    expect(price(drinks, "Synthetic Beer Bar")).toBe(270000);
    const [stored] = await db.select().from(schema.drinkPackages).where(eq(schema.drinkPackages.id, hourly.id));
    expect(stored.pricing).toEqual({ mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 });
  });

  it("prices a custom package with custom drink names and adds nothing to the bar quantities", async () => {
    const event = await newEvent(45);
    const custom = { id: "c5140000-0000-4000-8000-000000000001", name: "Holiday Signature Cocktails", type: "alcoholic",
      pricing: { mode: "single", priceCents: 30000 },
      lines: ["Cranberry Mule", "Peppermint Martini", "Spiced Cider Punch"].map((name) => ({ kind: "custom", name })) };
    const drinks = await admin.send<EventDrinks>("PUT", `/api/events/${event.id}/drinks`, { packages: [], custom: [custom] });
    expect(drinks.packages[0]).toMatchObject({ custom: true, name: "Holiday Signature Cocktails", priceCents: 30000, rows: [],
      customDrinks: ["Cranberry Mule", "Peppermint Martini", "Spiced Cider Punch"] });
    expect(await barNeeds(event.id)).toEqual([]);
  });

  it("takes a drink menu item as a package line, shown on the Drinks tab and not in the bar quantities", async () => {
    const [lemonade, cake] = await db.insert(schema.recipes).values([
      { name: "Synthetic lavender lemonade", category: "Drinks" },
      { name: "Synthetic cake", category: "Desserts" },
    ]).returning();
    recipeIds.push(lemonade.id, cake.id);
    expect((await admin.call("POST", "/api/drink-packages", { name: "Synthetic Cake Bar", menuItems: [cake.id] })).status).toBe(400);
    const pkg = await admin.send<DrinkPackage>("POST", "/api/drink-packages", { name: "Synthetic Lemonade Stand", menuItems: [lemonade.id] }, 201);
    expect(pkg.menuItems).toEqual([{ recipeId: lemonade.id, name: "Synthetic lavender lemonade", archived: false }]);
    const event = await newEvent(20);
    const drinks = await admin.send<EventDrinks>("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: pkg.id }] });
    expect(drinks.packages[0].menuItems).toEqual([{ recipeId: lemonade.id, name: "Synthetic lavender lemonade" }]);
    expect(await barNeeds(event.id)).toEqual([]);
  });
});


it("the Drinks tab follows the active proposal, and the event's own choice wins", async () => {
  const event = await newEvent(40);
  const path = `/api/events/${event.id}/cards`;
  const [proposal] = await db.insert(schema.proposals).values({ leadId: await leadOfEvent(db, event.id), title: "Synthetic bar proposal", active: true }).returning();
  const document = structuredDocumentSchema.parse({ templateId: proposal.id, templateVersionId: proposal.id, templateVersion: 1 });
  const [version] = await db.insert(schema.proposalVersions).values({ proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(),
    docx: { key: "synthetic.docx", fileName: "synthetic.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 }, document }).returning();
  await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
  const drinksOn = async () => (await admin.send<EventCardState>("GET", path)).tabs.find((each) => each.tab === "drinks")!.on;
  const choose = (on: boolean) => admin.send("PUT", `/api/events/${event.id}/tabs/drinks`, { on });
  expect(await drinksOn()).toBe(false);
  const withBar = structuredDocumentSchema.parse({ ...document, drinks: [{ id: "bar", name: "Synthetic bar", alcoholic: true, lines: [], priceCents: 1000 }] });
  await db.update(schema.proposalVersions).set({ document: withBar }).where(eq(schema.proposalVersions.id, version.id));
  expect(await drinksOn()).toBe(true);
  await choose(false);
  expect(await drinksOn()).toBe(false);
  await db.update(schema.events).set({ cardTabs: {} }).where(eq(schema.events.id, event.id));
  await db.update(schema.proposals).set({ active: false }).where(eq(schema.proposals.id, proposal.id));
  expect(await drinksOn()).toBe(false);
  await choose(true);
  expect(await drinksOn()).toBe(true);
});

it("deployment replaces only Event layouts, and subsequent saves survive", async () => {
  const layout = { version: 1 as const, blocks: [], tables: {}, fieldBoxes: {} };
  const keys = ["events.detail", "events.operations"];
  await db.delete(schema.uiLayout).where(inArray(schema.uiLayout.pageKey, keys));
  await db.insert(schema.uiLayout).values(keys.map((pageKey) => ({ pageKey, layout })));
  const reset = readFileSync("drizzle/0138_flow_601_reset_event_layout.sql", "utf8");
  await db.execute(sql.raw(reset));
  expect((await db.select().from(schema.uiLayout).where(inArray(schema.uiLayout.pageKey, keys))).map((row) => row.pageKey)).toEqual(["events.operations"]);
  await db.insert(schema.uiLayout).values({ pageKey: "events.detail", layout });
  // Migrations already applied are not replayed on the next startup.
  await migrate(db, { migrationsFolder: "drizzle" });
  expect((await db.select().from(schema.uiLayout).where(eq(schema.uiLayout.pageKey, "events.detail")))).toHaveLength(1);
  await db.delete(schema.uiLayout).where(inArray(schema.uiLayout.pageKey, keys));
});

it("keeps ordered food packages, restricts access and audits changes", async () => {
  const path = "/api/food-packages";
  const dishes = await db.insert(schema.recipes).values(["Soup", "Rice", "Pear"].map((name) => ({ name: "Synthetic " + name, category: "Lunch" }))).returning();
  try {
    const menuItems = dishes.reverse().map((dish) => dish.id);
    const input = { name: "Synthetic lunch", clientDescription: "Three courses", mode: "per_guest", priceCents: 2350, menuItems };
    type Pack = import("../../../shared/food-packages").FoodPackage;
    const created = await admin.send<Pack>("POST", path, input, 201);
    const url = path + "/" + created.id;
    expect(await sue.send("GET", path)).toEqual([created]);
    expect(created.menuItems.map((dish) => dish.recipeId)).toEqual(menuItems);
    expect(created).toMatchObject({ mode: "per_guest", priceCents: 2350, clientDescription: "Three courses" });
    for (const invalid of [{ name: " " }, { menuItems: [] }, { menuItems: menuItems.concat(menuItems) }])
      expect((await admin.call("POST", path, { ...input, ...invalid })).status).toBe(400);
    expect((await admin.call("POST", path, { ...input, name: " synthetic LUNCH " })).status).toBe(409);
    expect((await cook.call("GET", path)).status).toBe(403);
    expect((await sue.call("POST", path, input)).status).toBe(403);
    expect((await sue.call("PUT", url, input)).status).toBe(403);
    const flat = await admin.send<Pack>("PUT", url, { ...input, mode: "flat", priceCents: 40000 });
    expect(flat).toMatchObject({ mode: "flat", priceCents: 40000, menuItems: created.menuItems });
    await admin.send("POST", url + "/archive", {});
    expect(await sue.send("GET", path)).toEqual([]);
    await admin.send("POST", url + "/restore", {});
    expect(await sue.send("GET", path)).toMatchObject([{ id: flat.id, archived: false }]);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, flat.id));
    expect(audit.map((row) => row.action).sort()).toEqual(["archive", "create", "restore", "update"]);
  } finally {
    await db.delete(schema.recipes).where(inArray(schema.recipes.id, dishes.map((dish) => dish.id)));
  }
});
