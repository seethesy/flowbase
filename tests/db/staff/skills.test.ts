import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { Actor, Role } from "../../../shared/access";
import { defaultMatrix, setPolicyMatrix, type Matrix } from "../../../shared/role-permissions";
import { defaultSkills } from "../../../shared/skills";
import { isPermanentDelete } from "../../../shared/audit";
import { settingsHistory } from "../../../worker/records/settings/settings";
import { getStaffMember, listStaff } from "../../../worker/records/staff/staff";
import { staffingSheet } from "../../../worker/records/staff/schedule";
import {
  addSkill,
  addSkillCategory,
  bulkStaffSkill,
  deleteArchivedSkills,
  deleteSkill,
  deleteSkillCategory,
  getSkillCatalog,
  setPositionSkills,
  setSkillArchived,
  setSkillCategoryArchived,
  setStaffSkills,
  updateSkill,
} from "../../../worker/records/staff/skills";

// Staff skills against the real database: who may change them,
// the archive rule, bulk add and remove, new skills typed on a staff page,
// and positions' suggested skills. Invented people only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const people: [string, string, Role][] = [
  ["80500000-0000-4000-8000-000000000001", "Avery Admin", "admin"],
  ["80500000-0000-4000-8000-000000000002", "Jamie Server", "staff"],
  ["80500000-0000-4000-8000-000000000003", "Robin Runner", "part_time_staff"],
  ["80500000-0000-4000-8000-000000000004", "Casey Cook", "kitchen_staff"],
];
const [admin, jamie, robin, casey] = people.map(([userId, , role]): Actor => ({ userId, role }));
const ids = people.map(([id]) => id);

const seededSkills = defaultSkills.flatMap((group) => group.skills);
const seededCategories = defaultSkills.map((group) => group.category);
const clear = async () => {
  // People's skills, suggestions, and skills and categories a test added; the
  // seeded list stays.
  await db.delete(schema.staffSkills);
  await db.delete(schema.positionSkills);
  await db.delete(schema.skills).where(notInArray(schema.skills.name, seededSkills));
  await db.update(schema.skills).set({ archivedAt: null });
  await db.delete(schema.skillCategories).where(notInArray(schema.skillCategories.name, seededCategories));
  await db.delete(schema.users).where(inArray(schema.users.id, ids));
};
const skillId = async (name: string) => {
  const [row] = await db.select({ id: schema.skills.id }).from(schema.skills)
    .where(and(eq(schema.skills.name, name), isNull(schema.skills.archivedAt)));
  return row.id;
};
const categoryId = async (name: string) => {
  const [row] = await db.select({ id: schema.skillCategories.id }).from(schema.skillCategories)
    .where(and(eq(schema.skillCategories.name, name), isNull(schema.skillCategories.archivedAt)));
  return row.id;
};
const namesOf = async (userId: string) => (await getStaffMember(db, admin, userId)).skills.map((skill) => skill.name);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await clear();
  await db.insert(schema.users).values(people.map(([id, name, role]) => ({
    id, email: `${name.split(" ")[0].toLowerCase()}@skills.example`, name, role, mobile: "", status: "active" as const,
  })));
});
afterEach(() => setPolicyMatrix(null));
afterAll(async () => {
  await clear();
  await client.end();
});

describe("the skill list", () => {
  it("is seeded in categories, in order", async () => {
    const catalog = await getSkillCatalog(db);
    expect(catalog.categories.filter((category) => !category.archived).map((category) => category.name))
      .toEqual(["Bar", "Kitchen", "Service", "Operations"]);
    const bar = await categoryId("Bar");
    expect(catalog.skills.filter((skill) => skill.categoryId === bar).map((skill) => skill.name))
      .toEqual(["Bartending", "Barback", "Mixology"]);
  });

  it("is managed by Admins only; names are unique, case ignored", async () => {
    await expect(addSkillCategory(db, jamie, { name: "Languages" })).rejects.toMatchObject({ status: 403 });
    const languages = await addSkillCategory(db, admin, { name: "Languages" });
    await expect(addSkillCategory(db, admin, { name: "languages" })).rejects.toMatchObject({ status: 409 });
    const spanish = await addSkill(db, admin, { name: "Spanish", categoryId: languages.id });
    await expect(addSkill(db, admin, { name: "SPANISH", categoryId: languages.id })).rejects.toMatchObject({ status: 409 });
    await expect(updateSkill(db, jamie, spanish.id, { name: "Español" })).rejects.toMatchObject({ status: 403 });
    // A category with active skills can't be archived.
    await expect(setSkillCategoryArchived(db, admin, languages.id, true)).rejects.toMatchObject({ status: 409 });
    await updateSkill(db, admin, spanish.id, { categoryId: await categoryId("Service") });
    expect((await setSkillCategoryArchived(db, admin, languages.id, true)).archived).toBe(true);
  });
});

describe("people's skills", () => {
  it("an Admin adds Bartending to Jamie; the directory shows it", async () => {
    const bartending = await skillId("Bartending");
    const saved = await setStaffSkills(db, admin, jamie.userId, { skills: [{ skillId: bartending, note: "Certified until 2027-06" }] });
    expect(saved).toMatchObject([{ name: "Bartending", category: "Bar", note: "Certified until 2027-06", archived: false }]);
    const row = (await listStaff(db, jamie)).find((member) => member.id === jamie.userId)!;
    expect(row.skills.map((skill) => skill.name)).toEqual(["Bartending"]);
    // Everyone who reads the directory reads skills.
    expect((await getStaffMember(db, robin, jamie.userId)).skills).toHaveLength(1);
    const audit = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityType, "staff_skill"), eq(schema.auditLog.entityId, jamie.userId)));
    expect(audit).toHaveLength(1);
  });

  it("nobody else changes skills, their own neither, unless an Admin gives their role Write", async () => {
    const stocking = await skillId("Stocking");
    await expect(setStaffSkills(db, jamie, jamie.userId, { skills: [{ skillId: stocking, note: "" }] })).rejects.toMatchObject({ status: 403 });
    await expect(bulkStaffSkill(db, jamie, { action: "add", skillId: stocking, userIds: [robin.userId] })).rejects.toMatchObject({ status: 403 });
    const matrix: Matrix = structuredClone(defaultMatrix);
    matrix.staff.staff_directory = "write";
    setPolicyMatrix(matrix);
    await setStaffSkills(db, jamie, robin.userId, { skills: [{ skillId: stocking, note: "" }] });
    expect(await namesOf(robin.userId)).toEqual(["Stocking"]);
    // Still not the list itself.
    await expect(setSkillArchived(db, jamie, stocking, true)).rejects.toMatchObject({ status: 403 });
  });

  it("adds Stocking to three people at once and removes it again", async () => {
    const stocking = await skillId("Stocking");
    await setStaffSkills(db, admin, robin.userId, { skills: [{ skillId: stocking, note: "Since May" }] });
    const added = await bulkStaffSkill(db, admin, { action: "add", skillId: stocking, userIds: [jamie.userId, robin.userId, casey.userId] });
    // Robin already had it; the note stays.
    expect(added.changed).toBe(2);
    for (const each of [jamie, robin, casey]) expect(await namesOf(each.userId)).toEqual(["Stocking"]);
    expect((await getStaffMember(db, admin, robin.userId)).skills[0].note).toBe("Since May");
    const removed = await bulkStaffSkill(db, admin, { action: "remove", skillId: stocking, userIds: [jamie.userId, casey.userId] });
    expect(removed.changed).toBe(2);
    expect(await namesOf(jamie.userId)).toEqual([]);
    expect(await namesOf(robin.userId)).toEqual(["Stocking"]);
  });

  it("an archived skill stays, greyed, on people who have it and can't be added to more", async () => {
    const grill = await skillId("Grill");
    await setStaffSkills(db, admin, casey.userId, { skills: [{ skillId: grill, note: "" }] });
    await setSkillArchived(db, admin, grill, true);
    expect((await getStaffMember(db, admin, casey.userId)).skills).toMatchObject([{ name: "Grill", archived: true }]);
    // Kept when the rest of the set changes…
    const prep = await skillId("Prep cook");
    await setStaffSkills(db, admin, casey.userId, { skills: [{ skillId: grill, note: "" }, { skillId: prep, note: "" }] });
    expect(await namesOf(casey.userId)).toEqual(["Prep cook", "Grill"]);
    // …but never added to anyone else, one by one or in bulk.
    await expect(setStaffSkills(db, admin, jamie.userId, { skills: [{ skillId: grill, note: "" }] })).rejects.toMatchObject({ status: 400 });
    await expect(bulkStaffSkill(db, admin, { action: "add", skillId: grill, userIds: [jamie.userId] })).rejects.toMatchObject({ status: 400 });
  });

  it("an Admin typing Ice carving in Kitchen adds it to the list and to the person", async () => {
    const kitchen = await categoryId("Kitchen");
    const carving = await addSkill(db, admin, { name: "Ice carving", categoryId: kitchen });
    await setStaffSkills(db, admin, casey.userId, { skills: [{ skillId: carving.id, note: "" }] });
    const catalog = await getSkillCatalog(db);
    expect(catalog.skills.find((skill) => skill.id === carving.id)).toMatchObject({ categoryId: kitchen, people: 1 });
    expect((await getStaffMember(db, admin, casey.userId)).skills).toMatchObject([{ name: "Ice carving", category: "Kitchen" }]);
    // Typing a new skill needs the skills right too.
    await expect(addSkill(db, jamie, { name: "Juggling", categoryId: kitchen })).rejects.toMatchObject({ status: 403 });
  });
});

describe("deleting for good", () => {
  const archivedSkill = async (name: string, category: string) => {
    const skill = await addSkill(db, admin, { name, categoryId: category });
    await setSkillArchived(db, admin, skill.id, true);
    return skill.id;
  };

  it("takes only an archived skill nobody has, and says who still has one", async () => {
    const carving = await addSkill(db, admin, { name: "Ice carving", categoryId: await categoryId("Kitchen") });
    await setStaffSkills(db, admin, casey.userId, { skills: [{ skillId: carving.id, note: "Swans" }] });
    await expect(deleteSkill(db, jamie, carving.id)).rejects.toMatchObject({ status: 403 });
    await expect(deleteSkill(db, admin, carving.id)).rejects.toMatchObject({ status: 409, code: "NOT_ARCHIVED" });
    await setSkillArchived(db, admin, carving.id, true);
    await expect(deleteSkill(db, admin, carving.id)).rejects
      .toMatchObject({ status: 409, code: "IN_USE", message: "1 person still has Ice carving. Take it off them before deleting it." });
    expect((await getStaffMember(db, admin, casey.userId)).skills).toMatchObject([{ name: "Ice carving", note: "Swans" }]);
    // Off the person, it goes with the row that recorded it.
    await setStaffSkills(db, admin, casey.userId, { skills: [] });
    await deleteSkill(db, admin, carving.id);
    expect((await getSkillCatalog(db)).skills.some((skill) => skill.id === carving.id)).toBe(false);
    const entry = (await settingsHistory(db)).find((each) => each.entityId === carving.id)!;
    expect(entry).toMatchObject({ subject: "Skills: Ice carving", actorId: admin.userId, actorName: "Avery Admin" });
    expect(isPermanentDelete(entry)).toBe(true);
  });

  it("takes an archived category once no archived skill is left in it", async () => {
    const languages = await addSkillCategory(db, admin, { name: "Languages" });
    await expect(deleteSkillCategory(db, admin, languages.id)).rejects.toMatchObject({ status: 409, code: "NOT_ARCHIVED" });
    const spanish = await archivedSkill("Spanish", languages.id);
    await setSkillCategoryArchived(db, admin, languages.id, true);
    await expect(deleteSkillCategory(db, admin, languages.id)).rejects.toMatchObject({ status: 409, code: "IN_USE" });
    await deleteSkill(db, admin, spanish);
    await deleteSkillCategory(db, admin, languages.id);
    expect((await getSkillCatalog(db)).categories.some((category) => category.id === languages.id)).toBe(false);
  });

  it("Delete All keeps, and names, the skills people still have", async () => {
    const languages = await addSkillCategory(db, admin, { name: "Languages" });
    const spanish = await addSkill(db, admin, { name: "Spanish", categoryId: languages.id });
    await setStaffSkills(db, admin, jamie.userId, { skills: [{ skillId: spanish.id, note: "" }] });
    await setSkillArchived(db, admin, spanish.id, true);
    await archivedSkill("French", languages.id);
    await setSkillCategoryArchived(db, admin, languages.id, true);
    await expect(deleteArchivedSkills(db, jamie)).rejects.toMatchObject({ status: 403 });
    expect(await deleteArchivedSkills(db, admin)).toEqual({ deleted: 1, kept: ["Spanish"] });
    expect(await namesOf(jamie.userId)).toEqual(["Spanish"]);
    await setStaffSkills(db, admin, jamie.userId, { skills: [] });
    // The skill, then the category it leaves empty.
    expect(await deleteArchivedSkills(db, admin)).toEqual({ deleted: 2, kept: [] });
  });
});

describe("staffing", () => {
  it("gives the sheet's people their skill ids and positions their suggested skills", async () => {
    const bartending = await skillId("Bartending");
    await setStaffSkills(db, admin, jamie.userId, { skills: [{ skillId: bartending, note: "" }] });
    const sheet = await staffingSheet(db, admin, {});
    expect(sheet.staff.find((person) => person.id === jamie.userId)?.skills).toEqual([bartending]);
    const [bartender] = await db.select().from(schema.listValues)
      .where(and(eq(schema.listValues.listKey, "staff_position"), isNull(schema.listValues.archivedAt))).limit(1);
    await expect(setPositionSkills(db, jamie, bartender.id, [bartending])).rejects.toMatchObject({ status: 403 });
    const catalog = await setPositionSkills(db, admin, bartender.id, [bartending]);
    expect(catalog.positionSkills[bartender.label]).toEqual([bartending]);
    expect((await setPositionSkills(db, admin, bartender.id, [])).positionSkills[bartender.label]).toBeUndefined();
  });
});

describe("the routes", () => {
  const call = (actor: Actor, method: string, path: string, body?: unknown) =>
    createApp({ withDb, resolveActor: async () => actor }).request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);

  it("serve the list to everyone and refuse changes to people without the right", async () => {
    expect((await call(robin, "GET", "/api/skills")).status).toBe(200);
    const bartending = await skillId("Bartending");
    expect((await call(robin, "PUT", `/api/staff/${jamie.userId}/skills`, { skills: [{ skillId: bartending }] })).status).toBe(403);
    const response = await call(admin, "PUT", `/api/staff/${jamie.userId}/skills`, { skills: [{ skillId: bartending }] });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { name: string }[]).map((skill) => skill.name)).toEqual(["Bartending"]);
    const bulk = await call(admin, "POST", "/api/skills/bulk", { action: "add", skillId: bartending, userIds: [robin.userId] });
    expect(await bulk.json()).toEqual({ changed: 1 });
  });
});
