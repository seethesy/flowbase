import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { can } from "../../../shared/policy";
import type {
  BulkSkillInput,
  DeletedSkills,
  Skill,
  SkillCatalog,
  SkillCategory,
  StaffSkill,
  StaffSkillsInput,
} from "../../../shared/skills";
import { staffSkillsInputSchema } from "../../../shared/skills";
import { writeAudit, writePermanentDelete } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { listValues, positionSkills, skillCategories, skills, staffSkills, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { setArchived } from "../settings/archive";

// Staff skills. Everyone who can see the directory reads
// the list and people's skills; Admins manage the list (settings.manage) and
// add skills to anyone, one person or many (staff.skills.write, which an Admin
// may give another role as Write on Staff directory). There is no self-service:
// a person without staff.skills.write can't change their own skills either.
// Every change is audited.

const listedUser = and(isNull(users.archivedAt), ne(users.status, "revoked"));

const managesList = (actor: Actor) => {
  if (!can(actor, "settings.manage")) throw forbidden();
};
const writesSkills = (actor: Actor) => {
  if (!can(actor, "staff.skills.write")) throw forbidden();
};

const toCategory = (row: typeof skillCategories.$inferSelect): SkillCategory => ({
  id: row.id,
  name: row.name,
  sortOrder: row.sortOrder,
  archived: row.archivedAt !== null,
});

async function categorySnapshot(tx: DbLike, id: string) {
  const [row] = await tx.select().from(skillCategories).where(eq(skillCategories.id, id));
  if (!row) throw notFound("Skill category");
  return toCategory(row);
}
async function skillSnapshot(tx: DbLike, id: string) {
  const [row] = await tx.select().from(skills).where(eq(skills.id, id));
  if (!row) throw notFound("Skill");
  return { id: row.id, categoryId: row.categoryId, name: row.name, sortOrder: row.sortOrder, archived: row.archivedAt !== null };
}

// GET /api/skills.
export async function getSkillCatalog(db: DbLike): Promise<SkillCatalog> {
  const categoryRows = await db.select().from(skillCategories).orderBy(asc(skillCategories.sortOrder), asc(skillCategories.name));
  const skillRows = await db.select().from(skills).orderBy(asc(skills.sortOrder), asc(skills.name));
  const people = await peopleWith(db, skillRows.map((row) => row.id));
  const suggested = await db
    .select({ position: listValues.label, skillId: positionSkills.skillId })
    .from(positionSkills)
    .innerJoin(listValues, eq(listValues.id, positionSkills.positionId))
    .innerJoin(skills, eq(skills.id, positionSkills.skillId))
    .where(and(isNull(positionSkills.archivedAt), isNull(listValues.archivedAt), isNull(skills.archivedAt)))
    .orderBy(asc(skills.sortOrder), asc(skills.name));
  const positionSkillIds: Record<string, string[]> = {};
  for (const row of suggested) (positionSkillIds[row.position] ??= []).push(row.skillId);
  return {
    categories: categoryRows.map(toCategory),
    skills: skillRows.map((row): Skill => ({
      id: row.id,
      categoryId: row.categoryId,
      name: row.name,
      sortOrder: row.sortOrder,
      archived: row.archivedAt !== null,
      people: people.get(row.id) ?? 0,
    })),
    positionSkills: positionSkillIds,
  };
}

async function assertCategoryNameFree(tx: DbLike, name: string, exceptId?: string) {
  const [taken] = await tx.select({ id: skillCategories.id }).from(skillCategories)
    .where(and(isNull(skillCategories.archivedAt), sql`lower(${skillCategories.name}) = ${name.toLowerCase()}`,
      exceptId ? ne(skillCategories.id, exceptId) : undefined))
    .limit(1);
  if (taken) throw new ApiError(409, "ALREADY_EXISTS", `There is already a category named "${name}".`);
}
async function assertSkillNameFree(tx: DbLike, name: string, exceptId?: string) {
  const [taken] = await tx.select({ id: skills.id }).from(skills)
    .where(and(isNull(skills.archivedAt), sql`lower(${skills.name}) = ${name.toLowerCase()}`,
      exceptId ? ne(skills.id, exceptId) : undefined))
    .limit(1);
  if (taken) throw new ApiError(409, "ALREADY_EXISTS", `There is already a skill named "${name}".`);
}
async function activeCategory(tx: DbLike, id: string) {
  const [row] = await tx.select().from(skillCategories).where(eq(skillCategories.id, id));
  if (!row || row.archivedAt) throw new ApiError(400, "INVALID_VALUE", "Pick an active category.");
  return row;
}

export async function addSkillCategory(db: Db, actor: Actor, input: { name: string }) {
  managesList(actor);
  return db.transaction(async (tx) => {
    await assertCategoryNameFree(tx, input.name);
    const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${skillCategories.sortOrder}) + 1, 0)::int` }).from(skillCategories);
    const [row] = await tx.insert(skillCategories)
      .values({ name: input.name, sortOrder: next, createdBy: actor.userId, updatedBy: actor.userId }).returning();
    const after = toCategory(row);
    await writeAudit(tx, actor, { entityType: "skill_category", entityId: row.id, action: "create", before: null, after });
    return after;
  });
}

export async function renameSkillCategory(db: Db, actor: Actor, id: string, input: { name: string }) {
  managesList(actor);
  return db.transaction(async (tx) => {
    const before = await categorySnapshot(tx, id);
    if (!before.archived) await assertCategoryNameFree(tx, input.name, id);
    await tx.update(skillCategories).set({ name: input.name, updatedBy: actor.userId }).where(eq(skillCategories.id, id));
    const after = await categorySnapshot(tx, id);
    await writeAudit(tx, actor, { entityType: "skill_category", entityId: id, action: "update", before, after });
    return after;
  });
}

// A category is archived once nothing active is left in it, so no skill ends
// up in a category the pickers no longer show.
export async function setSkillCategoryArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  managesList(actor);
  const current = await categorySnapshot(db, id);
  if (archived) {
    const [active] = await db.select({ id: skills.id }).from(skills)
      .where(and(eq(skills.categoryId, id), isNull(skills.archivedAt))).limit(1);
    if (active) throw new ApiError(409, "IN_USE", `Move or archive the skills in ${current.name} first.`);
  } else if (current.archived) await assertCategoryNameFree(db, current.name, id);
  await setArchived(db, actor, id, archived, {
    update: (tx, values) => tx.update(skillCategories).set(values).where(eq(skillCategories.id, id)),
    audit: { entityType: "skill_category", snapshot: categorySnapshot },
  });
  return categorySnapshot(db, id);
}

// The order to show categories in: ids first, the rest after them.
export async function orderSkillCategories(db: Db, actor: Actor, ids: string[]) {
  managesList(actor);
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(skillCategories).orderBy(asc(skillCategories.sortOrder), asc(skillCategories.name)).for("update");
    const known = new Set(rows.map((row) => row.id));
    if (ids.some((each) => !known.has(each))) throw new ApiError(400, "INVALID_REQUEST", "Every category must be a skill category.");
    const ordered = [...ids, ...rows.map((row) => row.id).filter((each) => !ids.includes(each))];
    for (const [sortOrder, each] of ordered.entries()) {
      const row = rows.find((candidate) => candidate.id === each)!;
      if (row.sortOrder === sortOrder) continue;
      await tx.update(skillCategories).set({ sortOrder, updatedBy: actor.userId }).where(eq(skillCategories.id, each));
      await writeAudit(tx, actor, { entityType: "skill_category", entityId: each, action: "update",
        before: { sortOrder: row.sortOrder }, after: { sortOrder } });
    }
    return getSkillCatalog(tx);
  });
}

// Company settings › Lists › Skills, and an Admin typing a new skill on a staff page:
// either right is enough to add one.
export async function addSkill(db: Db, actor: Actor, input: { name: string; categoryId: string }) {
  if (!can(actor, "settings.manage") && !can(actor, "staff.skills.write")) throw forbidden();
  return db.transaction(async (tx) => {
    await activeCategory(tx, input.categoryId);
    await assertSkillNameFree(tx, input.name);
    const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${skills.sortOrder}) + 1, 0)::int` })
      .from(skills).where(eq(skills.categoryId, input.categoryId));
    const [row] = await tx.insert(skills).values({
      categoryId: input.categoryId, name: input.name, sortOrder: next, createdBy: actor.userId, updatedBy: actor.userId,
    }).returning();
    const after = await skillSnapshot(tx, row.id);
    await writeAudit(tx, actor, { entityType: "skill", entityId: row.id, action: "create", before: null, after });
    return { ...after, people: 0 } satisfies Skill;
  });
}

// Rename a skill or move it to another category. People keep it.
export async function updateSkill(db: Db, actor: Actor, id: string, input: { name?: string; categoryId?: string }) {
  managesList(actor);
  return db.transaction(async (tx) => {
    const before = await skillSnapshot(tx, id);
    if (input.name !== undefined && !before.archived) await assertSkillNameFree(tx, input.name, id);
    let sortOrder = before.sortOrder;
    if (input.categoryId !== undefined && input.categoryId !== before.categoryId) {
      await activeCategory(tx, input.categoryId);
      const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${skills.sortOrder}) + 1, 0)::int` })
        .from(skills).where(eq(skills.categoryId, input.categoryId));
      sortOrder = next;
    }
    await tx.update(skills).set({ ...input, sortOrder, updatedBy: actor.userId }).where(eq(skills.id, id));
    const after = await skillSnapshot(tx, id);
    await writeAudit(tx, actor, { entityType: "skill", entityId: id, action: "update", before, after });
    return after;
  });
}

// Archived skills stay on the people who have them (greyed) and can't be added
// to anyone else; restoring one needs a free name and an active category.
export async function setSkillArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  managesList(actor);
  const current = await skillSnapshot(db, id);
  if (!archived && current.archived) {
    await assertSkillNameFree(db, current.name, id);
    await activeCategory(db, current.categoryId);
  }
  await setArchived(db, actor, id, archived, {
    update: (tx, values) => tx.update(skills).set(values).where(eq(skills.id, id)),
    audit: { entityType: "skill", snapshot: skillSnapshot },
  });
  return skillSnapshot(db, id);
}

// How many listed people have each of these skills.
async function peopleWith(tx: DbLike, skillIds: string[]): Promise<Map<string, number>> {
  if (!skillIds.length) return new Map();
  const rows = await tx.select({ skillId: staffSkills.skillId, people: sql<number>`count(*)::int` })
    .from(staffSkills)
    .innerJoin(users, eq(users.id, staffSkills.userId))
    .where(and(inArray(staffSkills.skillId, skillIds), isNull(staffSkills.archivedAt), listedUser))
    .groupBy(staffSkills.skillId);
  return new Map(rows.map((row) => [row.skillId, row.people]));
}

const toSkill = (row: typeof skills.$inferSelect) =>
  ({ name: row.name, categoryId: row.categoryId, sortOrder: row.sortOrder, archived: row.archivedAt !== null });

// Takes archived skills nobody listed has out for good, with the rows of people
// they were taken off or who left the directory.
async function dropSkills(tx: DbLike, actor: Actor, rows: (typeof skills.$inferSelect)[]) {
  if (!rows.length) return;
  const ids = rows.map((row) => row.id);
  await tx.delete(staffSkills).where(inArray(staffSkills.skillId, ids));
  await tx.delete(positionSkills).where(inArray(positionSkills.skillId, ids));
  await tx.delete(skills).where(inArray(skills.id, ids));
  for (const row of rows) await writePermanentDelete(tx, actor, { entityType: "skill", entityId: row.id, last: toSkill(row) });
}
async function dropCategories(tx: DbLike, actor: Actor, rows: (typeof skillCategories.$inferSelect)[]) {
  if (!rows.length) return;
  await tx.delete(skillCategories).where(inArray(skillCategories.id, rows.map((row) => row.id)));
  for (const row of rows)
    await writePermanentDelete(tx, actor, { entityType: "skill_category", entityId: row.id, last: toCategory(row) });
}
const notArchived = (name: string) => new ApiError(409, "NOT_ARCHIVED", `Archive "${name}" before deleting it.`);

// Deletes one archived skill for good. People hold a skill by its id, so
// deleting one somebody still has would lose who has it: that is refused.
export async function deleteSkill(db: Db, actor: Actor, id: string): Promise<void> {
  managesList(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(skills).where(eq(skills.id, id)).for("update");
    if (!row) throw notFound("Skill");
    if (!row.archivedAt) throw notArchived(row.name);
    const people = (await peopleWith(tx, [id])).get(id) ?? 0;
    if (people)
      throw new ApiError(409, "IN_USE", `${people === 1 ? "1 person still has" : `${people} people still have`} ${row.name}. Take it off them before deleting it.`);
    await dropSkills(tx, actor, [row]);
  });
}

// Deletes one archived category for good, once no archived skill is left in it.
export async function deleteSkillCategory(db: Db, actor: Actor, id: string): Promise<void> {
  managesList(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(skillCategories).where(eq(skillCategories.id, id)).for("update");
    if (!row) throw notFound("Skill category");
    if (!row.archivedAt) throw notArchived(row.name);
    const [left] = await tx.select({ id: skills.id }).from(skills).where(eq(skills.categoryId, id)).limit(1);
    if (left) throw new ApiError(409, "IN_USE", `Delete the archived skills in ${row.name} first.`);
    await dropCategories(tx, actor, [row]);
  });
}

// Deletes every archived skill nobody has, then every archived category left
// empty. `kept` names the skills people still have.
export async function deleteArchivedSkills(db: Db, actor: Actor): Promise<DeletedSkills> {
  managesList(actor);
  return db.transaction(async (tx) => {
    const archived = await tx.select().from(skills).where(isNotNull(skills.archivedAt))
      .orderBy(asc(skills.sortOrder), asc(skills.name)).for("update");
    const people = await peopleWith(tx, archived.map((row) => row.id));
    const going = archived.filter((row) => !people.get(row.id));
    await dropSkills(tx, actor, going);
    const filled = new Set((await tx.selectDistinct({ id: skills.categoryId }).from(skills)).map((row) => row.id));
    const categories = (await tx.select().from(skillCategories).where(isNotNull(skillCategories.archivedAt))
      .orderBy(asc(skillCategories.sortOrder), asc(skillCategories.name)).for("update")).filter((row) => !filled.has(row.id));
    await dropCategories(tx, actor, categories);
    return {
      deleted: going.length + categories.length,
      kept: archived.filter((row) => people.get(row.id)).map((row) => row.name),
    };
  });
}

// The order of the skills in one category: ids first, the rest after them.
export async function orderSkills(db: Db, actor: Actor, categoryId: string, ids: string[]) {
  managesList(actor);
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(skills).where(eq(skills.categoryId, categoryId))
      .orderBy(asc(skills.sortOrder), asc(skills.name)).for("update");
    const known = new Set(rows.map((row) => row.id));
    if (ids.some((each) => !known.has(each))) throw new ApiError(400, "INVALID_REQUEST", "Every skill must be in this category.");
    const ordered = [...ids, ...rows.map((row) => row.id).filter((each) => !ids.includes(each))];
    for (const [sortOrder, each] of ordered.entries()) {
      const row = rows.find((candidate) => candidate.id === each)!;
      if (row.sortOrder === sortOrder) continue;
      await tx.update(skills).set({ sortOrder, updatedBy: actor.userId }).where(eq(skills.id, each));
      await writeAudit(tx, actor, { entityType: "skill", entityId: each, action: "update",
        before: { sortOrder: row.sortOrder }, after: { sortOrder } });
    }
    return getSkillCatalog(tx);
  });
}

// A position's suggested skills (Company settings › Lists › Staff positions).
export async function setPositionSkills(db: Db, actor: Actor, positionId: string, skillIds: string[]) {
  managesList(actor);
  return db.transaction(async (tx) => {
    const [position] = await tx.select().from(listValues)
      .where(and(eq(listValues.id, positionId), eq(listValues.listKey, "staff_position")));
    if (!position) throw notFound("Position");
    const current = await tx.select().from(positionSkills)
      .where(and(eq(positionSkills.positionId, positionId), isNull(positionSkills.archivedAt))).for("update");
    const before = current.map((row) => row.skillId);
    const added = skillIds.filter((skillId) => !before.includes(skillId));
    if (added.length) {
      const active = await tx.select({ id: skills.id }).from(skills).where(and(inArray(skills.id, added), isNull(skills.archivedAt)));
      if (active.length !== added.length) throw new ApiError(400, "INVALID_VALUE", "Pick active skills.");
      await tx.insert(positionSkills).values(added.map((skillId) => ({ positionId, skillId, createdBy: actor.userId, updatedBy: actor.userId })));
    }
    const removed = current.filter((row) => !skillIds.includes(row.skillId)).map((row) => row.id);
    if (removed.length)
      await tx.update(positionSkills).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(inArray(positionSkills.id, removed));
    if (added.length || removed.length)
      await writeAudit(tx, actor, { entityType: "position_skills", entityId: positionId, action: "update",
        before: { position: position.label, skillIds: before }, after: { position: position.label, skillIds } });
    return getSkillCatalog(tx);
  });
}

// Each listed person's skills (all of them, or the ones asked for), in the
// list's order: category, then skill.
export async function staffSkillsByUser(db: DbLike, userIds?: readonly string[]): Promise<Map<string, StaffSkill[]>> {
  const byUser = new Map<string, StaffSkill[]>();
  if (userIds && !userIds.length) return byUser;
  const rows = await db
    .select({
      userId: staffSkills.userId,
      id: skills.id,
      name: skills.name,
      categoryId: skills.categoryId,
      category: skillCategories.name,
      archivedAt: skills.archivedAt,
      note: staffSkills.note,
    })
    .from(staffSkills)
    .innerJoin(skills, eq(skills.id, staffSkills.skillId))
    .innerJoin(skillCategories, eq(skillCategories.id, skills.categoryId))
    .where(and(isNull(staffSkills.archivedAt), userIds ? inArray(staffSkills.userId, [...userIds]) : undefined))
    .orderBy(asc(skillCategories.sortOrder), asc(skillCategories.name), asc(skills.sortOrder), asc(skills.name));
  for (const { userId, archivedAt, ...skill } of rows)
    byUser.set(userId, [...(byUser.get(userId) ?? []), { ...skill, archived: archivedAt !== null }]);
  return byUser;
}

async function listedPerson(tx: DbLike, userId: string) {
  const [row] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), listedUser)).for("update");
  if (!row) throw notFound("Staff member");
}

const auditView = (rows: { skillId: string; note: string }[]) =>
  rows.map((row) => ({ skillId: row.skillId, note: row.note }));

// PUT /api/staff/<id>/skills: the person's whole set. A skill they already
// have may stay even when archived; a new one must be active.
export async function setStaffSkills(db: Db, actor: Actor, userId: string, input: StaffSkillsInput) {
  writesSkills(actor);
  const wanted = staffSkillsInputSchema.parse(input).skills;
  return db.transaction(async (tx) => {
    await listedPerson(tx, userId);
    const current = await tx.select().from(staffSkills)
      .where(and(eq(staffSkills.userId, userId), isNull(staffSkills.archivedAt))).for("update");
    const held = new Map(current.map((row) => [row.skillId, row]));
    const added = wanted.filter((row) => !held.has(row.skillId));
    if (added.length) {
      const active = await tx.select({ id: skills.id }).from(skills)
        .where(and(inArray(skills.id, added.map((row) => row.skillId)), isNull(skills.archivedAt)));
      if (active.length !== added.length)
        throw new ApiError(400, "INVALID_VALUE", "Archived skills can't be added to more people.");
      await tx.insert(staffSkills).values(added.map((row) => ({
        userId, skillId: row.skillId, note: row.note, createdBy: actor.userId, updatedBy: actor.userId,
      })));
    }
    const keep = new Set(wanted.map((row) => row.skillId));
    const removed = current.filter((row) => !keep.has(row.skillId));
    if (removed.length)
      await tx.update(staffSkills).set({ archivedAt: new Date(), updatedBy: actor.userId })
        .where(inArray(staffSkills.id, removed.map((row) => row.id)));
    let changedNotes = false;
    for (const row of wanted) {
      const before = held.get(row.skillId);
      if (!before || before.note === row.note) continue;
      changedNotes = true;
      await tx.update(staffSkills).set({ note: row.note, updatedBy: actor.userId }).where(eq(staffSkills.id, before.id));
    }
    if (added.length || removed.length || changedNotes)
      await writeAudit(tx, actor, { entityType: "staff_skill", entityId: userId, action: "update",
        before: { skills: auditView(current) }, after: { skills: auditView(wanted) } });
    return (await staffSkillsByUser(tx, [userId])).get(userId) ?? [];
  });
}

// POST /api/skills/bulk: one skill added to or removed from every selected
// person. People who already have it (or don't) are left as they are.
export async function bulkStaffSkill(db: Db, actor: Actor, input: BulkSkillInput) {
  writesSkills(actor);
  return db.transaction(async (tx) => {
    const [skill] = await tx.select().from(skills).where(eq(skills.id, input.skillId));
    if (!skill) throw notFound("Skill");
    if (input.action === "add" && skill.archivedAt)
      throw new ApiError(400, "INVALID_VALUE", "Archived skills can't be added to more people.");
    const people = await tx.select({ id: users.id }).from(users)
      .where(and(inArray(users.id, input.userIds), listedUser));
    const ids = people.map((row) => row.id);
    if (!ids.length) return { changed: 0 };
    const current = await tx.select().from(staffSkills)
      .where(and(eq(staffSkills.skillId, skill.id), isNull(staffSkills.archivedAt), inArray(staffSkills.userId, ids))).for("update");
    const has = new Set(current.map((row) => row.userId));
    const changed = input.action === "add" ? ids.filter((each) => !has.has(each)) : current.map((row) => row.userId);
    if (!changed.length) return { changed: 0 };
    if (input.action === "add")
      await tx.insert(staffSkills).values(changed.map((userId) => ({
        userId, skillId: skill.id, createdBy: actor.userId, updatedBy: actor.userId,
      })));
    else
      await tx.update(staffSkills).set({ archivedAt: new Date(), updatedBy: actor.userId })
        .where(inArray(staffSkills.id, current.map((row) => row.id)));
    for (const userId of changed)
      await writeAudit(tx, actor, { entityType: "staff_skill", entityId: userId, action: "update",
        before: { skill: skill.name, has: input.action === "remove" },
        after: { skill: skill.name, has: input.action === "add" } });
    return { changed: changed.length };
  });
}
