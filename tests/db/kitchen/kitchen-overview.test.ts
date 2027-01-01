import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { KitchenEventMenu, KitchenEventMenus, KitchenOverview } from "../../../shared/kitchen-overview";
import { noteFromText } from "../../../shared/notes";
import { paragraphsDoc } from "../../../shared/rich-text-plain";
import { defaultMatrix, type Matrix } from "../../../shared/role-permissions";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Kitchen › Overview through the real API and
// database: which events show and their order, an event's Kitchen BEO,
// Display, and a line's Who, Progress and Notes.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "f2930000-0000-4000-8000-000000000001",
  lead: "f2930000-0000-4000-8000-000000000002",
  cook: "f2930000-0000-4000-8000-000000000003",
  chef: "f2930000-0000-4000-8000-000000000004",
  server: "f2930000-0000-4000-8000-000000000005",
  gone: "f2930000-0000-4000-8000-000000000006",
};
type Who = keyof typeof people;
const roles: Record<Who, Role> = {
  admin: "admin",
  lead: "kitchen_lead",
  cook: "kitchen_staff",
  chef: "staff",
  server: "staff",
  gone: "kitchen_staff",
};
const as = (who: Who, role: Role = roles[who]) => {
  const actor: Actor = { userId: people[who], role, employmentType: "full_time" };
  // The stored permissions matrix applies, so a test can change a role's levels.
  const app = createApp({ withDb, resolveActor: async () => actor, loadPolicy: true, isolateCaches: false });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      env,
    );
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
const admin = as("admin");
// Changes what a role may do.
const engineer = as("admin", "software_engineer");

const tables = sql`truncate table marketing_orders, kitchen_menu_lines, kitchen_menus, recipes, audit_log, notes_docs, event_salespeople, events, users cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    (Object.keys(people) as Who[]).map((who) => ({
      id: people[who],
      email: `${who}@kitchen.example`,
      name: who[0].toUpperCase() + who.slice(1),
      role: roles[who],
      mobile: "2025550100",
      status: who === "gone" ? ("deactivated" as const) : ("active" as const),
      // Who offers kitchen roles only: a Kitchen position isn't enough.
      positions: who === "chef" ? ["Kitchen prep"] : who === "server" ? ["Server"] : [],
    })),
  );
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const today = utcToBusinessTime(new Date()).date;
async function eventWithMenu(
  title: string,
  days: number,
  options: { status?: "pending" | "preparation" | "canceled"; start?: string; leaves?: string | null; archived?: boolean } = {},
) {
  const date = addLocalDays(today, days);
  const [event] = await db
    .insert(schema.events)
    .values({
      title,
      status: options.status ?? "preparation",
      startsAt: businessTimeToUtc(date, options.start ?? "18:00"),
      guestCount: 60,
      archivedAt: options.archived ? new Date() : null,
    })
    .returning();
  const [menu] = await db
    .insert(schema.kitchenMenus)
    .values({ eventId: event.id, leavesKitchenAt: options.leaves ? businessTimeToUtc(date, options.leaves) : null })
    .returning();
  return { event, menu };
}
const dish = async (name: string, allergens: string[] = []) =>
  (await db.insert(schema.recipes).values({ name, category: "Mains", allergens }).returning())[0];

const assigneesOf = async (lineId: string) =>
  (await db.select({ userId: schema.kitchenMenuLineAssignees.userId }).from(schema.kitchenMenuLineAssignees)
    .where(eq(schema.kitchenMenuLineAssignees.lineId, lineId))).map((row) => row.userId);

describe("Kitchen › Overview", () => {
  it("lists each qualifying event of the next 14 days once, in order, with its sales manager", async () => {
    const rib = await dish("Short rib", ["Milk"]);
    const late = await eventWithMenu("Late supper", 2, { start: "20:00" });
    const early = await eventWithMenu("Brunch", 2, { start: "10:00", leaves: "09:15" });
    const edge = await eventWithMenu("Edge of window", 14);
    await eventWithMenu("Too far", 15);
    await eventWithMenu("Canceled", 1, { status: "canceled" });
    await eventWithMenu("Archived", 1, { archived: true });
    await eventWithMenu("Pending", 3, { status: "pending" });
    await eventWithMenu("Tonight", 0, { start: "23:00" });
    // Several menu lines still make one row.
    for (const { menu } of [early, early, late])
      await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains" });
    await db.update(schema.events).set({ assignedSalespersonId: people.server }).where(eq(schema.events.id, edge.event.id));

    const overview = await admin<KitchenOverview>("GET", "/api/kitchen/overview");
    expect(overview.today).toBe(today);
    expect(overview.rows.map((row) => row.eventTitle)).toEqual(["Tonight", "Brunch", "Late supper", "Pending", "Edge of window"]);
    expect(overview.rows[1]).toEqual({
      eventId: early.event.id,
      eventTitle: "Brunch",
      date: addLocalDays(today, 2),
      // Food leaves the kitchen at 9:15; without that time, the event start.
      foodReadyTime: "09:15",
      salesManager: null,
      // Every salesperson, for the page's person bubbles.
      salespeople: [],
    });
    expect(overview.rows[2].foodReadyTime).toBe("20:00");
    expect(overview.rows[4].salesManager).toBe("Server");
    expect(overview.rows[4].salespeople).toEqual([{ id: people.server, name: "Server" }]);
  });

  it("the Kitchen BEO has the facts, restrictions, event notes, dishes and non-alcoholic drinks", async () => {
    const rib = await dish("Short rib", ["Milk"]);
    const { event, menu } = await eventWithMenu("Gala", 4, { leaves: "16:30" });
    const [venue] = await db.insert(schema.venues).values({ name: "Synthetic hall", address: "100 Synthetic Way" }).returning();
    await db.update(schema.events).set({
      servingsCount: 55, assignedSalespersonId: people.server, productionLeadId: people.lead, venueId: venue.id, endsAt: businessTimeToUtc(addLocalDays(today, 4), "22:00"),
    }).where(eq(schema.events.id, event.id));
    const [shift] = await db.insert(schema.eventShifts).values({ eventId: event.id, kind: "event_day", startsAt: event.startsAt, endsAt: businessTimeToUtc(addLocalDays(today, 4), "22:00") }).returning();
    await db.insert(schema.eventStaffSlots).values([
      { shiftId: shift.id, position: "Sous Chef", department: "kitchen", assigneeId: people.cook, sortOrder: 0 },
      { shiftId: shift.id, position: "Chef on site", department: "kitchen", assigneeId: people.chef, sortOrder: 1 },
      { shiftId: shift.id, position: "Chef on site", department: "kitchen", personName: "Ian or John", sortOrder: 2 },
      { shiftId: shift.id, position: "Chef on site", department: "kitchen", sortOrder: 3 },
    ]);
    await db.insert(schema.notesDocs).values({ title: "Event notes", content: noteFromText("Severe nut allergy: pack items separately"), eventId: event.id });
    await db.insert(schema.kitchenMenuLines).values([
      { menuId: menu.id, recipeId: rib.id, course: "Mains", notes: "Sauce on the side", display: "plated" },
      { menuId: menu.id, recipeId: rib.id, course: "Mains", archivedAt: new Date() },
    ]);
    const page = await admin<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`);
    expect(page).toMatchObject({
      eventId: event.id,
      title: "Gala",
      date: addLocalDays(today, 4),
      venue: "Synthetic hall",
      address: "100 Synthetic Way",
      foodReadyTime: "16:30",
      startTime: "18:00",
      endTime: "22:00",
      servings: 55,
      captain: "Lead",
      chef: "Chef, Ian or John",
      salesManager: "Server",
      restrictions: { allergies: [], dietary: [], detail: "", noneReported: null, updatedAt: null },
      eventNotes: paragraphsDoc("Severe nut allergy: pack items separately"),
      drinks: [],
    });
    expect(page.dishes).toEqual([{
      id: expect.any(String), recipeId: rib.id, name: "Short rib", course: "Mains", category: "Mains", display: "plated",
      allergens: ["Milk"], dietaryTags: [], servings: null, pieces: null, notes: "Sauce on the side", beoNote: "",
    }]);
    expect(JSON.stringify(page)).not.toMatch(/cost|price/i);

    // None entered.
    const other = await eventWithMenu("Picnic", 5);
    expect(await admin<KitchenEventMenu>("GET", `/api/kitchen/events/${other.event.id}`)).toMatchObject({
      eventNotes: null, venue: null, address: "", foodReadyTime: null, endTime: null, captain: null, chef: null,
    });
    await admin("GET", "/api/kitchen/events/00000000-0000-4000-8000-000000000000", undefined, 404);
  });

  // The notes of the event's BEO on the kitchen sheet; with no BEO
  // made in the BEO editor, each recipe's BEO note.
  const notedDishes = async () => {
    const rib = (await db.insert(schema.recipes).values({ name: "Short rib", category: "Mains", beoNote: "Sear hard" }).returning())[0];
    const tart = (await db.insert(schema.recipes).values({ name: "Pear tart", category: "Desserts", beoNote: "Dust with sugar" }).returning())[0];
    const { event, menu } = await eventWithMenu("Noted gala", 4);
    // One course, so the sheet lists them by when they were added: the rib first.
    await db.insert(schema.kitchenMenuLines).values([
      { menuId: menu.id, recipeId: rib.id, course: "Mains", createdAt: new Date("2026-01-01T12:00:00Z") },
      { menuId: menu.id, recipeId: tart.id, course: "Mains", createdAt: new Date("2026-01-01T12:00:01Z") },
    ]);
    return { rib, tart, event };
  };
  const beoDocument = (ribId: string, tartId: string) => structuredDocumentSchema.parse({
    documentType: "beo",
    templateId: "f2930000-0000-4000-8000-0000000000a1",
    templateVersionId: "f2930000-0000-4000-8000-0000000000a2",
    templateVersion: 1,
    catering: { menuItems: [
      { id: "m1", recipeId: ribId, name: "Short rib", group: "Entrées" },
      { id: "m2", recipeId: tartId, name: "Pear tart", group: "Desserts" },
    ] },
    beo: {
      // The tart's note was cleared on the BEO: no recipe note fills it.
      lineNotes: { "menu:m1": "Plate the jus last" },
      // A placeholder is no note.
      kitchenNotes: { Desserts: "Plate at 9", "Entrées": "Fire at 7", Other: "  ", Sides: "TBD" },
      timeline: [{ id: "t1", time: "18:00", what: "Synthetic doors open", who: "Captain" }],
    },
  });

  it("with no BEO made in the BEO editor, the sheet shows each recipe's BEO note", async () => {
    const { event } = await notedDishes();
    const page = await admin<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`);
    expect(page.dishes.map((dish) => [dish.name, dish.beoNote])).toEqual([["Short rib", "Sear hard"], ["Pear tart", "Dust with sugar"]]);
    expect(page.kitchenNotes).toEqual([]);
  });

  it("with a BEO, the sheet shows its line notes and each group's kitchen note in menu order", async () => {
    const { rib, tart, event } = await notedDishes();
    await db.insert(schema.beos).values({ eventId: event.id, document: beoDocument(rib.id, tart.id) });
    const page = await admin<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`);
    expect(page.dishes.map((dish) => [dish.name, dish.beoNote])).toEqual([["Short rib", "Plate the jus last"], ["Pear tart", ""]]);
    expect(page.kitchenNotes).toEqual([
      { group: "Entrées", note: "Fire at 7", recipeIds: [rib.id] },
      { group: "Desserts", note: "Plate at 9", recipeIds: [tart.id] },
    ]);
    // A deleted BEO is no BEO: the recipes' notes again.
    await db.update(schema.beos).set({ archivedAt: new Date() }).where(eq(schema.beos.eventId, event.id));
    expect((await admin<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`)).dishes[0].beoNote).toBe("Sear hard");
  });

  it("a role that reads the kitchen menu but not BEOs sees the notes on the sheet and nothing else of the BEO", async () => {
    const { rib, tart, event } = await notedDishes();
    await db.insert(schema.beos).values({ eventId: event.id, document: beoDocument(rib.id, tart.id) });
    const matrix: Matrix = { ...defaultMatrix, kitchen_staff: { ...defaultMatrix.kitchen_staff, events: "read", beos: "none" } };
    await engineer("PUT", "/api/permissions", { matrix });
    try {
      const cook = as("cook");
      await cook("GET", `/api/events/${event.id}/beo`, undefined, 403);
      await cook("GET", `/api/events/${event.id}/beo/structured`, undefined, 403);
      const page = await cook<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`);
      expect(page.dishes[0].beoNote).toBe("Plate the jus last");
      expect(page.kitchenNotes.map((note) => note.note)).toEqual(["Fire at 7", "Plate at 9"]);
      expect(JSON.stringify(page)).not.toContain("Synthetic doors open");
    } finally {
      await engineer("PUT", "/api/permissions", { matrix: defaultMatrix });
    }
  });

  it("Display saves on a kitchen line without marking a generated line edited, and only the listed values", async () => {
    const rib = await dish("Short rib");
    const { event, menu } = await eventWithMenu("Gala", 4);
    const [line] = await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains", sourceKey: "line:1" }).returning();
    await admin("PATCH", `/api/events/${event.id}/kitchen-menu/lines/${line.id}`, { display: "passed" });
    const [stored] = await db.select().from(schema.kitchenMenuLines).where(eq(schema.kitchenMenuLines.id, line.id));
    expect(stored).toMatchObject({ display: "passed", edited: false });
    await admin("PATCH", `/api/events/${event.id}/kitchen-menu/lines/${line.id}`, { display: "family style" }, 400);
    await expect(db.update(schema.kitchenMenuLines).set({ display: "family style" }).where(eq(schema.kitchenMenuLines.id, line.id))).rejects.toThrow();
    await admin("PATCH", `/api/events/${event.id}/kitchen-menu/lines/${line.id}`, { display: "" });
    expect((await admin<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`)).dishes[0].display).toBe("");
  });

  it("Undo puts a removed dish back on the menu, once", async () => {
    const rib = await dish("Short rib");
    const { event, menu } = await eventWithMenu("Gala", 4);
    const [line] = await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains" }).returning();
    const lines = async () => (await db.select().from(schema.kitchenMenuLines).where(eq(schema.kitchenMenuLines.id, line.id)))[0];
    await admin("POST", `/api/events/${event.id}/kitchen-menu/lines/${line.id}/archive`, {});
    expect((await lines()).archivedAt).not.toBeNull();
    await admin("POST", `/api/events/${event.id}/kitchen-menu/lines/${line.id}/restore`, {});
    expect((await lines()).archivedAt).toBeNull();
    // A second Undo changes nothing; another event's line is not found.
    await admin("POST", `/api/events/${event.id}/kitchen-menu/lines/${line.id}/restore`, {});
    const other = await eventWithMenu("Picnic", 5);
    await admin("POST", `/api/events/${other.event.id}/kitchen-menu/lines/${line.id}/restore`, {}, 404);
  });

  it("saves several kitchen staff in Who, and keeps them", async () => {
    const rib = await dish("Short rib");
    const { menu } = await eventWithMenu("Gala", 4);
    const [line] = await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains" }).returning();

    // The Admin edits the kitchen menu of any event (the Kitchen Lead only of
    // events they are staffed on).
    expect(await admin("PATCH", `/api/kitchen/lines/${line.id}`, { assigneeIds: [people.cook, people.lead] })).toEqual({
      lineId: line.id,
      assigneeIds: [people.cook, people.lead],
      progress: "not_started",
      notes: "",
    });
    expect((await assigneesOf(line.id)).sort()).toEqual([people.cook, people.lead].sort());
    const [stored] = await db.select().from(schema.kitchenMenuLines).where(eq(schema.kitchenMenuLines.id, line.id));
    expect(stored).toMatchObject({ edited: false });

    // Not kitchen staff (a Kitchen position isn't enough), or no longer active.
    await admin("PATCH", `/api/kitchen/lines/${line.id}`, { assigneeIds: [people.server] }, 400);
    await admin("PATCH", `/api/kitchen/lines/${line.id}`, { assigneeIds: [people.chef] }, 400);
    await admin("PATCH", `/api/kitchen/lines/${line.id}`, { assigneeIds: [people.gone] }, 400);
    // Taking one off, then clearing it.
    expect((await admin<{ assigneeIds: string[] }>("PATCH", `/api/kitchen/lines/${line.id}`, { assigneeIds: [people.lead] })).assigneeIds).toEqual([people.lead]);
    await admin("PATCH", `/api/kitchen/lines/${line.id}`, { assigneeIds: [] });
    expect(await assigneesOf(line.id)).toEqual([]);
    // Every change is audit-logged.
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, line.id));
    expect(audit).toHaveLength(3);
  });

  it("Progress takes the three choices and Notes saves", async () => {
    const rib = await dish("Short rib");
    const { menu } = await eventWithMenu("Gala", 4);
    const [line] = await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains" }).returning();
    for (const progress of ["in_progress", "done", "not_started"] as const)
      expect((await admin<{ progress: string }>("PATCH", `/api/kitchen/lines/${line.id}`, { progress })).progress).toBe(progress);
    await admin("PATCH", `/api/kitchen/lines/${line.id}`, { progress: "started" }, 400);
    await admin("PATCH", `/api/kitchen/lines/${line.id}`, { notes: "  Plate at 6:15  " });
    const [row] = await db.select().from(schema.kitchenMenuLines).where(eq(schema.kitchenMenuLines.id, line.id));
    expect(row).toMatchObject({ notes: "Plate at 6:15", progress: "not_started" });
    // The database refuses a progress it doesn't know.
    await expect(db.update(schema.kitchenMenuLines).set({ progress: "started" as never }).where(eq(schema.kitchenMenuLines.id, line.id))).rejects.toThrow();
  });

  it("refuses writes to people who can't edit the kitchen menu", async () => {
    const rib = await dish("Short rib");
    const { menu } = await eventWithMenu("Gala", 4);
    const [line] = await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains" }).returning();
    await as("server")("PATCH", `/api/kitchen/lines/${line.id}`, { assigneeIds: [people.cook] }, 403);
    await as("server")("PATCH", `/api/kitchen/lines/${line.id}`, { progress: "done" }, 403);
    await as("server")("PATCH", `/api/kitchen/lines/${line.id}`, { notes: "x" }, 403);
  });

  it("migration 0104 moved In charge into Who", async () => {
    const rib = await dish("Short rib");
    const { menu } = await eventWithMenu("Gala", 4);
    const [line] = await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains", inChargeStaffId: people.cook }).returning();
    // Re-run the migration's statement on a line that has In charge.
    const migration = (await import("node:fs")).readFileSync("drizzle/0104_flow_404_in_charge_to_who.sql", "utf8");
    await db.execute(sql.raw(migration));
    await db.execute(sql.raw(migration));
    expect(await assigneesOf(line.id)).toEqual([people.cook]);
    expect(await db.select().from(schema.kitchenMenuLineAssignees).where(eq(schema.kitchenMenuLineAssignees.lineId, line.id))).toHaveLength(1);
  });
});

describe("Kitchen › Menus' Event menus", () => {
  it("lists each upcoming event whose kitchen menu has a dish, by date, with its dish count", async () => {
    const rib = await dish("Short rib");
    const soup = await dish("Squash soup");
    const later = await eventWithMenu("Far gala", 40);
    const soon = await eventWithMenu("Brunch", 1);
    const past = await eventWithMenu("Yesterday", -1);
    await eventWithMenu("No dishes yet", 2);
    const lost = await eventWithMenu("Canceled", 3, { status: "canceled" });
    const gone = await eventWithMenu("Archived", 3, { archived: true });
    for (const { menu } of [later, soon, soon, past, lost, gone])
      await db.insert(schema.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains" });
    // An archived line isn't a dish.
    await db.insert(schema.kitchenMenuLines).values({ menuId: later.menu.id, recipeId: soup.id, course: "Soups", archivedAt: new Date() });

    const { rows } = await admin<KitchenEventMenus>("GET", "/api/kitchen/menus");
    expect(rows.map((row) => [row.eventTitle, row.dishes])).toEqual([["Brunch", 2], ["Far gala", 1]]);
    expect(rows[0]).toMatchObject({ eventId: soon.event.id, date: addLocalDays(today, 1) });
    expect(Number.isNaN(Date.parse(rows[0].updatedAt))).toBe(false);
  });
});
