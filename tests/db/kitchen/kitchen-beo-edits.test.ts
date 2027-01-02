import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Actor, Role } from "../../../shared/access";
import type { EventActivity } from "../../../shared/event-activity";
import { addedKey, kitchenBeo } from "../../../shared/kitchen-beo";
import { noKitchenChanges, type KitchenBeoChanges } from "../../../shared/kitchen-beo-changes";
import { addDish, resetLine, setLine, setTag } from "../../../shared/kitchen-beo-edits";
import type { KitchenMenu } from "../../../shared/kitchen-menu";
import type { KitchenEventMenu, KitchenOverview } from "../../../shared/kitchen-overview";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { createApp } from "../../../worker/app";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";

// Changing an event's Kitchen BEO by hand, through the real API and database: what
// is stored, who may, what stays as the event has it, and a save over a newer one.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);

const people = {
  admin: "f2980000-0000-4000-8000-000000000001",
  lead: "f2980000-0000-4000-8000-000000000002",
  cook: "f2980000-0000-4000-8000-000000000003",
};
type Who = keyof typeof people;
const roles: Record<Who, Role> = { admin: "admin", lead: "kitchen_lead", cook: "kitchen_staff" };
const as = (who: Who) => {
  const actor: Actor = { userId: people[who], role: roles[who], employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor, loadPolicy: true, isolateCaches: false });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      { ASSETS: { fetch } },
    );
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
const [admin, lead, cook] = [as("admin"), as("lead"), as("cook")];

const tables = sql`truncate table kitchen_beo_edits, marketing_orders, kitchen_menu_lines, kitchen_menus, recipes, audit_log, notes_docs, event_salespeople, events, users cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values((Object.keys(people) as Who[]).map((who) => ({
    id: people[who], email: `${who}@kitchen-beo.example`, name: who[0].toUpperCase() + who.slice(1), role: roles[who], mobile: "2025550100", status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

async function gala() {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 4);
  const [event] = await db.insert(schema.events).values({ title: "Gala", status: "preparation", startsAt: businessTimeToUtc(date, "18:00"), guestCount: 240 }).returning();
  // The kitchen opens the events it works on.
  const [shift] = await db.insert(schema.eventShifts).values({ eventId: event.id, kind: "event_day", startsAt: event.startsAt, endsAt: businessTimeToUtc(date, "22:00") }).returning();
  await db.insert(schema.eventStaffSlots).values([people.lead, people.cook].map((assigneeId, sortOrder) => ({ shiftId: shift.id, position: "Sous Chef", department: "kitchen" as const, assigneeId, sortOrder })));
  const [menu] = await db.insert(schema.kitchenMenus).values({ eventId: event.id, leavesKitchenAt: businessTimeToUtc(date, "16:30") }).returning();
  const [rib, tart, soup] = await db.insert(schema.recipes).values([
    { name: "Short rib", category: "Mains" as const, allergens: ["Milk"] },
    { name: "Pear tart", category: "Desserts" as const },
    { name: "Leek soup", category: "Starters" as const, allergens: ["Milk"] },
  ]).returning();
  const [line, other] = await db.insert(schema.kitchenMenuLines).values([
    { menuId: menu.id, recipeId: rib.id, course: "Mains", plannedQuantity: 240, createdAt: new Date("2026-01-01T12:00:00Z") },
    { menuId: menu.id, recipeId: tart.id, course: "Mains", plannedQuantity: 240, createdAt: new Date("2026-01-01T12:00:01Z") },
  ]).returning();
  const path = `/api/kitchen/events/${event.id}`;
  const page = (who = admin) => who<KitchenEventMenu>("GET", path);
  const save = (from: KitchenEventMenu, changes: KitchenBeoChanges, { who = admin, status = 200, foodReady }: { who?: typeof admin; status?: number; foodReady?: { value: string | null; event: string | null } } = {}) =>
    who<KitchenEventMenu>("PUT", path, { changes, loadedAt: from.edits.updatedAt, ...(foodReady && { foodReady }) }, status);
  const lines = (menu: KitchenEventMenu) => kitchenBeo(menu, { changes: menu.edits.changes }).courses.flatMap((course) => course.lines);
  return { event, line, other, soup, page, save, lines };
}

describe("the Kitchen BEO changed by hand", () => {
  it("keeps the kitchen's values on the Kitchen BEO and nowhere else", async () => {
    const { event, line, soup, page, save, lines } = await gala();
    await db.insert(schema.beos).values({ eventId: event.id, document: structuredDocumentSchema.parse({
      documentType: "beo", templateId: "f2980000-0000-4000-8000-0000000000b1", templateVersionId: "f2980000-0000-4000-8000-0000000000b2", templateVersion: 1,
      catering: { menuItems: [] }, beo: { lineNotes: {}, kitchenNotes: {}, timeline: [] },
    }) });
    // All that reads the event's dishes outside the Kitchen BEO.
    const elsewhere = async () => ({
      menu: await admin<KitchenMenu>("GET", `/api/events/${event.id}/kitchen-menu`),
      requirements: await admin("GET", `/api/events/${event.id}/requirements`),
      lines: await db.select().from(schema.kitchenMenuLines).orderBy(schema.kitchenMenuLines.createdAt),
      beos: await db.select({ id: schema.beos.id, document: schema.beos.document }).from(schema.beos).where(eq(schema.beos.eventId, event.id)),
    });
    const before = await elsewhere();
    const opened = await page();
    expect(opened.edits).toEqual({ changes: noKitchenChanges, updatedAt: null });

    const added = "f2980000-0000-4000-8000-0000000000a1";
    const saved = await save(opened, addDish(setLine(opened, opened.edits.changes, line.id, { amount: { quantity: "260" } }), { id: added, course: "Mains", recipeId: soup.id, name: "Leek soup" }));
    expect(saved).toEqual(await page());
    expect(lines(saved).map((each) => [each.key, each.name, each.quantity, each.edited, each.added])).toEqual([
      [line.id, "Short rib", "260", true, false], [expect.any(String), "Pear tart", "240", false, false], [addedKey(added), "Leek soup", "TBD", false, true],
    ]);
    // The recipe's tags come from the recipe, whatever the client sent.
    expect(lines(saved)[2].tags.map((tag) => tag.label)).toEqual(["Milk"]);
    // The event's own values are still on the page, under the kitchen's.
    expect(saved.dishes.map((dish) => [dish.name, dish.servings])).toEqual([["Short rib", 240], ["Pear tart", 240]]);
    expect(await elsewhere()).toEqual(before);

    const reset = await save(saved, resetLine(saved.edits.changes, line.id));
    expect(lines(reset)[0]).toMatchObject({ quantity: "240", edited: false });
  });

  it("shows the event's later value beside the kitchen's, follows it where nothing was changed, and lets a removed dish go", async () => {
    const { event, line, other, page, save, lines } = await gala();
    const opened = await page();
    await save(opened, setLine(opened, opened.edits.changes, line.id, { amount: { quantity: "260" } }));
    await db.update(schema.kitchenMenuLines).set({ plannedQuantity: 300 });
    const later = await page();
    expect(lines(later).map((each) => [each.quantity, each.event])).toEqual([["260", ["300 servings"]], ["300", []]]);

    await admin("POST", `/api/events/${event.id}/kitchen-menu/lines/${line.id}/archive`, {});
    const without = await page();
    expect(lines(without).map((each) => each.name)).toEqual(["Pear tart"]);
    // The next save forgets what was changed on it.
    const saved = await save(without, setLine(without, without.edits.changes, other.id, { name: "Plum tart" }));
    expect(Object.keys(saved.edits.changes.lines)).toEqual([other.id]);
  });

  it("is for who may change the event's kitchen menu; others read it with its changes", async () => {
    const { line, page, save, lines } = await gala();
    const opened = await page(lead);
    const change = setLine(opened, opened.edits.changes, line.id, { notes: "Sauce apart" });
    await save(opened, change, { who: cook, status: 403 });
    expect((await page(cook)).edits.updatedAt).toBeNull();
    await save(opened, change, { who: lead });
    expect(lines(await page(cook))[0]).toMatchObject({ notes: "Sauce apart", edited: true });
  });

  it("refuses a save over a newer one, which stays", async () => {
    const { line, page, save, lines } = await gala();
    const opened = await page();
    const mine = setLine(opened, opened.edits.changes, line.id, { amount: { quantity: "260" } });
    const theirs = await save(opened, setLine(opened, opened.edits.changes, line.id, { amount: { quantity: "280" } }), { who: lead });
    expect(await save(opened, mine, { status: 409 })).toMatchObject({ error: { code: "STALE" } });
    expect(await page()).toEqual(theirs);
    // Over the version it was made from, it goes through.
    expect(lines(await save(theirs, mine))[0].quantity).toBe("260");
  });

  it("writes Food Ready By as the event's one time, unless it changed since", async () => {
    const { event, line, page, save } = await gala();
    const opened = await page();
    const saved = await save(opened, noKitchenChanges, { foodReady: { value: "16:45", event: "16:30" } });
    expect(saved.foodReadyTime).toBe("16:45");
    expect((await admin<KitchenMenu>("GET", `/api/events/${event.id}/kitchen-menu`)).leavesKitchenTime).toBe("16:45");
    expect((await admin<KitchenOverview>("GET", "/api/kitchen/overview")).rows.map((row) => row.foodReadyTime)).toEqual(["16:45"]);

    await admin("PUT", `/api/events/${event.id}/kitchen-menu/times`, { leavesKitchenTime: "17:00" });
    const change = setLine(saved, noKitchenChanges, line.id, { name: "Brisket" });
    await save(saved, change, { foodReady: { value: "15:00", event: "16:45" }, status: 409 });
    // Nothing of a refused save is kept.
    expect(await page()).toMatchObject({ foodReadyTime: "17:00", edits: { changes: noKitchenChanges } });
  });

  it("names who took a recipe's allergen off, and takes only tags of the company's lists", async () => {
    const { line, page, save, lines } = await gala();
    const opened = await page();
    const milk = { tone: "allergy", label: "Milk" } as const;
    const forged: KitchenBeoChanges = { ...noKitchenChanges, lines: { [line.id]: { removedTags: [{ ...milk, by: "Somebody Else" }] } } };
    const saved = await save(opened, forged, { who: lead });
    expect(lines(saved)[0]).toMatchObject({ tags: [], removedAllergens: [{ label: "Milk", by: "Lead" }] });
    const soy = await save(saved, setTag(saved, saved.edits.changes, line.id, { tone: "allergy", label: "Soy" }, true));
    expect(lines(soy)[0]).toMatchObject({ removedAllergens: [{ by: "Lead" }], tags: [{ label: "Soy" }] });
    await save(soy, setTag(soy, soy.edits.changes, line.id, { tone: "allergy", label: "Moon dust" }, true), { status: 400 });
  });

  it("puts each save in the event's history with what it changed", async () => {
    const { event, line, page, save } = await gala();
    const opened = await page();
    await save(opened, setLine(opened, opened.edits.changes, line.id, { amount: { quantity: "260" } }), { who: lead, foodReady: { value: "16:45", event: "16:30" } });
    const entries = (await admin<EventActivity[]>("GET", `/api/events/${event.id}/activity?filter=menu`)).filter((entry) => entry.record === "kitchen_beo");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "menu", action: "update", automatic: false, actorName: "Lead" });
    expect(entries[0].changes).toEqual({
      "amount:Short rib": { before: "240 servings", after: "260 servings" }, "foodReadyBy:": { before: "16:30", after: "16:45" },
    });
  });
});
