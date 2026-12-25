import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
  allRoleKeys,
  builtinRoleInfos,
  builtinRoleLabels,
  isAdminRole,
  isBuiltinRole,
  roles,
  setRoles,
  type Actor,
  type RoleInfo,
} from "../../../shared/access";
import {
  areas,
  completeMatrix,
  setPolicyMatrix,
  type AreaKey,
  type Level,
  type Matrix,
} from "../../../shared/role-permissions";
import { writeAudit } from "../../audit/log";
import { assertMayGiveRole } from "./engineer-role";
import type { Db, DbLike } from "../../db/client";
import { rolePermissions, roleRecords, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { errorFields } from "../../errors";

// Roles and permissions. The matrix lives in role_permissions, one row
// per role and area, seeded from the built-in rules (shared/policy.ts) so
// day-one behavior is unchanged. The Worker keeps the roles and matrix in memory
// as one snapshot: a save in this isolate swaps in the saved one, and every
// other isolate re-reads it after POLICY_TTL_MS, so other isolates can show a
// change up to a minute late (docs/architecture.md).

export const POLICY_TTL_MS = 60_000;
// How old a snapshot may be and still stand in when a reload fails.
export const POLICY_FALLBACK_MS = 5 * 60_000;
type Snapshot = { matrix: Matrix; roles: RoleInfo[]; at: number };
let cached: Snapshot | null = null;
// Moves on with every save, so a read that started before it never replaces
// the saved snapshot with what it read.
let generation = 0;
const swapSnapshot = (next: Snapshot | null) => {
  generation++;
  cached = next;
};
// Forgets the snapshot, so the next load reads the database.
export const invalidatePolicy = () => swapSnapshot(null);

// Every audit row for a save belongs to this one entity.
export const PERMISSIONS_AUDIT_ID = "00000000-0000-4000-8000-000000000269";

type Stored = Partial<Record<string, Partial<Record<AreaKey, Level>>>>;
async function readStored(db: DbLike): Promise<{ stored: Stored; count: number }> {
  const rows = await db
    .select({ role: rolePermissions.role, area: rolePermissions.area, level: rolePermissions.level })
    .from(rolePermissions)
    .where(isNull(rolePermissions.archivedAt));
  const stored: Stored = {};
  for (const row of rows) (stored[row.role] ??= {})[row.area as AreaKey] = row.level;
  return { stored, count: rows.length };
}

// Inserts any role and area with no row at its seeded level. Safe to repeat and
// to run from two requests at once.
async function seedMissing(db: DbLike, stored: Stored, roleKeys: readonly string[] = allRoleKeys()) {
  const missing = roleKeys.flatMap((role) =>
    areas
      .filter((area) => !stored[role]?.[area.key])
      .map((area) => ({ role, area: area.key, level: completeMatrix({}, [role])[role][area.key] })),
  );
  if (missing.length)
    await db.insert(rolePermissions).values(missing).onConflictDoNothing();
}

// The stored roles, archived ones too, in the Admin's order.
export async function readRoles(db: DbLike): Promise<RoleInfo[]> {
  const rows = await db
    .select()
    .from(roleRecords)
    .orderBy(asc(roleRecords.sortOrder), asc(roleRecords.key));
  return rows.length ? rows.map(toRoleInfo) : builtinRoleInfos();
}
export async function readRoleHolders(db: DbLike) {
  const rows = await db.select({ id: users.id, role: users.role, name: users.name, email: users.email })
    .from(users).where(isNull(users.archivedAt));
  return rows.map((row) => ({ id: row.id, role: row.role, name: row.name || row.email || "Staff member" }));
}
const toRoleInfo = (row: typeof roleRecords.$inferSelect): RoleInfo => ({
  key: row.key,
  label: row.label,
  builtIn: row.builtIn,
  basedOn: row.basedOn,
  sortOrder: row.sortOrder,
  archived: row.archivedAt !== null,
});

// The stored roles and the matrix over them, as one snapshot.
async function readSnapshot(db: DbLike, at: number): Promise<Snapshot> {
  const roleList = await readRoles(db);
  const roleKeys = [...new Set([...roles, ...roleList.map((role) => role.key)])];
  const { stored, count } = await readStored(db);
  if (count < roleKeys.length * areas.length) await seedMissing(db, stored, roleKeys);
  return { matrix: completeMatrix(stored, roleKeys), roles: roleList, at };
}

// The matrix and the stored roles load together, with one cache and TTL:
// loading them also makes the roles the ones shared/access.ts resolves custom
// roles with for this request or job. `maxAge` 0 always reads the database.
export async function loadMatrix(db: DbLike, now = Date.now(), maxAge = POLICY_TTL_MS): Promise<Matrix> {
  let snapshot = cached;
  if (!snapshot || now - snapshot.at >= maxAge) {
    const started = generation;
    snapshot = await readSnapshot(db, now);
    if (generation === started) cached = snapshot;
  }
  setRoles(snapshot.roles);
  return snapshot.matrix;
}

// Binds the saved matrix and roles to the running request or job, read by
// `load` (loadMatrix on some client). If the read fails, the snapshot this
// isolate read or saved in the last POLICY_FALLBACK_MS stands in; with none,
// it fails with 503 rather than fall back to the built-in rules, which could
// grant what the Admin has taken away.
export async function bindPolicy(load: () => Promise<Matrix>, now = Date.now()): Promise<void> {
  try {
    setPolicyMatrix(await load());
  } catch (error) {
    const snapshot = cached;
    if (!snapshot || now - snapshot.at >= POLICY_FALLBACK_MS) {
      console.error(JSON.stringify({ event: "policy_unavailable", ...errorFields(error) }));
      throw new ApiError(503, "POLICY_UNAVAILABLE", "Permissions couldn't be loaded. Try again in a moment.");
    }
    console.error(JSON.stringify({ event: "policy_load_failed", ...errorFields(error) }));
    setRoles(snapshot.roles);
    setPolicyMatrix(snapshot.matrix);
  }
}

// Runs a change to the roles or the matrix in one transaction that ends by
// reading them back, and swaps that snapshot in once the change commits: no
// request in this isolate ever finds the snapshot missing or half replaced.
async function changePolicy<T>(db: Db, change: (tx: DbLike) => Promise<T>): Promise<T> {
  const { result, snapshot } = await db.transaction(async (tx) => {
    const result = await change(tx);
    return { result, snapshot: await readSnapshot(tx, 0) };
  });
  swapSnapshot({ ...snapshot, at: Date.now() });
  return result;
}

const flat = (matrix: Matrix) =>
  Object.fromEntries(
    Object.keys(matrix).flatMap((role) => areas.map((area) => [`${role}.${area.key}`, matrix[role][area.key]])),
  );

// Saves the whole matrix, audit-logged with before and after for every cell that
// changed. Admin's cells are already checked to stay at write.
export async function saveMatrix(db: Db, actor: Actor, next: Matrix): Promise<Matrix> {
  return changePolicy(db, async (tx) => {
    const { stored } = await readStored(tx);
    await seedMissing(tx, stored);
    const before = completeMatrix((await readStored(tx)).stored);
    // Only stored roles: a key nobody created is ignored.
    const changed = allRoleKeys()
      .filter((role) => next[role])
      .flatMap((role) =>
        areas.filter((area) => before[role][area.key] !== next[role][area.key]).map((area) => ({ role, area })),
      );
    for (const { role, area } of changed)
      await tx
        .insert(rolePermissions)
        .values({
          role,
          area: area.key,
          level: next[role][area.key],
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoUpdate({
          target: [rolePermissions.role, rolePermissions.area],
          set: { level: next[role][area.key], updatedBy: actor.userId, updatedAt: sql`now()` },
        });
    await writeAudit(tx, actor, {
      entityType: "role_permissions",
      entityId: PERMISSIONS_AUDIT_ID,
      action: "update",
      before: flat(before),
      after: flat(next),
    });
    return completeMatrix({ ...before, ...next });
  });
}

// ---- Roles -------------------------------------------------------

export type RoleInput = { key: string; label: string; basedOn: RoleInfo["basedOn"] };
export type RolePatch = { label?: string; basedOn?: RoleInfo["basedOn"]; sortOrder?: number };

const roleSnapshot = (role: RoleInfo) => ({ key: role.key, label: role.label, basedOn: role.basedOn, sortOrder: role.sortOrder });

async function lockedRole(tx: DbLike, key: string) {
  const [row] = await tx.select().from(roleRecords).where(eq(roleRecords.key, key)).for("update");
  if (!row) throw notFound("Role");
  return row;
}

// Admin's and Software Engineer's behavior is theirs alone: no other role is
// based on them, and neither can be removed.
function assertNotAdminRole(key: string, message: (label: string) => string) {
  if (isAdminRole(key) && isBuiltinRole(key)) throw new ApiError(400, "INVALID_ROLE", message(builtinRoleLabels[key]));
}

// Adds a role based on a built-in one. Its permission cells start as a
// copy of the based-on role's current ones, and its sidebar setting as a
// copy of that role's.
export async function createRole(db: Db, actor: Actor, input: RoleInput): Promise<RoleInfo> {
  assertNotAdminRole(input.basedOn, (label) => `A new role can't be based on ${label}.`);
  const created = await changePolicy(db, async (tx) => {
    const [existing] = await tx.select({ id: roleRecords.id }).from(roleRecords).where(eq(roleRecords.key, input.key));
    if (existing || isBuiltinRole(input.key))
      throw new ApiError(409, "ROLE_EXISTS", "A role with this key already exists.");
    const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${roleRecords.sortOrder}), 0)` }).from(roleRecords);
    const [row] = await tx
      .insert(roleRecords)
      .values({
        key: input.key,
        label: input.label.trim(),
        builtIn: false,
        basedOn: input.basedOn,
        sortOrder: Number(max) + 1,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    const { stored } = await readStored(tx);
    const base = completeMatrix(stored, [input.basedOn])[input.basedOn];
    await tx
      .insert(rolePermissions)
      .values(areas.map((area) => ({ role: input.key, area: area.key, level: base[area.key], createdBy: actor.userId, updatedBy: actor.userId })))
      .onConflictDoNothing();
    await tx.execute(sql`
      insert into role_nav_hidden (role, hidden, created_by, updated_by)
      select ${input.key}, hidden, ${actor.userId}::uuid, ${actor.userId}::uuid
      from role_nav_hidden where role = ${input.basedOn} and archived_at is null
      on conflict (role) do nothing`);
    const info = toRoleInfo(row);
    await writeAudit(tx, actor, { entityType: "role", entityId: row.id, action: "create", before: null, after: roleSnapshot(info) });
    return info;
  });
  return created;
}

// Renames, rebases or reorders a role. A built-in role can be renamed but
// keeps its own behavior; Admin and Software Engineer keep their names too.
export async function updateRole(db: Db, actor: Actor, key: string, patch: RolePatch): Promise<RoleInfo> {
  const updated = await changePolicy(db, async (tx) => {
    const row = await lockedRole(tx, key);
    if (patch.label !== undefined && patch.label.trim().toLowerCase() !== row.label.toLowerCase())
      assertNotAdminRole(key, (label) => `${label} can't be renamed.`);
    if (patch.basedOn !== undefined && patch.basedOn !== row.basedOn) {
      if (row.builtIn) throw new ApiError(400, "INVALID_ROLE", "A built-in role's behavior can't be changed.");
      assertNotAdminRole(patch.basedOn, (label) => `A role can't be based on ${label}.`);
    }
    const before = toRoleInfo(row);
    const [saved] = await tx
      .update(roleRecords)
      .set({
        ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
        ...(patch.basedOn !== undefined ? { basedOn: patch.basedOn } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
        updatedBy: actor.userId,
      })
      .where(eq(roleRecords.id, row.id))
      .returning();
    const after = toRoleInfo(saved);
    await writeAudit(tx, actor, { entityType: "role", entityId: row.id, action: "update", before: roleSnapshot(before), after: roleSnapshot(after) });
    return after;
  });
  return updated;
}

// Archives or restores a role. Built-in roles can be removed too,
// except Admin and Software Engineer; a removed built-in role keeps its
// behavior for any custom role based on it. A role users still hold can't be
// archived until they are reassigned.
export async function setRoleArchived(db: Db, actor: Actor, key: string, archived: boolean): Promise<RoleInfo> {
  const result = await changePolicy(db, async (tx) => {
    const row = await lockedRole(tx, key);
    assertNotAdminRole(row.key, (label) => `${label} can't be removed.`);
    if (archived) {
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(and(eq(users.role, key), isNull(users.archivedAt)));
      if (Number(count) > 0)
        throw new ApiError(
          409,
          "ROLE_IN_USE",
          `${Number(count)} ${Number(count) === 1 ? "person has" : "people have"} this role. Give them another role first.`,
          { count: Number(count) },
        );
    }
    if ((row.archivedAt !== null) === archived) return toRoleInfo(row);
    const [saved] = await tx
      .update(roleRecords)
      .set({ archivedAt: archived ? new Date() : null, updatedBy: actor.userId })
      .where(eq(roleRecords.id, row.id))
      .returning();
    const info = toRoleInfo(saved);
    await writeAudit(tx, actor, {
      entityType: "role",
      entityId: row.id,
      action: archived ? "archive" : "restore",
      before: { archived: !archived },
      after: { archived },
    });
    return info;
  });
  return result;
}

// One transaction moves every holder, including staff without accounts, and
// archives the source only after the updates succeed.
export async function reassignAndArchiveRole(db: Db, actor: Actor, key: string, targetRole: string): Promise<RoleInfo> {
  if (isAdminRole(key) || key === targetRole) throw new ApiError(400, "INVALID_ROLE", "Choose a different role.");
  assertMayGiveRole(actor, targetRole);
  const result = await changePolicy(db, async (tx) => {
    const source = await lockedRole(tx, key);
    if (source.archivedAt) throw new ApiError(409, "ROLE_ARCHIVED", "This role is already removed.");
    const target = await lockedRole(tx, targetRole);
    if (target.archivedAt) throw new ApiError(400, "INVALID_ROLE", "Choose an active role.");
    const holders = await tx.select({ id: users.id, hasAccount: users.hasAccount }).from(users)
      .where(and(eq(users.role, key), isNull(users.archivedAt))).for("update");
    if (holders.length) await tx.update(users).set({ role: targetRole, updatedBy: actor.userId })
      .where(and(eq(users.role, key), isNull(users.archivedAt)));
    // One entry per person, so the change shows with their other ones. Staff
    // without an account show no role.
    for (const holder of holders) if (holder.hasAccount)
      await writeAudit(tx, actor, { entityType: "user", entityId: holder.id, action: "update", before: { role: key }, after: { role: targetRole } });
    const [saved] = await tx.update(roleRecords)
      .set({ archivedAt: new Date(), updatedBy: actor.userId }).where(eq(roleRecords.id, source.id)).returning();
    await writeAudit(tx, actor, { entityType: "role", entityId: source.id, action: "archive",
      before: { archived: false, holders: holders.length }, after: { archived: true, reassignedTo: targetRole, holders: holders.length } });
    return toRoleInfo(saved);
  });
  return result;
}
