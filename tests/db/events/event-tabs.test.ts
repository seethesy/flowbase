import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { BeoView } from "../../../shared/beo";
import type { FlowEvent } from "../../../shared/core-records";
import type { DrinkPackage, EventDrinks } from "../../../shared/drinks";
import type { EventActivity } from "../../../shared/event-activity";
import type { EventCardState } from "../../../shared/event-cards";
import type { EventTab, EventTabState } from "../../../shared/event-tabs";
import type { KitchenMenu } from "../../../shared/kitchen-menu";
import type { PullList } from "../../../shared/pull-list";
import { insertItems } from "../../fixtures/inventory-tables";
import { leadOfEvent } from "../lead-of-event";

// The Menu and Pull List cards' tabs against Postgres: a removed tab hides its
// rows from everything that reads them and keeps them until the event is
// Finished. Synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c7360000-0000-4000-8000-000000000001",
  sue: "c7360000-0000-4000-8000-000000000002",
  cook: "c7360000-0000-4000-8000-000000000003",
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
const sectionName = "synthetic tabs shelf";
// The stock ledger goes with the stock cache; a ledger left behind
// stops `seedDatabase` from re-creating opening stock in a later file.
const tables = sql`truncate table marketing_orders, event_card_choices, event_drinks, food_packages, drink_packages, jobs, audit_log, consumable_allocations, event_requirements, event_bar_tiers, event_salespeople, events, clients, inventory_stock, stock_movements, inventory_consumable_details, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
let clientId = "";
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(directory.map(([name, role]) => ({
    id: people[name], email: `${name}@tabs.example`, name, role, status: "active" as const, mobile: "555-0100",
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
const barNeeds = async (eventId: string) =>
  (await db.select().from(schema.eventRequirements).where(and(
    eq(schema.eventRequirements.eventId, eventId), eq(schema.eventRequirements.source, "bar"), isNull(schema.eventRequirements.archivedAt),
  ))).map((row) => [row.itemId, row.quantity]).sort();


const tabOf = async (eventId: string, tab: EventTab) =>
  (await admin.send<EventCardState>("GET", `/api/events/${eventId}/cards`)).tabs.find((each) => each.tab === tab)!;
const setTab = (eventId: string, tab: EventTab, on: boolean) =>
  admin.send<EventTabState[]>("PUT", `/api/events/${eventId}/tabs/${tab}`, { on });
const setStatus = (eventId: string, status: string) =>
  admin.send("POST", `/api/events/${eventId}/status`, { status, reason: "Synthetic reason" });
const pullList = (eventId: string) => admin.send<PullList>("GET", `/api/events/${eventId}/pull-list`);
const linesOf = async (eventId: string, list: "rental" | "bar" | "misc") =>
  (await pullList(eventId)).lists.find((each) => each.list === list)!.lines.map((line) => [line.name, line.quantity]);
const generate = (eventId: string) => admin.send("POST", `/api/events/${eventId}/pull-list/regenerate`, { discardEdits: false });
const beoDrinks = async (eventId: string) =>
  (await admin.send<BeoView>("GET", `/api/events/${eventId}/beo`)).content.drinks?.packages.map((each) => each.name) ?? [];

// Two drink packages of one stocked item: 10 for 100 guests, and 3.
async function withDrinks() {
  const prosecco = await barItem("Synthetic prosecco", 500);
  const pack = (name: string, amount: { type: string; value: number }) =>
    admin.send<DrinkPackage>("POST", "/api/drink-packages", { name, lines: [{ itemId: prosecco.id, amount }] }, 201);
  const packages = [await pack("Synthetic Bubbles", { type: "per_guests", value: 10 }), await pack("Synthetic Toast", { type: "fixed", value: 3 })];
  const event = await newEvent(100);
  await admin.send("PUT", `/api/events/${event.id}/drinks`, { packages: packages.map((each) => ({ packageId: each.id })) });
  return { event, prosecco };
}
const drinkNames = async (eventId: string) =>
  (await admin.send<EventDrinks>("GET", `/api/events/${eventId}/drinks`)).packages.map((each) => each.name);

// A data migration again, over rows as they were stored before it.
async function runMigration(name: string) {
  for (const statement of readFileSync(`drizzle/${name}.sql`, "utf8").split("--> statement-breakpoint")) await db.execute(sql.raw(statement));
}

// The same, with this stored as the business defaults; answers what the
// migration left there. The defaults are put back afterwards.
async function runMigrationWithDefaults(name: string, value: unknown) {
  const kept = await db.select().from(schema.settings).where(eq(schema.settings.key, "defaults"));
  try {
    await db.delete(schema.settings).where(eq(schema.settings.key, "defaults"));
    await db.execute(sql`insert into settings (key, value) values ('defaults', ${JSON.stringify(value)}::jsonb)`);
    await runMigration(name);
    return (await db.select().from(schema.settings).where(eq(schema.settings.key, "defaults")))[0].value;
  } finally {
    await db.delete(schema.settings).where(eq(schema.settings.key, "defaults"));
    if (kept.length) await db.insert(schema.settings).values(kept);
  }
}
const tabChoices = async () => new Map((await db.select().from(schema.events)).map((row) => [row.id, row.cardTabs]));

describe("the Menu card's tabs", () => {
  const recipeIds: string[] = [];
  afterAll(async () => { if (recipeIds.length) await db.delete(schema.recipes).where(inArray(schema.recipes.id, recipeIds)); });
  const addDish = async (eventId: string, name: string) => {
    const [dish] = await db.insert(schema.recipes).values({ name, category: "Dessert" }).returning();
    recipeIds.push(dish.id);
    return admin.send<KitchenMenu>("POST", `/api/events/${eventId}/kitchen-menu/lines`, { recipeId: dish.id }, 201);
  };

  it("starts with Food, and has Drinks once the event has drinks", async () => {
    const plain = await newEvent(20);
    expect(await tabOf(plain.id, "food")).toMatchObject({ on: true, rows: 0, canEdit: true });
    expect(await tabOf(plain.id, "drinks")).toMatchObject({ on: false, rows: 0 });
    const { event } = await withDrinks();
    expect(await tabOf(event.id, "drinks")).toMatchObject({ on: true, rows: 2 });
  });

  it("hides a removed tab's drinks from the BEO, the bar needs and the pull list, and shows the same ones once it is back", async () => {
    const { event, prosecco } = await withDrinks();
    expect(await beoDrinks(event.id)).toEqual(["Synthetic Bubbles", "Synthetic Toast"]);
    expect((await setTab(event.id, "drinks", false)).find((each) => each.tab === "drinks")).toMatchObject({ on: false, rows: 2 });
    expect(await beoDrinks(event.id)).toEqual([]);
    expect(await barNeeds(event.id)).toEqual([]);
    await generate(event.id);
    expect(await linesOf(event.id, "bar")).toEqual([]);
    // Nothing can be saved where nobody would see it.
    expect((await admin.call("PUT", `/api/events/${event.id}/drinks`, { packages: [] })).status).toBe(409);

    await setTab(event.id, "drinks", true);
    expect(await drinkNames(event.id)).toEqual(["Synthetic Bubbles", "Synthetic Toast"]);
    expect(await beoDrinks(event.id)).toEqual(["Synthetic Bubbles", "Synthetic Toast"]);
    expect(await barNeeds(event.id)).toEqual([[prosecco.id, 13]]);
    await generate(event.id);
    expect(await linesOf(event.id, "bar")).toEqual([["Synthetic prosecco", 13]]);
  });

  it("hides a removed Food tab's dishes from the kitchen and keeps them", async () => {
    const event = await newEvent(20);
    await addDish(event.id, "Synthetic tart");
    await setTab(event.id, "food", false);
    const menu = () => admin.send<KitchenMenu>("GET", `/api/events/${event.id}/kitchen-menu`);
    expect((await menu()).courses).toEqual([]);
    await setTab(event.id, "food", true);
    expect((await menu()).courses.flatMap((course) => course.lines).map((line) => line.name)).toEqual(["Synthetic tart"]);
  });

  it("refuses a change to a removed Food tab's dishes", async () => {
    const event = await newEvent(20);
    const lineOf = (menu: KitchenMenu, name: string) => menu.courses.flatMap((course) => course.lines).find((line) => line.name === name)!.id;
    const tart = lineOf(await addDish(event.id, "Synthetic flan"), "Synthetic flan");
    const gone = lineOf(await addDish(event.id, "Synthetic blancmange"), "Synthetic blancmange");
    const at = (lineId: string) => `/api/events/${event.id}/kitchen-menu/lines/${lineId}`;
    await admin.send("POST", `${at(gone)}/archive`, {});
    await setTab(event.id, "food", false);
    const stored = () => db.select().from(schema.kitchenMenuLines).where(inArray(schema.kitchenMenuLines.id, [tart, gone])).orderBy(schema.kitchenMenuLines.createdAt);
    const before = await stored();
    for (const [method, path, body] of [["PATCH", at(tart), { notes: "Synthetic note" }], ["POST", `${at(tart)}/archive`, {}], ["POST", `${at(gone)}/restore`, {}]] as const) {
      const refused = await admin.call(method, path, body);
      expect(refused.status, path).toBe(409);
      expect(await refused.json()).toMatchObject({ error: { code: "TAB_REMOVED" } });
    }
    expect(await stored()).toEqual(before);
  });

  it("records each change once in the event's History and leaves an open edit's version alone", async () => {
    const { event } = await withDrinks();
    const before = await admin.send<FlowEvent>("GET", `/api/events/${event.id}`);
    await setTab(event.id, "drinks", false);
    await setTab(event.id, "drinks", false);
    expect((await admin.send<FlowEvent>("GET", `/api/events/${event.id}`)).updatedAt).toBe(before.updatedAt);
    await setTab(event.id, "drinks", true);
    const history = await admin.send<EventActivity[]>("GET", `/api/events/${event.id}/activity?filter=menu`);
    expect(history.map((entry) => entry.changes)).toEqual([
      { drinksTab: { before: false, after: true } }, { drinksTab: { before: true, after: false } },
    ]);
  });

  it("lets only the people who edit the event change its tabs", async () => {
    const event = await newEvent(20);
    await db.update(schema.events).set({ productionLeadId: people.cook }).where(eq(schema.events.id, event.id));
    expect((await cook.call("PUT", `/api/events/${event.id}/tabs/drinks`, { on: true })).status).toBe(403);
    const seen = (await cook.send<EventCardState>("GET", `/api/events/${event.id}/cards`)).tabs.find((each) => each.tab === "food");
    expect(seen).toMatchObject({ on: true, canEdit: false });
    expect((await sue.call("PUT", `/api/events/${event.id}/tabs/decor`, { on: true })).status).toBe(404);
  });

  it("deletes a removed tab's rows for good when the event is Finished, and only those", async () => {
    const { event } = await withDrinks();
    await addDish(event.id, "Synthetic sorbet");
    await setTab(event.id, "drinks", false);
    await setStatus(event.id, "finished");
    expect(await db.select().from(schema.eventDrinks).where(eq(schema.eventDrinks.eventId, event.id))).toEqual([]);
    expect(await tabOf(event.id, "food")).toMatchObject({ on: true, rows: 1 });
    // Moving the event back doesn't bring them back, and neither does the tab.
    await setStatus(event.id, "preparation");
    await setTab(event.id, "drinks", true);
    expect(await drinkNames(event.id)).toEqual([]);
    // Finishing it again with nothing removed deletes nothing.
    await setStatus(event.id, "finished");
    expect(await tabOf(event.id, "food")).toMatchObject({ on: true, rows: 1 });
  });

  it("deletes a removed Food tab's dishes when the app finishes the event on its own", async () => {
    const event = await newEvent(20);
    await addDish(event.id, "Synthetic trifle");
    await setTab(event.id, "food", false);
    const { advanceEventStatus } = await import("../../../worker/records/events/events");
    await db.transaction((tx) => advanceEventStatus(tx, event.id, "finished"));
    const lines = await db.select({ id: schema.kitchenMenuLines.id }).from(schema.kitchenMenuLines)
      .innerJoin(schema.kitchenMenus, eq(schema.kitchenMenus.id, schema.kitchenMenuLines.menuId)).where(eq(schema.kitchenMenus.eventId, event.id));
    expect(lines).toEqual([]);
    const [entry] = await admin.send<EventActivity[]>("GET", `/api/events/${event.id}/activity?filter=menu`);
    expect(entry).toMatchObject({ automatic: true, changes: { foodRowsDeleted: { after: 1 } } });
  });

  it("turns a card switched off on an event into a removed tab with its rows kept", async () => {
    const { event } = await withDrinks();
    const shown = await newEvent(20);
    await db.insert(schema.eventCardChoices).values([
      { eventId: event.id, cardId: "drinks", shown: false },
      { eventId: shown.id, cardId: "drinks", shown: true },
      { eventId: shown.id, cardId: "kitchen-menu", shown: false },
      { eventId: shown.id, cardId: "staff", shown: false },
    ]);
    await runMigration("0234_flow_1036_menu_tab_choices");
    expect(await tabOf(event.id, "drinks")).toMatchObject({ on: false, rows: 2 });
    expect(await tabOf(event.id, "food")).toMatchObject({ on: true });
    expect(await barNeeds(event.id)).toEqual([]);
    expect(await tabOf(shown.id, "drinks")).toMatchObject({ on: true });
    expect(await tabOf(shown.id, "food")).toMatchObject({ on: false });
    expect((await db.select().from(schema.eventCardChoices)).map((row) => row.cardId)).toEqual(["staff"]);
  });

  it("turns Menu hidden by the Settings default into a removed Food tab, except where the event showed it", async () => {
    const [usual, shows, former, canceled, archived, internal] = await db.insert(schema.events).values([
      { title: "Synthetic usual", startsAt: new Date("2026-12-12T22:00:00Z") },
      { title: "Synthetic shown", startsAt: new Date("2026-12-12T22:00:00Z") },
      { title: "Synthetic former choice", startsAt: new Date("2026-12-12T22:00:00Z") },
      { title: "Synthetic canceled", startsAt: new Date("2026-12-12T22:00:00Z"), status: "canceled" as const },
      { title: "Synthetic archived", startsAt: new Date("2026-12-12T22:00:00Z"), archivedAt: new Date() },
      { title: "Synthetic internal", startsAt: new Date("2026-12-12T22:00:00Z"), internal: true },
    ]).returning();
    await db.insert(schema.eventCardChoices).values([
      { eventId: shows.id, cardId: "kitchen-menu", shown: true },
      { eventId: former.id, cardId: "kitchen-menu", shown: true, archivedAt: new Date() },
    ]);
    const left = await runMigrationWithDefaults("0234_flow_1036_menu_tab_choices", { hiddenEventCards: ["kitchen-menu", null, "staff"] });
    expect(left).toEqual({ hiddenEventCards: [null, "staff"] });
    const choices = await tabChoices();
    for (const event of [usual, former, canceled, archived, internal]) expect(choices.get(event.id), event.title).toEqual({ food: false });
    expect(choices.get(shows.id)).toEqual({});
  });

  it.each([[null], [{}], [[]], ["kitchen-menu"], [{ hiddenEventCards: null }], [{ hiddenEventCards: "kitchen-menu" }], [{ hiddenEventCards: { "kitchen-menu": true } }]])(
    "leaves every event its Food tab when the stored defaults are %j", async (value) => {
      const event = await newEvent(20);
      expect(await runMigrationWithDefaults("0234_flow_1036_menu_tab_choices", value)).toEqual(value);
      expect((await tabChoices()).get(event.id)).toEqual({});
    });
});

describe("a row added while its tab is being removed", () => {
  const dishIds: string[] = [];
  afterAll(async () => { if (dishIds.length) await db.delete(schema.recipes).where(inArray(schema.recipes.id, dishIds)); });

  it.each(["food", "drinks", "misc"] as const)("waits for the change and is refused (%s)", async (tab) => {
    const { event } = await withDrinks();
    const [dish] = await db.insert(schema.recipes).values({ name: `Synthetic ${tab} dish`, category: "Dessert" }).returning();
    dishIds.push(dish.id);
    const add = {
      food: () => admin.call("POST", `/api/events/${event.id}/kitchen-menu/lines`, { recipeId: dish.id }),
      drinks: () => admin.call("PUT", `/api/events/${event.id}/drinks`, { packages: [] }),
      misc: () => admin.call("POST", `/api/events/${event.id}/pull-list/lines`, { list: "misc", name: "Synthetic late line", quantity: 1 }),
    }[tab];
    // Someone else's removal, not committed until the add is waiting for it.
    const other = postgres(url, { max: 2 });
    try {
      let adding!: Promise<Response>;
      await other.begin(async (tx) => {
        await tx`update events set card_tabs = card_tabs || ${tx.json({ [tab]: false })} where id = ${event.id}`;
        adding = Promise.resolve(add());
        for (let tries = 0; tries < 100; tries += 1) {
          const [{ waiting }] = await other<{ waiting: number }[]>`select count(*)::int as waiting from pg_locks where not granted`;
          if (waiting) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      });
      expect((await adding).status).toBe(409);
    } finally {
      await other.end();
    }
    expect(await tabOf(event.id, tab)).toMatchObject({ on: false, rows: tab === "drinks" ? 2 : 0 });
  });
});

describe("the Pull List card's tabs", () => {
  const addLine = (eventId: string, list: "rental" | "bar" | "misc", name: string, quantity = 2, itemId?: string) =>
    admin.send<PullList>("POST", `/api/events/${eventId}/pull-list/lines`, { list, quantity, ...(itemId ? { itemId } : { name }) }, 201);
  const supplyNeeds = async (eventId: string) =>
    (await db.select().from(schema.eventRequirements).where(and(
      eq(schema.eventRequirements.eventId, eventId), eq(schema.eventRequirements.source, "supply"), isNull(schema.eventRequirements.archivedAt),
    ))).map((row) => [row.itemId, row.quantity]);

  it("generates every list at once and keeps a line added by hand", async () => {
    const { event } = await withDrinks();
    await addLine(event.id, "bar", "Synthetic hand line");
    await addLine(event.id, "misc", "Synthetic sign");
    const preview = await admin.send<{ changes: { kind: string; label: string }[] }>("POST", `/api/events/${event.id}/pull-list/regenerate/preview`, { discardEdits: true });
    expect(preview.changes.map((change) => change.kind)).toEqual(["added"]);
    await generate(event.id);
    expect(await linesOf(event.id, "bar")).toEqual(expect.arrayContaining([["Synthetic prosecco", 13], ["Synthetic hand line", 2]]));
    expect(await linesOf(event.id, "misc")).toEqual([["Synthetic sign", 2]]);
  });

  it("keeps a line already checked off, and its check, when generating again", async () => {
    const { event } = await withDrinks();
    await generate(event.id);
    const line = (await pullList(event.id)).lists.find((each) => each.list === "bar")!.lines[0];
    await admin.send("POST", `/api/events/${event.id}/pull-list/lines/${line.id}/status`, { status: "pulled" });
    await generate(event.id);
    const [again] = (await pullList(event.id)).lists.find((each) => each.list === "bar")!.lines;
    expect(again).toMatchObject({ id: line.id, status: "pulled" });
  });

  it("hides a removed list's lines, skips it when generating, and shows them once it is back", async () => {
    const { event } = await withDrinks();
    const [cups] = await insertItems(db, { kind: "consumable", subtype: "supply", name: "Synthetic cups", unit: "each" });
    await addLine(event.id, "misc", "", 4, cups.id);
    expect(await supplyNeeds(event.id)).toEqual([[cups.id, 4]]);
    await setTab(event.id, "misc", false);
    expect(await linesOf(event.id, "misc")).toEqual([]);
    expect(await supplyNeeds(event.id)).toEqual([]);
    expect((await admin.call("POST", `/api/events/${event.id}/pull-list/lines`, { list: "misc", name: "Synthetic late line" })).status).toBe(409);
    await setTab(event.id, "bar", false);
    await generate(event.id);
    expect((await pullList(event.id)).lists.map((each) => [each.list, each.hidden, each.lines.length])).toEqual([["rental", false, 0], ["bar", true, 0], ["misc", true, 0]]);
    await setTab(event.id, "misc", true);
    expect(await linesOf(event.id, "misc")).toEqual([["Synthetic cups", 4]]);
    // Bar doesn't depend on Drinks: the drinks stayed, and Generate fills Bar once it is back.
    expect(await drinkNames(event.id)).toHaveLength(2);
    await setTab(event.id, "bar", true);
    expect(await linesOf(event.id, "bar")).toEqual([]);
    await generate(event.id);
    expect(await linesOf(event.id, "bar")).toEqual([["Synthetic prosecco", 13]]);
  });

  it("leaves a removed list's own lines as they were when generating", async () => {
    const { event } = await withDrinks();
    await generate(event.id);
    const line = (await pullList(event.id)).lists.find((each) => each.list === "bar")!.lines[0];
    await admin.send("PATCH", `/api/events/${event.id}/pull-list/lines/${line.id}`, { quantity: 20 });
    await setTab(event.id, "bar", false);
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, { discardEdits: true });
    await setTab(event.id, "bar", true);
    expect(await linesOf(event.id, "bar")).toEqual([["Synthetic prosecco", 20]]);
  });

  it("deletes a removed list's lines when the event is Finished, and leaves the other lists", async () => {
    const event = await newEvent(20);
    await addLine(event.id, "misc", "Synthetic sign");
    await addLine(event.id, "rental", "Synthetic arch");
    await setTab(event.id, "misc", false);
    await setStatus(event.id, "finished");
    expect((await db.select().from(schema.pullListLines)).map((row) => row.name)).toEqual(["Synthetic arch"]);
    await setTab(event.id, "misc", true);
    expect(await linesOf(event.id, "misc")).toEqual([]);
  });

  it("turns a list hidden on an event, or by the Settings default, into a removed tab with its lines kept", async () => {
    const own = await newEvent(20);
    const usual = await newEvent(20);
    await addLine(own.id, "rental", "Synthetic arch");
    await addLine(usual.id, "misc", "Synthetic sign");
    await db.insert(schema.eventCardChoices).values([
      { eventId: own.id, cardId: "rental-pull-list", shown: false },
      { eventId: own.id, cardId: "misc-pull-list", shown: true },
    ]);
    expect(await runMigrationWithDefaults("0235_flow_1037_pull_list_tabs", { hiddenEventCards: ["misc-pull-list", "staff"] })).toEqual({ hiddenEventCards: ["staff"] });
    const choices = await tabChoices();
    expect(choices.get(own.id)).toEqual({ rental: false });
    expect(choices.get(usual.id)).toEqual({ misc: false });
    expect(await tabOf(usual.id, "misc")).toMatchObject({ on: false, rows: 1 });
  });

  it("takes only what counted off the event's supplies when a hidden list becomes a removed tab", async () => {
    const event = await newEvent(20);
    const [cups] = await insertItems(db, { kind: "consumable", subtype: "supply", name: "Synthetic cups", unit: "each" });
    const [kit] = await insertItems(db, { kind: "rental", subtype: "decor", name: "Synthetic toast kit" });
    await db.insert(schema.inventoryRentalDetails).values({ itemId: kit.id, components: [{ itemId: cups.id, quantity: 3 }] });
    const [service] = await insertItems(db, { kind: "service", subtype: null, name: "Synthetic setup" });
    await db.insert(schema.inventoryServiceDetails).values({ itemId: service.id, includes: [
      { itemId: cups.id, quantity: 5, basis: "per_event" as const }, { itemId: kit.id, quantity: 1, basis: "per_event" as const },
    ] });
    const [proposal] = await db.insert(schema.proposals).values({ leadId: await leadOfEvent(db, event.id), clientId, title: "Synthetic proposal", active: true }).returning();
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(), docx: { key: "k", fileName: "p.docx", contentType: "application/octet-stream", size: 1 },
    }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
    const line = { section: "", notes: "", sourceBlockId: null, notTracked: false };
    await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId: version.id, data: {
      versionId: version.id, totalCents: null, fields: {}, staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
      lines: [
        { ...line, id: "kit", kind: "decor" as const, name: kit.name, quantity: 2, catalogId: kit.id },
        { ...line, id: "setup", kind: "service" as const, name: service.name, quantity: 1, catalogId: service.id },
      ],
    } });
    await generate(event.id);
    await addLine(event.id, "bar", "", 20, cups.id);
    // 6 and 3 cups come with their kits; the service's 5 and the bar's 20 count.
    expect(await supplyNeeds(event.id)).toEqual([[cups.id, 25]]);
    await db.insert(schema.eventCardChoices).values({ eventId: event.id, cardId: "misc-pull-list", shown: false });
    await runMigration("0235_flow_1037_pull_list_tabs");
    expect(await tabOf(event.id, "misc")).toMatchObject({ on: false, rows: 3 });
    expect(await supplyNeeds(event.id)).toEqual([[cups.id, 20]]);
  });
});
