import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  defaultBusinessDefaults,
  defaultCompanyProfile,
  isBuiltInListValue,
  listKeys,
  listLabels,
  settingSchemas,
  type BusinessSettings,
  type CompanyProfile,
  type CompanyProfileInput,
  type ListKey,
  type ListValue,
  type SettingKey,
  type SettingsHistoryEntry,
} from "../../../shared/settings";
import { writeAudit, writePermanentDelete } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { auditLog, listValues, settings, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { setArchived } from "./archive";

// Business settings and configurable lists. Everyone signed in reads them
// (forms need the lists); routes limit writes to Admin. Every write is audited.

const defaults: { [K in SettingKey]: BusinessSettings[K] } = {
  company: defaultCompanyProfile,
  defaults: defaultBusinessDefaults,
};

// A stored value the current schema no longer accepts falls back to the defaults
// rather than breaking every screen; new fields take their defaults.
function parseSetting<K extends SettingKey>(
  key: K,
  value: unknown,
): BusinessSettings[K] {
  const parsed = settingSchemas[key].safeParse(value);
  return (parsed.success ? parsed.data : defaults[key]) as BusinessSettings[K];
}

const toListValue = (row: typeof listValues.$inferSelect): ListValue => ({
  id: row.id,
  listKey: row.listKey,
  label: row.label,
  sortOrder: row.sortOrder,
  archived: row.archivedAt !== null,
  // An archived copy of a built-in name is an ordinary value.
  builtIn: row.archivedAt === null && isBuiltInListValue(row),
});
// A list in its display order: by sort order, with a built-in value last.
const lastBuiltIn = <T extends { listKey: ListKey; label: string }>(rows: T[]) =>
  [...rows.filter((row) => !isBuiltInListValue(row)), ...rows.filter((row) => isBuiltInListValue(row))];
// A built-in value keeps its name and stays in its list.
function refuseBuiltIn(value: ListValue, change: "renamed" | "archived") {
  if (value.builtIn)
    throw new ApiError(400, "INVALID_REQUEST", `"${value.label}" is built in: it can't be ${change}.`);
}

export async function getSettings(db: DbLike): Promise<BusinessSettings> {
  const rows = await db.select().from(settings);
  const values = await db
    .select()
    .from(listValues)
    .orderBy(asc(listValues.sortOrder), asc(listValues.label));
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const lists = Object.fromEntries(
    listKeys.map((key) => [key, [] as ListValue[]]),
  ) as Record<ListKey, ListValue[]>;
  for (const row of lastBuiltIn(values)) lists[row.listKey].push(toListValue(row));
  return {
    company: parseSetting("company", stored.get("company")),
    defaults: parseSetting("defaults", stored.get("defaults")),
    lists,
  };
}

// Per-isolate copy of the settings and lists, the same way as the
// roles and permissions matrix: a save in this isolate drops it at once, other
// isolates re-read it after SETTINGS_TTL_MS, so they can show an Admin's change
// up to a minute late. Reads inside a write transaction use getSettings.
export const SETTINGS_TTL_MS = 60_000;
let cachedSettings: { value: BusinessSettings; at: number } | null = null;
// A read that started before a save must not store what it read after it.
let generation = 0;
export const invalidateSettings = () => {
  cachedSettings = null;
  generation++;
};
export async function getCachedSettings(db: DbLike, now = Date.now()): Promise<BusinessSettings> {
  if (cachedSettings && now - cachedSettings.at < SETTINGS_TTL_MS) return cachedSettings.value;
  const started = generation;
  const value = await getSettings(db);
  if (started === generation) cachedSettings = { value, at: now };
  return value;
}
// Runs a settings or list write, then drops this isolate's copy.
async function saving<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } finally {
    invalidateSettings();
  }
}

// The audit snapshot of a settings group. A logo is stored as an inline image; the
// audit records that it changed, not the image itself.
function settingSnapshot(value: Record<string, unknown>) {
  const logo = value.logo;
  return typeof logo === "string"
    ? { ...value, logo: `image (${logo.length} characters, ends ${logo.slice(-8)})` }
    : value;
}

// A save that names no CRM name (a page loaded before the field existed) leaves
// the saved one.
const keepingCrmName = (input: CompanyProfileInput, before: CompanyProfile): CompanyProfile =>
  ({ ...input, crmName: input.crmName ?? before.crmName });

export async function updateSetting<K extends SettingKey>(
  db: Db,
  actor: Actor,
  key: K,
  input: K extends "company" ? CompanyProfileInput : BusinessSettings[K],
): Promise<BusinessSettings[K]> {
  return saving(db.transaction(async (tx) => {
    if (key === "defaults") {
      const managers = (input as BusinessSettings["defaults"]).defaultTaskManagers;
      if (managers.mode === "people" && managers.userIds.length) {
        const active = await tx.select({ id: users.id }).from(users).where(and(
          inArray(users.id, managers.userIds), eq(users.status, "active"), isNull(users.archivedAt),
        ));
        if (active.length !== managers.userIds.length)
          throw new ApiError(400, "INVALID_REQUEST", "Choose active staff as default task managers.");
      }
    }
    const [current] = await tx
      .select()
      .from(settings)
      .where(eq(settings.key, key))
      .for("update");
    const before = current ? parseSetting(key, current.value) : defaults[key];
    const value = (key === "company" ? keepingCrmName(input as CompanyProfileInput, before as CompanyProfile) : input) as BusinessSettings[K];
    const [row] = current
      ? await tx
          .update(settings)
          .set({ value, updatedBy: actor.userId })
          .where(eq(settings.id, current.id))
          .returning()
      : await tx
          .insert(settings)
          .values({
            key,
            value,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })
          .returning();
    await writeAudit(tx, actor, {
      entityType: "setting",
      entityId: row.id,
      action: current ? "update" : "create",
      before: settingSnapshot({ key, ...before }),
      after: settingSnapshot({ key, ...value }),
    });
    return value;
  }));
}

const listValueSnapshot = async (tx: DbLike, id: string) => {
  const [row] = await tx.select().from(listValues).where(eq(listValues.id, id));
  if (!row) throw notFound("List value");
  return toListValue(row);
};

async function assertUniqueLabel(
  tx: DbLike,
  key: ListKey,
  label: string,
  exceptId?: string,
) {
  const [taken] = await tx
    .select({ id: listValues.id })
    .from(listValues)
    .where(
      and(
        eq(listValues.listKey, key),
        isNull(listValues.archivedAt),
        sql`lower(${listValues.label}) = ${label.toLowerCase()}`,
      ),
    );
  if (taken && taken.id !== exceptId)
    throw new ApiError(
      409,
      "ALREADY_EXISTS",
      `"${label}" is already in ${listLabels[key]}.`,
    );
}

export const addListValue = (db: Db, actor: Actor, key: ListKey, label: string): Promise<ListValue> =>
  saving(db.transaction(async (tx) => {
    await assertUniqueLabel(tx, key, label);
    return insertListValue(tx, actor, key, label);
  }));

// A label typed on a record's form as a new choice, inside the record's save:
// the list's own value when it has one (any case), else added at its end. Call
// invalidateSettings once the save is over.
export async function ensureListLabel(tx: DbLike, actor: Actor, key: ListKey, label: string): Promise<string> {
  // Two people adding the same label at once make one value.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`flowbase.list.${key}`}))`);
  const [known] = await tx.select({ label: listValues.label }).from(listValues)
    .where(and(eq(listValues.listKey, key), isNull(listValues.archivedAt), sql`lower(${listValues.label}) = ${label.toLowerCase()}`));
  return known?.label ?? (await insertListValue(tx, actor, key, label)).label;
}

// Adds a value at the end of its list.
async function insertListValue(tx: DbLike, actor: Actor, key: ListKey, label: string): Promise<ListValue> {
  const [{ next }] = await tx
    .select({
      next: sql<number>`coalesce(max(${listValues.sortOrder}) + 1, 0)::int`,
    })
    .from(listValues)
    .where(eq(listValues.listKey, key));
  const [row] = await tx
    .insert(listValues)
    .values({
      listKey: key,
      label,
      sortOrder: next,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    })
    .returning();
  const value = toListValue(row);
  await writeAudit(tx, actor, {
    entityType: "list_value",
    entityId: row.id,
    action: "create",
    before: null,
    after: value,
  });
  return value;
}

// Renaming changes what new records get; existing records keep the old label.
export async function renameListValue(
  db: Db,
  actor: Actor,
  id: string,
  label: string,
): Promise<ListValue> {
  return saving(db.transaction(async (tx) => {
    const before = await listValueSnapshot(tx, id);
    refuseBuiltIn(before, "renamed");
    if (!before.archived) await assertUniqueLabel(tx, before.listKey, label, id);
    await tx
      .update(listValues)
      .set({ label, updatedBy: actor.userId })
      .where(eq(listValues.id, id));
    const after = await listValueSnapshot(tx, id);
    await writeAudit(tx, actor, {
      entityType: "list_value",
      entityId: id,
      action: "update",
      before,
      after,
    });
    return after;
  }));
}

// Sets the display order of a list: ids in the order to show them. Values left
// out keep their position after the ones given.
export async function orderListValues(
  db: Db,
  actor: Actor,
  key: ListKey,
  ids: string[],
): Promise<ListValue[]> {
  return saving(db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(listValues)
      .where(eq(listValues.listKey, key))
      .orderBy(asc(listValues.sortOrder), asc(listValues.label))
      .for("update");
    const known = new Set(rows.map((row) => row.id));
    if (new Set(ids).size !== ids.length || ids.some((id) => !known.has(id)))
      throw new ApiError(
        400,
        "INVALID_REQUEST",
        `Every value must belong to ${listLabels[key]}, once.`,
      );
    const ordered = lastBuiltIn([
      ...ids,
      ...rows.map((row) => row.id).filter((id) => !ids.includes(id)),
    ].map((id) => rows.find((row) => row.id === id)!)).map((row) => row.id);
    for (const [sortOrder, id] of ordered.entries()) {
      const row = rows.find((candidate) => candidate.id === id)!;
      if (row.sortOrder === sortOrder) continue;
      const before = toListValue(row);
      await tx
        .update(listValues)
        .set({ sortOrder, updatedBy: actor.userId })
        .where(eq(listValues.id, id));
      await writeAudit(tx, actor, {
        entityType: "list_value",
        entityId: id,
        action: "update",
        before,
        after: { ...before, sortOrder },
      });
    }
    return (await getSettings(tx)).lists[key];
  }));
}

export async function setListValueArchived(
  db: Db,
  actor: Actor,
  id: string,
  archived: boolean,
): Promise<ListValue> {
  const current = await listValueSnapshot(db, id);
  if (archived) refuseBuiltIn(current, "archived");
  if (!archived && current.archived)
    await assertUniqueLabel(db, current.listKey, current.label, id);
  await saving(setArchived(db, actor, id, archived, {
    update: (tx, values) =>
      tx.update(listValues).set(values).where(eq(listValues.id, id)),
    audit: { entityType: "list_value", snapshot: listValueSnapshot },
  }));
  return listValueSnapshot(db, id);
}

// Takes archived values out of the database for good, each audited. Records keep
// a value's text, not its id, so the ones that used it still show it.
async function dropListValues(tx: DbLike, actor: Actor, rows: (typeof listValues.$inferSelect)[]) {
  if (!rows.length) return;
  const ids = rows.map((row) => row.id);
  await tx.delete(listValues).where(inArray(listValues.id, ids));
  for (const row of rows)
    await writePermanentDelete(tx, actor, { entityType: "list_value", entityId: row.id, last: toListValue(row) });
}

// Deletes one archived value for good.
export const deleteListValue = (db: Db, actor: Actor, id: string): Promise<void> =>
  saving(db.transaction(async (tx) => {
    const [row] = await tx.select().from(listValues).where(eq(listValues.id, id)).for("update");
    if (!row) throw notFound("List value");
    if (!row.archivedAt)
      throw new ApiError(409, "NOT_ARCHIVED", `Archive "${row.label}" before deleting it.`);
    await dropListValues(tx, actor, [row]);
  }));

// Deletes every archived value of a list for good.
export const deleteArchivedListValues = (db: Db, actor: Actor, key: ListKey): Promise<{ deleted: number }> =>
  saving(db.transaction(async (tx) => {
    const rows = await tx.select().from(listValues)
      .where(and(eq(listValues.listKey, key), isNotNull(listValues.archivedAt)))
      .orderBy(asc(listValues.sortOrder), asc(listValues.label)).for("update");
    await dropListValues(tx, actor, rows);
    return { deleted: rows.length };
  }));

// Values a record may newly take from a list: active ones. Values the record
// already had are kept even when archived since.
export async function assertListLabels(
  tx: DbLike,
  key: ListKey,
  labels: readonly string[],
  kept: readonly string[] = [],
  // The form field the values are from, named in the refusal so it can be marked.
  field?: string,
) {
  const added = labels.filter((label) => !kept.includes(label));
  if (!added.length) return;
  const active = await tx
    .select({ label: listValues.label })
    .from(listValues)
    .where(
      and(
        eq(listValues.listKey, key),
        isNull(listValues.archivedAt),
        inArray(listValues.label, added),
      ),
    );
  const allowed = new Set(active.map((row) => row.label));
  const missing = added.find((label) => !allowed.has(label));
  if (missing)
    throw new ApiError(
      400,
      "INVALID_VALUE",
      `"${missing}" isn't an active value in ${listLabels[key]}.`,
      field ? { field } : {},
    );
}

const settingSubjects: Partial<Record<string, string>> = {
  company: "Company profile",
  socials: "Marketing social links",
  usage: "App analytics collection",
  targets: "Analytics targets",
  automated_emails: "Automated emails",
};
const deletedForGood = sql`jsonb_exists(${auditLog.changes}, 'deletedPermanently')`;

// Recent changes to settings and lists, newest first, for the Settings screen,
// with the skills and skill categories deleted for good. A list value deleted
// since is named from its delete's own entry.
export async function settingsHistory(
  db: DbLike,
  limit = 100,
): Promise<SettingsHistoryEntry[]> {
  const rows = await db
    .select({
      entry: auditLog,
      actorName: users.name,
      actorEmail: users.email,
      settingKey: settings.key,
      listKey: listValues.listKey,
      label: listValues.label,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.createdBy))
    .leftJoin(settings, eq(settings.id, auditLog.entityId))
    .leftJoin(listValues, eq(listValues.id, auditLog.entityId))
    .where(or(
      inArray(auditLog.entityType, ["setting", "list_value"]),
      and(inArray(auditLog.entityType, ["skill", "skill_category"]), deletedForGood),
    ))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
  const gone = rows.filter(({ entry, listKey }) => entry.entityType === "list_value" && !listKey).map(({ entry }) => entry.entityId);
  const deletes = gone.length
    ? await db.select({ id: auditLog.entityId, changes: auditLog.changes }).from(auditLog)
        .where(and(eq(auditLog.entityType, "list_value"), inArray(auditLog.entityId, gone), deletedForGood))
    : [];
  const lastValues = new Map(deletes.map(({ id, changes }) =>
    [id, { listKey: changes.listKey?.before as ListKey | undefined, label: changes.label?.before }]));
  return rows.map(({ entry, actorName, actorEmail, settingKey, ...joined }) => {
    const value = joined.listKey ? joined : lastValues.get(entry.entityId);
    const entityType = entry.entityType as SettingsHistoryEntry["entityType"];
    const subject = {
      setting: () => settingSubjects[settingKey ?? ""] ?? "Defaults",
      list_value: () => value?.listKey ? `${listLabels[value.listKey]}: ${value.label}` : "List value",
      skill: () => `Skills: ${entry.changes.name?.before}`,
      skill_category: () => `Skill Categories: ${entry.changes.name?.before}`,
    }[entityType]();
    return {
      id: entry.id,
      entityType,
      entityId: entry.entityId,
      subject,
      action: entry.action,
      actorId: entry.createdBy,
      actorName: actorName || actorEmail || null,
      at: entry.createdAt.toISOString(),
      changes: entry.changes,
    };
  });
}
