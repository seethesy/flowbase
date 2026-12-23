import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { BeoView } from "../../../shared/beo";
import type { HistoryEntry } from "../../../shared/audit";
import type { FlowEvent } from "../../../shared/core-records";
import type { GuestRestrictions, GuestRestrictionsInput } from "../../../shared/guest-restrictions";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { noteFromText } from "../../../shared/notes";
import type { StructuredBeo } from "../../../shared/structured-beo";

// An event's guest restrictions through the real API and database: the tags,
// the kitchen's line, none reported, who may save them, and what the kitchen
// event menu answers.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = { admin: "f9500000-0000-4000-8000-000000000001", cook: "f9500000-0000-4000-8000-000000000002" };
const as = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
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
const admin = as(people.admin, "admin");
const cook = as(people.cook, "kitchen_staff");

let eventId: string;
const read = async () => (await admin<FlowEvent>("GET", `/api/events/${eventId}`)).guestRestrictions as GuestRestrictions;
const save = async (change: Partial<GuestRestrictionsInput>, status = 200) => {
  const loadedAt = (await read()).updatedAt;
  return admin<FlowEvent>("PUT", `/api/events/${eventId}/guest-restrictions`,
    { allergies: [], dietary: [], detail: "", noneReported: false, loadedAt, ...change }, status);
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table marketing_orders, kitchen_menu_lines, kitchen_menus, recipes, audit_log, notes_docs, event_salespeople, events, users cascade`);
  await db.insert(schema.users).values([
    { id: people.admin, email: "admin@restrictions.example", name: "Sky Lee", role: "admin", mobile: "2025550100", status: "active" },
    { id: people.cook, email: "cook@restrictions.example", name: "Cook", role: "kitchen_staff", mobile: "2025550101", status: "active" },
  ]);
  const [event] = await db.insert(schema.events)
    .values({ title: "Synthetic gala", startsAt: new Date("2026-12-18T23:00:00Z"), status: "preparation" }).returning();
  eventId = event.id;
  await db.insert(schema.notesDocs).values({ title: "Event notes", content: noteFromText("Two guests are vegan"), eventId });
});
afterAll(async () => {
  await client.end();
});

describe("an event's guest restrictions", () => {
  it("start as not reviewed, and the event's notes are never read for them", async () => {
    expect(await read()).toEqual({ allergies: [], dietary: [], detail: "", noneReported: null, updatedAt: null });
  });

  it("save the tags and the detail, leave the notes alone and say what changed in the History", async () => {
    const [before] = await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.eventId, eventId));
    const saved = await save({ allergies: ["Peanuts", "Milk"], dietary: ["Vegan"], detail: "  Fry oil shared with shellfish " });
    expect(saved.guestRestrictions).toMatchObject({ allergies: ["Peanuts", "Milk"], dietary: ["Vegan"], detail: "Fry oil shared with shellfish", noneReported: null });
    expect(await read()).toEqual(saved.guestRestrictions);
    expect(await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.eventId, eventId))).toEqual([before]);
    const [entry] = await admin<HistoryEntry[]>("GET", `/api/events/${eventId}/history`);
    expect(Object.keys(entry.changes).sort()).toEqual(["guestAllergies", "guestDetail", "guestDietary"]);
  });

  it("keep who confirmed none reported, and drop it when a tag is added", async () => {
    const confirmed = (await save({ noneReported: true })).guestRestrictions!;
    expect(confirmed.noneReported).toEqual({ by: "Sky Lee", at: expect.any(String) });
    expect((await save({ noneReported: true, detail: "Asked twice" })).guestRestrictions!.noneReported).toEqual(confirmed.noneReported);
    await save({ noneReported: true, allergies: ["Milk"] }, 400);
    expect((await save({ allergies: ["Milk"] })).guestRestrictions!.noneReported).toBeNull();
    await expect(db.update(schema.events).set({ noRestrictionsAt: new Date() }).where(eq(schema.events.id, eventId))).rejects.toThrow();
  });

  it("take only active values of the Settings lists, and keep one archived since", async () => {
    await save({ allergies: ["Kiwi"] }, 400);
    // A dietary tag isn't an allergy.
    await save({ allergies: ["Vegan"] }, 400);
    const [kiwi] = await db.insert(schema.listValues).values({ listKey: "allergen", label: "Kiwi", sortOrder: 99 }).returning();
    try {
      await save({ allergies: ["Kiwi"] });
      await db.update(schema.listValues).set({ archivedAt: new Date() }).where(eq(schema.listValues.id, kiwi.id));
      expect((await save({ allergies: ["Kiwi"], dietary: ["Vegan"] })).guestRestrictions!.allergies).toEqual(["Kiwi"]);
    } finally {
      await db.delete(schema.listValues).where(eq(schema.listValues.id, kiwi.id));
    }
  });

  it("refuse a save over someone else's, and one from a role that only reads the event", async () => {
    await save({ allergies: ["Milk"] });
    const stale = { allergies: [], dietary: ["Vegan"], detail: "", noneReported: false, loadedAt: null };
    expect(await admin("PUT", `/api/events/${eventId}/guest-restrictions`, stale, 409)).toMatchObject({ error: { code: "STALE" } });
    // Another change to the event isn't a change to its restrictions.
    const { updatedAt } = await read();
    await db.update(schema.events).set({ dressCode: "Black" }).where(eq(schema.events.id, eventId));
    await admin("PUT", `/api/events/${eventId}/guest-restrictions`, { ...stale, loadedAt: updatedAt });
    await cook("PUT", `/api/events/${eventId}/guest-restrictions`, stale, 403);
  });
});

describe("the event's BEO", () => {
  it("has them in its document as they are now, keeps none of its own and logs a change", async () => {
    await admin("POST", `/api/events/${eventId}/beo`, {}, 201);
    const document = async () => (await admin<StructuredBeo>("GET", `/api/events/${eventId}/beo/structured`)).context.document.beo!;
    expect((await document()).restrictions).toEqual(await read());
    const logged = async () => (await admin<BeoView>("GET", `/api/events/${eventId}/beo`)).changes.filter((change) => change.fieldKey === "guest_restrictions");
    expect(await logged()).toEqual([]);
    await save({ allergies: ["Peanuts"], dietary: ["Vegan"], detail: "Synthetic: plate theirs first" });
    expect((await document()).restrictions).toEqual(await read());
    expect(await logged()).toMatchObject([{ fieldLabel: "Guest restrictions", from: "", to: "Allergies: Peanuts · Dietary: Vegan · Synthetic: plate theirs first" }]);
    const [row] = await db.select().from(schema.beos).where(eq(schema.beos.eventId, eventId));
    expect(JSON.stringify(row.document ?? {})).not.toContain("Peanuts");
  });
});

describe("the kitchen event menu", () => {
  it("answers the restrictions, each dish's servings, and how many notes there are and when they changed", async () => {
    await save({ allergies: ["Peanuts"], dietary: ["Vegan"] });
    const [rib, tart] = await db.insert(schema.recipes).values([
      { name: "Short rib", category: "Mains", allergens: ["Milk"], dietaryTags: ["Gluten-free"] },
      { name: "Pear tart", category: "Desserts" },
    ]).returning();
    const [menu] = await db.insert(schema.kitchenMenus).values({ eventId }).returning();
    await db.insert(schema.kitchenMenuLines).values([
      { menuId: menu.id, recipeId: rib.id, course: "Mains", plannedQuantity: 75 },
      { menuId: menu.id, recipeId: tart.id, course: "Sweets" },
    ]);
    const changed = new Date("2026-12-14T15:00:00Z");
    await db.insert(schema.notesDocs).values({ title: "Load-in", content: noteFromText("Use the side door"), eventId });
    // A personal note is its author's alone.
    await db.insert(schema.notesDocs).values({ title: "Mine", content: noteFromText("Private"), eventId, space: "personal", ownerId: people.admin });
    await db.execute(sql`alter table notes_docs disable trigger user`);
    await db.update(schema.notesDocs).set({ updatedAt: changed });
    await db.execute(sql`alter table notes_docs enable trigger user`);
    const page = await admin<KitchenEventMenu>("GET", `/api/kitchen/events/${eventId}`);
    expect(page.restrictions).toEqual(await read());
    expect(page.dishes.map((dish) => [dish.name, dish.servings, dish.allergens])).toEqual([["Short rib", 75, ["Milk"]], ["Pear tart", null, []]]);
    expect(page.notesSummary).toEqual({ count: 2, updatedAt: changed.toISOString() });
    expect(JSON.stringify(page)).not.toContain("Private");
  });
});
