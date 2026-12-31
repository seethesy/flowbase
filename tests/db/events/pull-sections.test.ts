import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Role } from "../../../shared/access";
import type { BeoView } from "../../../shared/beo";
import type { FlowEvent } from "../../../shared/core-records";
import type { DrinkPackage } from "../../../shared/drinks";
import { pullSections, type PullList, type PullListKey } from "../../../shared/pull-list";
import { insertItems } from "../../fixtures/inventory-tables";

// The sections of an event's pull lists against Postgres: added, named, moved and
// removed, lines moved among them, what Generate keeps and who may change them.
// Synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c5e70000-0000-4000-8000-000000000001",
  sue: "c5e70000-0000-4000-8000-000000000002",
  sal: "c5e70000-0000-4000-8000-000000000003",
  crew: "c5e70000-0000-4000-8000-000000000004",
};
const directory: [keyof typeof people, Role][] = [["admin", "admin"], ["sue", "sales_manager"], ["sal", "salesperson"], ["crew", "staff"]];
const as = (who: keyof typeof people) => {
  const [, role] = directory.find(([name]) => name === who)!;
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role, employmentType: "full_time" }) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = as("admin");
const shelfName = "synthetic sections shelf";
const tables = sql`truncate table marketing_orders, event_card_choices, event_drinks, food_packages, drink_packages, jobs, audit_log, consumable_allocations, event_requirements, event_bar_tiers, event_salespeople, events, clients, inventory_stock, stock_movements, inventory_consumable_details, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
let clientId = "";
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(directory.map(([name, role]) => ({
    id: people[name], email: `${name}@sections.example`, name, role, status: "active" as const, mobile: "555-0100",
  }))).onConflictDoNothing({ target: schema.users.id });
  [{ id: clientId }] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, shelfName));
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

const newEvent = async (title = "Synthetic gala") => {
  const event = await admin.send<FlowEvent>("POST", "/api/events", { title, clientId, date: "2026-12-12", startTime: "17:00", endTime: "22:00", guestCount: 100 }, 201);
  const path = `/api/events/${event.id}/pull-list`;
  const list = () => admin.send<PullList>("GET", path);
  return {
    id: event.id, path, list,
    line: (name: string, on: PullListKey = "rental") => admin.send<PullList>("POST", `${path}/lines`, { list: on, name, quantity: 1 }, 201),
    section: async (name: string, on: PullListKey = "rental") =>
      groupNamed(await admin.send<PullList>("POST", `${path}/groups`, { list: on, name }, 201), name, on).id,
    move: async (name: string, groupId: string | null, before: string | null = null) =>
      admin.send<PullList>("POST", `${path}/lines/${lineNamed(await list(), name).id}/move`, { groupId, before: before && lineNamed(await list(), before).id }),
  };
};
const partOf = (list: PullList, on: PullListKey) => list.lists.find((each) => each.list === on)!;
const groupNamed = (list: PullList, name: string, on: PullListKey = "rental") => partOf(list, on).groups.find((group) => group.name === name)!;
const lineNamed = (list: PullList, name: string) => list.lists.flatMap((each) => each.lines).find((line) => line.name === name)!;
// A list as it reads: [section, ...its lines], the lines without one first.
const read = (list: PullList, on: PullListKey = "rental") => pullSections(partOf(list, on)).map((section) => [section.name, ...section.lines.map((line) => line.name)]);

// Rentals split into Decor (Linen, Napkin) and Buffet (Lamp), with Arch and Chair above.
async function splitEvent() {
  const event = await newEvent();
  for (const name of ["Chair", "Arch", "Napkin", "Linen", "Lamp"]) await event.line(name);
  const decor = await event.section("Decor");
  const buffet = await event.section("Buffet");
  for (const name of ["Linen", "Napkin"]) await event.move(name, decor);
  await event.move("Lamp", buffet);
  return { event, decor, buffet };
}

describe("a pull list's sections", () => {
  it("are saved in order on their own list, and lines are moved into, out of and between them", async () => {
    const { event, decor, buffet } = await splitEvent();
    expect(read(await event.list())).toEqual([[null, "Chair", "Arch"], ["Decor", "Linen", "Napkin"], ["Buffet", "Lamp"]]);
    expect(partOf(await event.list(), "bar").groups).toEqual([]);
    await event.move("Napkin", buffet, "Lamp");
    await event.move("Arch", null, "Chair");
    const answer = await event.move("Linen", null);
    expect(read(answer)).toEqual([[null, "Arch", "Chair", "Linen"], ["Decor"], ["Buffet", "Napkin", "Lamp"]]);
    expect(read(await event.list())).toEqual(read(answer));
    // A section takes its lines with it.
    await admin.send("POST", `${event.path}/groups/${buffet}/move`, { before: decor });
    expect(read(await event.list())).toEqual([[null, "Arch", "Chair", "Linen"], ["Buffet", "Napkin", "Lamp"], ["Decor"]]);
  });

  it("have a name used once in a list, whatever its capitals, and a list can use another's", async () => {
    const { event, buffet } = await splitEvent();
    expect((await admin.call("POST", `${event.path}/groups`, { list: "rental", name: " decor " })).status).toBe(409);
    expect((await admin.call("PATCH", `${event.path}/groups/${buffet}`, { name: "DECOR" })).status).toBe(409);
    expect((await admin.call("POST", `${event.path}/groups`, { list: "rental", name: " " })).status).toBe(400);
    await event.section("Decor", "bar");
    const renamed = await admin.send<PullList>("PATCH", `${event.path}/groups/${buffet}`, { name: "Dessert Table" });
    expect(partOf(renamed, "rental").groups.map((group) => group.name)).toEqual(["Decor", "Dessert Table"]);
    // Its own name in other capitals is no second one.
    await admin.send("PATCH", `${event.path}/groups/${buffet}`, { name: "Dessert table" });
  });

  it("with a name of the event's own are on that event alone", async () => {
    const [one, other] = [await newEvent(), await newEvent("Synthetic picnic")];
    const booth = await one.section("Photo Booth");
    expect((await other.list()).lists.flatMap((each) => each.groups)).toEqual([]);
    // Nor can another event reach it.
    expect((await admin.call("DELETE", `${other.path}/groups/${booth}`)).status).toBe(404);
    await other.line("Easel");
    expect((await admin.call("POST", `${other.path}/lines/${lineNamed(await other.list(), "Easel").id}/move`, { groupId: booth, before: null })).status).toBe(400);
    expect(partOf(await one.list(), "rental").groups).toEqual([{ id: booth, name: "Photo Booth" }]);
  });

  it("keep their lines when they are removed: they go after the lines without a section", async () => {
    const { event, decor, buffet } = await splitEvent();
    expect(read(await admin.send<PullList>("DELETE", `${event.path}/groups/${decor}`))).toEqual([[null, "Chair", "Arch", "Linen", "Napkin"], ["Buffet", "Lamp"]]);
    await admin.send("DELETE", `${event.path}/groups/${buffet}`);
    expect(partOf(await event.list(), "rental").lines).toHaveLength(5);
  });

  it("take a new line at the end of the list, and lose one that goes to another list", async () => {
    const { event } = await splitEvent();
    expect(read(await event.line("Tray")).at(-1)).toEqual(["Buffet", "Lamp", "Tray"]);
    await admin.send("PATCH", `${event.path}/lines/${lineNamed(await event.list(), "Tray").id}`, { list: "misc" });
    const list = await event.list();
    expect(read(list, "misc")).toEqual([[null, "Tray"]]);
    expect(lineNamed(list, "Tray").groupId).toBeNull();
    // A line goes only into a section of its own list.
    expect((await admin.call("POST", `${event.path}/lines/${lineNamed(list, "Tray").id}/move`, { groupId: groupNamed(list, "Decor").id, before: null })).status).toBe(400);
  });

  it("are in the audit log as the list's names, and a line's move as its section and place", async () => {
    const { event, decor } = await splitEvent();
    await admin.send("DELETE", `${event.path}/groups/${decor}`);
    const [{ id: listId }] = await db.select().from(schema.pullLists).where(eq(schema.pullLists.eventId, event.id));
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "pull_list"), eq(schema.auditLog.entityId, listId))).orderBy(asc(schema.auditLog.createdAt));
    expect(JSON.stringify(audit.at(-1)!.changes)).toContain("rentalSections");
    expect(audit.at(-1)!.createdBy).toBe(people.admin);
    const moves = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "pull_list_line"), eq(schema.auditLog.entityId, lineNamed(await event.list(), "Lamp").id)));
    expect(moves.some((row) => JSON.stringify(row.changes).includes("Buffet"))).toBe(true);
  });

  it("show on the BEO in their lists, without the empty ones", async () => {
    const { event } = await splitEvent();
    await event.section("Transport");
    await admin.send("POST", `${event.path}/lines/${lineNamed(await event.list(), "Linen").id}/status`, { status: "loaded" });
    const { content } = await admin.send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(content.pullTables.map((table) => table.list)).toEqual(["rental"]);
    expect(content.pullTables[0].sections.map((section) => [section.name, ...section.lines.map((line) => line.name)]))
      .toEqual([[null, "Chair", "Arch"], ["Decor", "Linen", "Napkin"], ["Buffet", "Lamp"]]);
    expect(content.pullTables[0].sections[1].lines.map((line) => [line.pulled, line.loaded])).toEqual([[true, true], [false, false]]);
  });

  it("go with a removed list when the event is Finished", async () => {
    const { event } = await splitEvent();
    await event.section("Bar", "misc");
    await admin.send("PUT", `/api/events/${event.id}/tabs/rental`, { on: false });
    expect((await admin.call("POST", `${event.path}/groups`, { list: "rental", name: "Kitchen" })).status).toBe(409);
    expect((await db.select().from(schema.pullListGroups))).toHaveLength(3);
    await admin.send("POST", `/api/events/${event.id}/status`, { status: "finished", reason: "Synthetic reason" });
    expect((await db.select().from(schema.pullListGroups)).map((row) => [row.list, row.name])).toEqual([["misc", "Bar"]]);
  });
});

describe("Generate", () => {
  // Drinks come from what is in stock, so each has some.
  async function withDrinks() {
    const event = await newEvent();
    const [shelf] = await db.insert(schema.inventoryLocations).values({ name: shelfName, kind: "location" }).returning();
    const pack = async (name: string) => {
      const [item] = await insertItems(db, { kind: "consumable", subtype: "bar", name, unit: "each" });
      await db.insert(schema.inventoryStock).values({ itemId: item.id, sectionId: shelf.id, quantity: 20 });
      return (await admin.send<DrinkPackage>("POST", "/api/drink-packages", { name: `${name} package`, lines: [{ itemId: item.id, amount: { type: "fixed", value: 3 } }] }, 201)).id;
    };
    const [gin, prosecco] = [await pack("Synthetic gin"), await pack("Synthetic prosecco")];
    const pour = (...packages: string[]) => admin.send("PUT", `/api/events/${event.id}/drinks`, { packages: packages.map((packageId) => ({ packageId })) });
    const generate = (discardEdits = false) => admin.send<PullList>("POST", `${event.path}/regenerate`, { discardEdits, restoreRemoved: true });
    return { event, gin, prosecco, pour, generate };
  }

  it("keeps the sections and each kept line in its section, and puts the lines it adds in none", async () => {
    const { event, gin, prosecco, pour, generate } = await withDrinks();
    await pour(prosecco);
    await generate();
    const bar = await event.section("Bar", "bar");
    await event.section("Transport", "bar");
    await event.move("Synthetic prosecco", bar);
    await event.line("Synthetic hand line", "bar");
    await pour(prosecco, gin);
    const kept = [[null, "Synthetic gin"], ["Bar", "Synthetic prosecco"], ["Transport", "Synthetic hand line"]];
    expect(read(await generate(), "bar")).toEqual(kept);
    expect(read(await generate(true), "bar")).toEqual(kept);
    // A line that left and is made again is a new one.
    await pour(gin);
    expect(read(await generate(), "bar")[1]).toEqual(["Bar"]);
    await pour(prosecco, gin);
    expect(read(await generate(), "bar")).toEqual([[null, "Synthetic gin", "Synthetic prosecco"], ["Bar"], ["Transport", "Synthetic hand line"]]);
  });
});

describe("who changes sections", () => {
  const changes = (path: string, group: string, line: string): [string, string, unknown][] => [
    ["POST", `${path}/groups`, { list: "rental", name: "Kitchen" }],
    ["PATCH", `${path}/groups/${group}`, { name: "Lounge" }],
    ["POST", `${path}/groups/${group}/move`, { before: null }],
    ["POST", `${path}/lines/${line}/move`, { groupId: group, before: null }],
    ["DELETE", `${path}/groups/${group}`, undefined],
  ];

  it("lets the Sales Manager and the Salesperson, who add and remove lines", async () => {
    for (const who of ["sue", "sal"] as const) {
      const { event, decor } = await splitEvent();
      await db.update(schema.events).set({ assignedSalespersonId: people.sal }).where(eq(schema.events.id, event.id));
      const chair = lineNamed(await event.list(), "Chair").id;
      for (const [method, path, body] of changes(event.path, decor, chair))
        expect((await as(who).call(method, path, body)).ok, `${who}: ${method} ${path}`).toBe(true);
      expect(read(await event.list())).toEqual([[null, "Arch", "Linen", "Napkin", "Chair"], ["Buffet", "Lamp"], ["Kitchen"]]);
    }
  });

  it("shows them to someone who only checks lines off, and refuses each change", async () => {
    const { event, decor } = await splitEvent();
    const [shift] = await db.insert(schema.eventShifts).values({ eventId: event.id, kind: "event_day",
      startsAt: new Date("2026-12-12T21:00:00.000Z"), endsAt: new Date("2026-12-13T04:00:00.000Z") }).returning();
    await db.insert(schema.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: people.crew });
    await admin.send("PUT", `${event.path}/pullers`, { list: "rental", userIds: [people.crew] });
    const seen = await as("crew").send<PullList>("GET", event.path);
    const whole = [[null, "Chair", "Arch"], ["Decor", "Linen", "Napkin"], ["Buffet", "Lamp"]];
    expect(read(seen)).toEqual(whole);
    expect(seen.can).toMatchObject({ edit: false, check: true });
    for (const [method, path, body] of changes(event.path, decor, lineNamed(seen, "Chair").id))
      expect((await as("crew").call(method, path, body)).status, `${method} ${path}`).toBe(403);
    await as("crew").send("POST", `${event.path}/lines/${lineNamed(seen, "Linen").id}/status`, { status: "pulled" });
    expect(read(await event.list())).toEqual(whole);
  });
});
