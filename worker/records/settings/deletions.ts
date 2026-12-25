import { and, desc, eq, getTableName, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  deletePermission,
  type BulkDelete,
  type ClearResult,
  type DeletableEntity,
  type DeleteResult,
  type DeletedCount,
  type DeletedRecord,
  type PurgeResult,
} from "../../../shared/deletions";
import type { AuditEntity } from "../../../shared/audit";
import { writeAudit } from "../../audit/log";
import { stopAt, type Limited } from "../core/paging";
import { itemTableOf } from "../inventory/inventory-common";
import { PurgeBlocked, purgeRows } from "./purge";
import { purgeTables } from "./purge-rules";
import { can } from "../../policy";
import type { Db, DbLike } from "../../db/client";
import {
  contracts,
  deletions,
  events,
  reservations,
  users,
  vendorOrders,
} from "../../db/schema";
import type { Bindings, FileStore } from "../../bindings";
import { ApiError, forbidden, staffReason } from "../../hono";
import { proposalDeleteBlocked, proposalDeleteName, setProposalArchived } from "../sales/proposals";
import { beoDeleteName, restoreBeoInstead, setBeoArchived } from "../beo/beo";
import { getClient, setClientArchived } from "../sales/clients";
import { getEvent, setEventArchived } from "../events/events";
import { findItem, getItem, setItemArchived } from "../inventory/inventory-items";
import { findVisibleLead, setLeadArchived } from "../leads/leads";
import { orderListDeleteBlocked, orderListDeleteName, setOrderListArchived } from "../inventory/order-lists";
import { getRecipe, recipeDeleteBlocked, setRecipeArchived } from "../kitchen/recipes";
import { findSop, setSopArchived } from "../tasks/sops";
import { setStaffArchived, staffDeleteBlocked, staffDeleteName, staffPurgeBlocked } from "../staff/staff";
import { getVendor, setVendorArchived } from "../inventory/vendors";
import { getVenue, setVenueArchived } from "../sales/venues";
import { errorFields } from "../../errors";

// Bulk delete with Undo. Deleting runs each record's own archive
// (its visibility, locking, audit and domain events) and opens a deletions row
// that hides it from the Show archived lists. A record with linked data is
// skipped with the reason. Restore re-runs the record's restore and closes the
// row: the person who deleted it can (Undo), and an Admin can (Company settings ›
// Archived).

type Entity = {
  // The record's label, read through its visibility rules (404 if hidden).
  name: (db: Db, actor: Actor, id: string) => Promise<string>;
  // Why the record can't be deleted, or null.
  blocked?: (db: DbLike, actor: Actor, id: string) => Promise<string | null>;
  // Why this person can't delete it permanently, or null.
  purgeBlocked?: (db: DbLike, actor: Actor, id: string) => Promise<string | null>;
  archive: (db: Db, actor: Actor, id: string, archived: boolean) => Promise<unknown>;
  // Restores the record in place of the live one that holds its place.
  swap?: (db: Db, actor: Actor, id: string) => Promise<unknown>;
  // The table its row lives in, for Delete permanently, when the type has more
  // than one (purgeTables, purge-rules.ts).
  table?: (db: Db, id: string) => Promise<string>;
  audit: AuditEntity;
};

const exists = async (db: DbLike, query: SQL) => {
  const rows = (await db.execute(sql`select exists (${query}) as found`)) as unknown as { found: boolean }[];
  return Boolean(rows[0]?.found);
};

const entities: Record<DeletableEntity, Entity> = {
  lead: {
    name: async (db, actor, id) => (await findVisibleLead(db, actor, id)).name || "Unnamed lead",
    blocked: async (db, actor, id) => {
      const lead = await findVisibleLead(db, actor, id);
      // Whether the record has a client, whatever its status.
      return lead.clientId ? "already has a client record" : null;
    },
    archive: setLeadArchived,
    audit: "lead",
  },
  client: {
    name: async (db, actor, id) => (await getClient(db, actor, id)).name,
    blocked: async (db, _actor, id) =>
      (await exists(db, sql`select 1 from ${events} where ${events.clientId} = ${id} and ${events.archivedAt} is null`))
        ? "has events"
        : null,
    archive: setClientArchived,
    audit: "client",
  },
  venue: {
    name: async (db, actor, id) => (await getVenue(db, actor, id)).name,
    blocked: async (db, _actor, id) =>
      (await exists(db, sql`select 1 from ${events} where ${events.venueId} = ${id} and ${events.archivedAt} is null`))
        ? "is used by events"
        : null,
    archive: setVenueArchived,
    audit: "venue",
  },
  event: {
    name: async (db, actor, id) => (await getEvent(db, actor, id)).title,
    blocked: async (db, _actor, id) => {
      if (await exists(db, sql`select 1 from ${contracts} where ${contracts.eventId} = ${id} and ${contracts.archivedAt} is null`))
        return "has a signed contract";
      return null;
    },
    archive: setEventArchived,
    audit: "event",
  },
  vendor: {
    name: async (db, actor, id) => (await getVendor(db, actor, id)).name,
    blocked: async (db, _actor, id) =>
      (await exists(
        db,
        sql`select 1 from ${vendorOrders} where ${vendorOrders.vendorId} = ${id} and ${vendorOrders.status} in ('ordered', 'partially_received') and ${vendorOrders.archivedAt} is null`,
      ))
        ? "has open orders"
        : null,
    archive: setVendorArchived,
    audit: "vendor",
  },
  inventory_item: {
    name: async (db, actor, id) => (await getItem(db, actor, id)).name,
    blocked: async (db, actor, id) => {
      if (await exists(db, sql`select 1 from ${reservations} where ${reservations.itemId} = ${id} and ${reservations.archivedAt} is null`))
        return "is reserved for events";
      // Master inventory archives go through approval (as the item's own Archive does).
      const item = await findItem(db, id);
      if (item.kind !== "consumable" && !can(actor, "rentals.apply_directly"))
        return "needs approval to archive Master inventory";
      return null;
    },
    archive: (db, actor, id, archived) => setItemArchived(db, actor, id, archived),
    table: async (db, id) => getTableName(itemTableOf(await findItem(db, id))),
    audit: "inventory_item",
  },
  recipe: {
    name: async (db, actor, id) => (await getRecipe(db, actor, id)).name,
    // Recipes on upcoming event menus are skipped.
    blocked: recipeDeleteBlocked,
    archive: setRecipeArchived,
    audit: "recipe",
  },
  // The staff directory: your own account and people on upcoming
  // shifts are skipped.
  staff_member: {
    name: staffDeleteName,
    blocked: staffDeleteBlocked,
    archive: setStaffArchived,
    purgeBlocked: staffPurgeBlocked,
    audit: "user",
  },
  sop: {
    name: async (db, _actor, id) => (await findSop(db, id)).title,
    archive: setSopArchived,
    audit: "sop",
  },
  // The BEOs tab. The id is the BEO's; the event must be visible. An event has
  // one live BEO, so restoring onto an event that has another swaps the two when asked.
  beo: {
    name: beoDeleteName,
    archive: setBeoArchived,
    swap: restoreBeoInstead,
    audit: "beo",
  },
  // The Purchasing tab: lists past Draft, Rejected or Cancelled are skipped.
  order_list: {
    name: orderListDeleteName,
    blocked: orderListDeleteBlocked,
    archive: setOrderListArchived,
    audit: "order_list",
  },
  // A proposal with its versions; signed or BEO'd ones only by an Admin.
  proposal: {
    name: proposalDeleteName,
    blocked: proposalDeleteBlocked,
    archive: setProposalArchived,
    audit: "proposal",
  },
};

const reasonOf = (error: unknown) => {
  if (error instanceof ApiError && error.status === 404) return "was not found";
  return staffReason(error, "wasn't deleted because something unexpected stopped it");
};

// The record's own archive or restore and its deletions row commit together, so
// an archived record always has its row. The record's transaction runs as a
// savepoint inside this one.
async function archiveAndRecord(db: Db, actor: Actor, entityType: DeletableEntity, id: string, name: string) {
  await db.transaction(async (tx) => {
    await entities[entityType].archive(tx as unknown as Db, actor, id, true);
    await tx.insert(deletions).values({
      entityType,
      entityId: id,
      name,
      deletedBy: actor.userId,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    });
  });
}

// One record's Delete (proposal Delete): refused with 403 or 409 and
// the reason instead of being skipped.
export async function deleteRecord(db: Db, actor: Actor, entityType: DeletableEntity, id: string) {
  if (!can(actor, deletePermission[entityType])) throw forbidden();
  const entity = entities[entityType];
  const name = await entity.name(db, actor, id);
  const reason = await entity.blocked?.(db, actor, id);
  if (reason) throw new ApiError(409, "DELETE_BLOCKED", `"${name}" can't be deleted: it ${reason}.`, { reason });
  await archiveAndRecord(db, actor, entityType, id, name);
  return { id, deleted: true as const };
}

export async function deleteRecords(db: Db, actor: Actor, input: BulkDelete): Promise<DeleteResult> {
  if (!can(actor, deletePermission[input.entityType])) throw forbidden();
  const entity = entities[input.entityType];
  const result: DeleteResult = { deleted: [], skipped: [] };
  for (const id of [...new Set(input.ids)]) {
    let name = "";
    try {
      name = await entity.name(db, actor, id);
      const reason = await entity.blocked?.(db, actor, id);
      if (reason) {
        result.skipped.push({ id, name, reason });
        continue;
      }
      await archiveAndRecord(db, actor, input.entityType, id, name);
      result.deleted.push(id);
    } catch (error) {
      if (!(error instanceof ApiError))
        console.error(JSON.stringify({ event: "bulk_delete_skipped", entityType: input.entityType, entityId: id, ...errorFields(error) }));
      result.skipped.push({ id, name, reason: reasonOf(error) });
    }
  }
  return result;
}

const isAdmin = (actor: Actor) => can(actor, "settings.manage");

// swap: what is in a restored record's place (the event's current BEO) moves to
// Deleted records; without it such a restore is refused.
export async function restoreRecords(db: Db, actor: Actor, input: BulkDelete & { swap?: boolean }): Promise<{ restored: string[] }> {
  if (!can(actor, deletePermission[input.entityType])) throw forbidden();
  const entity = entities[input.entityType];
  const open = await db
    .select()
    .from(deletions)
    .where(
      and(
        eq(deletions.entityType, input.entityType),
        inArray(deletions.entityId, input.ids),
        isNull(deletions.restoredAt),
        isNull(deletions.purgedAt),
      ),
    );
  // Undo is for the person who deleted it; after that, Admins restore.
  if (!isAdmin(actor) && open.some((row) => row.deletedBy !== actor.userId)) throw forbidden();
  const restored: string[] = [];
  for (const row of open) {
    await db.transaction(async (tx) => {
      const each = tx as unknown as Db;
      if (input.swap && entity.swap) await entity.swap(each, actor, row.entityId);
      else await entity.archive(each, actor, row.entityId, false);
      await tx
        .update(deletions)
        .set({ restoredAt: new Date(), restoredBy: actor.userId, updatedBy: actor.userId })
        .where(eq(deletions.id, row.id));
    });
    restored.push(row.entityId);
  }
  return { restored };
}

const stillDeleted = and(isNull(deletions.restoredAt), isNull(deletions.purgedAt));
const openDeletions = (db: DbLike, where?: SQL) => db.select().from(deletions).where(and(stillDeleted, where));
type OpenDeletion = typeof deletions.$inferSelect;
const STORAGE_BATCH = 1000;

// Deletes a purged record's files. A batch the store refuses is logged with its
// keys (the store still removes the ones it can) and the rest go on: the record
// is already gone, so nothing here may fail the purge.
async function deleteFiles(files: FileStore, keys: string[]) {
  for (let at = 0; at < keys.length; at += STORAGE_BATCH) {
    const batch = keys.slice(at, at + STORAGE_BATCH);
    try {
      await files.delete(batch);
    } catch (error) {
      console.error(JSON.stringify({
        event: "purge_files_failed",
        keys: batch,
        ...errorFields(error),
      }));
    }
  }
}

// The reason for a purge that failed for a cause of its own, which is logged.
const FAILED = "couldn't be deleted because something went wrong. Try again later";

// Delete permanently (every type): the deleted
// record's row goes for good with the rows it owns and their files, in one
// transaction; it leaves Company settings › History and can't be restored. A record
// something else still uses, or that can't go for any other reason, is skipped.
// Returns the reason in plain words, or null once purged.
async function purgeOne(db: Db, actor: Actor, env: Partial<Bindings>, row: OpenDeletion): Promise<string | null> {
  const entity = entities[row.entityType];
  let keys: string[];
  try {
    const table = await entity.table?.(db, row.entityId) ?? purgeTables[row.entityType][0];
    keys = await db.transaction(async (tx) => {
      const [root] = (await tx.execute(sql`select archived_at from ${sql.identifier(table)} where id = ${row.entityId}`)) as unknown as
        { archived_at: Date | null }[];
      if (root && !root.archived_at) throw new PurgeBlocked("isn't deleted");
      const refused = root && await entity.purgeBlocked?.(tx, actor, row.entityId);
      if (refused) throw new PurgeBlocked(refused);
      const found = root ? await purgeRows(tx, table, row.entityId) : [];
      if (found.length && !env.FILES) throw new PurgeBlocked("has files, and file storage isn't available to delete them");
      await tx.update(deletions)
        .set({ purgedAt: new Date(), purgedBy: actor.userId, updatedBy: actor.userId })
        .where(eq(deletions.id, row.id));
      await writeAudit(tx, actor, {
        entityType: entity.audit,
        entityId: row.entityId,
        action: "update",
        before: { name: row.name, deletedPermanently: false },
        after: { name: row.name, deletedPermanently: true, files: found.length },
      });
      return found;
    });
  } catch (error) {
    if (error instanceof PurgeBlocked) return error.message;
    if (error instanceof ApiError && error.status === 404) return "was not found";
    console.error(JSON.stringify({
      event: "purge_failed", entityType: row.entityType, id: row.entityId, ...errorFields(error),
    }));
    return FAILED;
  }
  // After the commit: a failed storage delete leaves unreachable files, never a
  // record pointing at missing ones.
  if (keys.length) await deleteFiles(env.FILES!, keys);
  return null;
}

async function purgeAll(db: Db, actor: Actor, env: Partial<Bindings>, rows: OpenDeletion[]) {
  const result: ClearResult = { purged: [], skipped: [] };
  for (const row of rows) {
    const reason = await purgeOne(db, actor, env, row);
    if (reason) result.skipped.push({ id: row.entityId, entityType: row.entityType, name: row.name, reason });
    else result.purged.push({ id: row.entityId, entityType: row.entityType });
  }
  return result;
}

export async function purgeRecords(db: Db, actor: Actor, env: Partial<Bindings>, input: BulkDelete): Promise<PurgeResult> {
  if (!isAdmin(actor)) throw forbidden();
  const rows = await openDeletions(db, and(eq(deletions.entityType, input.entityType), inArray(deletions.entityId, input.ids)));
  const result = await purgeAll(db, actor, env, rows);
  // An id with no open deletion (live, restored or already purged) is left alone.
  const open = new Set(rows.map((row) => row.entityId));
  const notDeleted = [...new Set(input.ids)].filter((id) => !open.has(id)).map((id) => ({ id, name: "", reason: "isn't deleted" }));
  return {
    purged: result.purged.map((row) => row.id),
    skipped: [...result.skipped.map(({ id, name, reason }) => ({ id, name, reason })), ...notDeleted],
  };
}

// Company settings › History's Clear history: Delete permanently for every
// deleted record at once, oldest first; what can't go stays, with the reason.
export async function clearDeleted(db: Db, actor: Actor, env: Partial<Bindings>): Promise<ClearResult> {
  if (!isAdmin(actor)) throw forbidden();
  let rows = await openDeletions(db);
  rows.sort((a, b) => a.deletedAt.getTime() - b.deletedAt.getTime());
  const purged: ClearResult["purged"] = [];
  const failed: ClearResult["skipped"] = [];
  // A record used only by another deleted record (a client by its deleted
  // events) goes on the next pass, once that one has gone. One that failed is
  // not tried again.
  for (;;) {
    const pass = await purgeAll(db, actor, env, rows);
    purged.push(...pass.purged);
    failed.push(...pass.skipped.filter((row) => row.reason === FAILED));
    const blocked = pass.skipped.filter((row) => row.reason !== FAILED);
    if (!pass.purged.length || !blocked.length) return { purged, skipped: [...failed, ...blocked] };
    const left = new Set(blocked.map((row) => `${row.entityType}/${row.id}`));
    rows = rows.filter((row) => left.has(`${row.entityType}/${row.entityId}`));
  }
}

// How many records Clear history would delete: all of them, also those the list
// below leaves out.
export async function countDeleted(db: DbLike, actor: Actor): Promise<DeletedCount> {
  if (!isAdmin(actor)) throw forbidden();
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(deletions).where(stillDeleted);
  return { count: row.count };
}

// Company settings › History: the deleted records not yet restored, newest first.
const MAX_LISTED = 500;
export async function listDeleted(db: DbLike, actor: Actor): Promise<Limited<DeletedRecord>> {
  if (!isAdmin(actor)) throw forbidden();
  const { rows, more } = stopAt(await db
    .select({
      id: deletions.id,
      entityType: deletions.entityType,
      entityId: deletions.entityId,
      name: deletions.name,
      deletedAt: deletions.deletedAt,
      deletedBy: deletions.deletedBy,
      deleterName: users.name,
    })
    .from(deletions)
    .leftJoin(users, eq(users.id, deletions.deletedBy))
    .where(stillDeleted)
    .orderBy(desc(deletions.deletedAt), desc(deletions.id))
    .limit(MAX_LISTED + 1), MAX_LISTED);
  return { more, rows: rows.map((row) => ({
    id: row.id,
    entityType: row.entityType,
    entityId: row.entityId,
    name: row.name,
    deletedAt: row.deletedAt.toISOString(),
    deletedBy: row.deletedBy ? { id: row.deletedBy, name: row.deleterName ?? "" } : null,
  })) };
}
