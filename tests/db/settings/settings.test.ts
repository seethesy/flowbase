import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, eq, inArray } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import {
  addListValue,
  assertListLabels,
  deleteArchivedListValues,
  deleteListValue,
  getCachedSettings,
  getSettings,
  invalidateSettings,
  SETTINGS_TTL_MS,
  orderListValues,
  renameListValue,
  setListValueArchived,
  updateSetting,
} from "../../../worker/records/settings/settings";
import { recentChanges } from "../../../worker/records/settings/recent-changes";
import {
  defaultBusinessDefaults,
  defaultCompanyProfile,
  defaultListValues,
  listKeys,
  listOptions,
} from "../../../shared/settings";
import type { Actor } from "../../../shared/access";
import { isPermanentDelete } from "../../../shared/audit";
import { getEvent } from "../../../worker/records/events/events";

if (!process.env.DATABASE_URL)
  throw new Error("DATABASE_URL must point to disposable CI Postgres.");
const connection = postgres(process.env.DATABASE_URL, { max: 1 });
const db = drizzle(connection, { schema });
const admin: Actor = {
  userId: "41000000-0000-4000-8000-000000000001",
  role: "admin",
};
// dress_code starts empty, so this file owns every value in it; seeded lists are
// only read, or given a value the test takes out again, which keeps the other
// DB test files independent of this one.
const scratch = "dress_code" as const;

const cleanUp = async () => {
  await db.delete(schema.listValues).where(eq(schema.listValues.listKey, scratch));
  await db.delete(schema.settings);
  // Every kind of entry Recent Changes lists, whichever file wrote it.
  await db
    .delete(schema.auditLog)
    .where(inArray(schema.auditLog.entityType, ["setting", "list_value", "skill", "skill_category", "user", "attachment"]));
};
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(cleanUp);
afterAll(async () => {
  await cleanUp();
  await connection.end();
});

it("starts with the seeded lists and the built-in defaults", async () => {
  const settings = await getSettings(db);
  expect(settings.company).toEqual(defaultCompanyProfile);
  expect(settings.defaults).toEqual(defaultBusinessDefaults);
  expect(settings.defaults.idleCutoffMinutes).toBe(5);
  for (const key of listKeys)
    expect(
      settings.lists[key].map((value) => value.label),
      key,
    ).toEqual(defaultListValues[key]);
  expect(settings.lists.staff_position).toHaveLength(10);
  expect(settings.lists.vehicle.map((v) => v.label)).toEqual([
    "Truck 1",
    "Truck 2",
    "Truck 3",
  ]);
});

it("makes an added value available at once and keeps archived values off new choices", async () => {
  const gala = await addListValue(db, admin, scratch, "Gala");
  const brunch = await addListValue(db, admin, scratch, "Brunch");
  expect([gala.sortOrder, brunch.sortOrder]).toEqual([0, 1]);
  // Available to forms on the next read, no deploy.
  expect((await getSettings(db)).lists[scratch].map((v) => v.label)).toEqual([
    "Gala",
    "Brunch",
  ]);
  await expect(addListValue(db, admin, scratch, "gala")).rejects.toMatchObject({
    status: 409,
    code: "ALREADY_EXISTS",
  });
  const archived = await setListValueArchived(db, admin, gala.id, true);
  expect(archived.archived).toBe(true);
  // An old record keeps its archived value; new picks can't use it.
  const lists = (await getSettings(db)).lists[scratch];
  expect(listOptions(lists, "Gala")).toEqual([
    { label: "Brunch", archived: false },
    { label: "Gala", archived: true },
  ]);
  expect(listOptions(lists).map((o) => o.label)).toEqual(["Brunch"]);
  await expect(
    assertListLabels(db, scratch, ["Gala"]),
  ).rejects.toMatchObject({ status: 400, code: "INVALID_VALUE" });
  await expect(assertListLabels(db, scratch, ["Gala"], ["Gala"])).resolves.toBeUndefined();
  await expect(assertListLabels(db, scratch, ["Brunch"])).resolves.toBeUndefined();
  // An archived label can be added again; restoring the old one then conflicts.
  await addListValue(db, admin, scratch, "Gala");
  await expect(setListValueArchived(db, admin, gala.id, false)).rejects.toMatchObject({
    status: 409,
  });
});

it("renames and reorders values, refusing values from another list", async () => {
  const a = await addListValue(db, admin, scratch, "Apps");
  const b = await addListValue(db, admin, scratch, "Mains");
  const c = await addListValue(db, admin, scratch, "Desserts");
  expect((await renameListValue(db, admin, a.id, "Appetizers")).label).toBe("Appetizers");
  await expect(renameListValue(db, admin, b.id, "appetizers")).rejects.toMatchObject({
    status: 409,
  });
  const ordered = await orderListValues(db, admin, scratch, [c.id, a.id]);
  expect(ordered.map((v) => v.label)).toEqual(["Desserts", "Appetizers", "Mains"]);
  const [truck] = (await getSettings(db)).lists.vehicle;
  await expect(
    orderListValues(db, admin, scratch, [truck.id]),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    orderListValues(db, admin, scratch, [a.id, a.id]),
  ).rejects.toMatchObject({ status: 400 });
});

it("deletes an archived value for good, and refuses one that isn't archived", async () => {
  const gala = await addListValue(db, admin, scratch, "Gala");
  await expect(deleteListValue(db, admin, gala.id)).rejects.toMatchObject({ status: 409, code: "NOT_ARCHIVED" });
  await setListValueArchived(db, admin, gala.id, true);
  await deleteListValue(db, admin, gala.id);
  expect((await getSettings(db)).lists[scratch]).toEqual([]);
  await expect(setListValueArchived(db, admin, gala.id, false)).rejects.toMatchObject({ status: 404 });
  await expect(deleteListValue(db, admin, gala.id)).rejects.toMatchObject({ status: 404 });
  // A built-in value is never archived, so it is never deleted.
  const internal = (await getSettings(db)).lists.event_type.find((value) => value.builtIn)!;
  await expect(setListValueArchived(db, admin, internal.id, true)).rejects.toMatchObject({ status: 400 });
  await expect(deleteListValue(db, admin, internal.id)).rejects.toMatchObject({ status: 409 });
});

it("deletes every archived value of one list at once", async () => {
  await addListValue(db, admin, scratch, "Black Tie");
  for (const label of ["Denim", "Festive", "Resort"]) {
    const value = await addListValue(db, admin, scratch, label);
    await setListValueArchived(db, admin, value.id, true);
  }
  const vehicles = (await getSettings(db)).lists.vehicle.length;
  expect(await deleteArchivedListValues(db, admin, scratch)).toEqual({ deleted: 3 });
  const { lists } = await getSettings(db);
  expect(lists[scratch].map((value) => value.label)).toEqual(["Black Tie"]);
  expect(lists.vehicle).toHaveLength(vehicles);
  expect(await deleteArchivedListValues(db, admin, scratch)).toEqual({ deleted: 0 });
});

it("records each delete in the history, still naming the value in its older entries", async () => {
  for (const label of ["Denim", "Festive"]) {
    const value = await addListValue(db, admin, scratch, label);
    await setListValueArchived(db, admin, value.id, true);
  }
  await deleteArchivedListValues(db, admin, scratch);
  const history = (await recentChanges(db, admin)).rows;
  const deletes = history.filter(isPermanentDelete);
  expect(deletes.map((entry) => entry.subject).sort()).toEqual(["Dress Code Presets: Denim", "Dress Code Presets: Festive"]);
  for (const entry of deletes) {
    expect(entry.actorId).toBe(admin.userId);
    expect(Number.isNaN(Date.parse(entry.at))).toBe(false);
  }
  expect(history.filter((entry) => entry.subject === "Dress Code Presets: Denim").map((entry) => entry.action).sort())
    .toEqual(["added", "archived", "deleted_permanently"]);
});

it("leaves a deleted Event Type as text on the events that used it", async () => {
  const type = await addListValue(db, admin, "event_type", "Harvest Supper");
  const [event] = await db.insert(schema.events)
    .values({ title: "Synthetic supper", startsAt: new Date("2026-10-31T18:00:00Z"), eventType: type.label }).returning();
  try {
    await setListValueArchived(db, admin, type.id, true);
    await deleteListValue(db, admin, type.id);
    expect((await getEvent(db, admin, event.id)).eventType).toBe("Harvest Supper");
  } finally {
    await db.delete(schema.events).where(eq(schema.events.id, event.id));
    await db.delete(schema.listValues).where(eq(schema.listValues.id, type.id));
  }
});

it("saves the company profile and defaults and audits every change", async () => {
  const logo = `data:image/png;base64,${"A".repeat(400)}`;
  await updateSetting(db, admin, "company", {
    ...defaultCompanyProfile,
    name: "Acme Catering",
    logo,
  });
  await updateSetting(db, admin, "defaults", {
    ...defaultBusinessDefaults,
    rentalBufferDaysAfter: 2,
    idleCutoffMinutes: 3,
  });
  // Saving the same values again writes no audit row.
  await updateSetting(db, admin, "defaults", {
    ...defaultBusinessDefaults,
    rentalBufferDaysAfter: 2,
    idleCutoffMinutes: 3,
  });
  const settings = await getSettings(db);
  expect(settings.company).toMatchObject({ name: "Acme Catering", logo });
  expect(settings.defaults).toMatchObject({ rentalBufferDaysAfter: 2, idleCutoffMinutes: 3 });
  const value = await addListValue(db, admin, scratch, "Soups");
  await setListValueArchived(db, admin, value.id, true);
  const history = (await recentChanges(db, admin)).rows;
  expect(history.map((entry) => [entry.subject, entry.action])).toEqual([
    ["Dress Code Presets: Soups", "archived"],
    ["Dress Code Presets: Soups", "added"],
    ["Defaults", "changed"],
    ["Company profile", "changed"],
  ]);
  const company = history.at(-1)!;
  expect(company.actorId).toBe(admin.userId);
  expect(company.changes.name).toEqual({
    before: defaultCompanyProfile.name,
    after: "Acme Catering",
  });
  // The audit notes the logo changed without storing the image.
  expect(String(company.changes.logo.after)).toMatch(/^image \(422 characters/);
  expect(history[2].changes).toMatchObject({
    rentalBufferDaysAfter: { before: 1, after: 2 },
    idleCutoffMinutes: { before: 5, after: 3 },
  });
});

it("falls back to the defaults for a stored value the schema no longer accepts", async () => {
  await db.insert(schema.settings).values({ key: "defaults", value: { idleCutoffMinutes: "soon" } });
  expect((await getSettings(db)).defaults).toEqual(defaultBusinessDefaults);
  await db.delete(schema.settings);
  await db.insert(schema.settings).values({ key: "defaults", value: { monthlySmsCap: 50 } });
  // Fields added later take their defaults.
  expect((await getSettings(db)).defaults).toEqual({ ...defaultBusinessDefaults, monthlySmsCap: 50 });
  const rows = await db
    .select()
    .from(schema.settings)
    .where(and(eq(schema.settings.key, "defaults")));
  expect(rows).toHaveLength(1);
});

// The isolate's copy shows a save at once where it was saved, and
// any other change within SETTINGS_TTL_MS everywhere else.
it("serves the isolate's copy, drops it on save and re-reads it after a minute", async () => {
  invalidateSettings();
  const start = Date.now();
  expect((await getCachedSettings(db, start)).lists[scratch]).toEqual([]);
  // A save in this isolate shows on the very next read.
  await addListValue(db, admin, scratch, "Gala");
  expect((await getCachedSettings(db, start + 1)).lists[scratch].map((v) => v.label)).toEqual(["Gala"]);
  await updateSetting(db, admin, "defaults", { ...defaultBusinessDefaults, idleCutoffMinutes: 9 });
  expect((await getCachedSettings(db, start + 2)).defaults.idleCutoffMinutes).toBe(9);
  // Another isolate's save (simulated by a direct write) shows within the TTL.
  const cachedAt = start + 3;
  invalidateSettings();
  await getCachedSettings(db, cachedAt);
  await db.insert(schema.listValues).values({ listKey: scratch, label: "Brunch", sortOrder: 5 });
  expect((await getCachedSettings(db, cachedAt + SETTINGS_TTL_MS - 1)).lists[scratch].map((v) => v.label)).toEqual(["Gala"]);
  expect((await getCachedSettings(db, cachedAt + SETTINGS_TTL_MS)).lists[scratch].map((v) => v.label)).toEqual(["Gala", "Brunch"]);
  expect(SETTINGS_TTL_MS).toBe(60_000);
  invalidateSettings();
});
