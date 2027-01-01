import {
  canSeeField,
  redactFieldHistory,
  serializeFields,
} from "../../../shared/visibility";
import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  isPartnerType,
  type Vendor,
  type VendorDetail,
  type VendorHandle,
  type VendorItem,
  type VendorMarketingStatus,
  type VendorType,
  type vendorFieldsSchema,
  type Weekday,
} from "../../../shared/vendors";
import { can } from "../../policy";
import { fullView, listHistoryPage, writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import {
  inventoryConsumableDetails,
  allInventoryItems,
  inventoryRentalDetails,
  vendorContacts,
  vendors,
} from "../../db/schema";
import { forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { setArchived } from "../settings/archive";
import { conflict } from "./inventory-common";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { syncChildren } from "../core/sync";
import { notDeleted } from "../settings/deleted";
import { recordNotesSql, recordNotesText, writeFirstNoteText } from "../notes/record-notes";

// Vendor and distributor directory. Every signed-in user reads it;
// inventory.write edits it. Contacts and the account number are FT+ only: hidden
// from part-time users, who also can't change them. No portal password is ever
// stored; the input schema refuses any field named like one.
type VendorRow = typeof vendors.$inferSelect;
type VendorInput = z.output<typeof vendorFieldsSchema>;

async function toVendors(db: DbLike, actor: Actor, rows: VendorRow[]) {
  if (!rows.length) return [];
  const contacts = canSeeField(actor, "vendor_contact")
    ? await db
        .select()
        .from(vendorContacts)
        .where(
          and(
            inArray(
              vendorContacts.vendorId,
              rows.map((row) => row.id),
            ),
            isNull(vendorContacts.archivedAt),
          ),
        )
        .orderBy(asc(vendorContacts.sortOrder))
    : [];
  // Notes are the Company notes of each vendor's Notes card, as one text.
  const notes = await recordNotesText(db, "vendor", rows.map((row) => row.id));
  return rows.map((row): Vendor =>
    serializeFields<Vendor>(actor, "vendor", {
      id: row.id,
      name: row.name,
      type: row.type,
      portalUrl: row.portalUrl,
      accountNumber: row.accountNumber,
      contacts: contacts
        .filter((contact) => contact.vendorId === row.id)
        .map(({ id, name, role, email, phone }) => ({
          id,
          name,
          role,
          email,
          phone,
        })),
      orderCutoff: row.orderCutoff,
      deliveryDays: row.deliveryDays as Weekday[],
      minimumOrderCents: row.minimumOrderCents,
      leadTimeDays: row.leadTimeDays,
      orderingInstructions: row.orderingInstructions,
      notes: notes.get(row.id) ?? "",
      handles: row.handles as VendorHandle[],
      marketingStatus: row.marketingStatus,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }),
  );
}

export async function listVendors(
  db: Db,
  actor: Actor,
  filter: { archived?: boolean; search?: string; types?: VendorType[]; marketingStatuses?: VendorMarketingStatus[] },
  page: PageRequest = {},
): Promise<Page<Vendor>> {
  const paging = keyset<VendorRow>(
    [
      { column: vendors.name, type: "text", of: (row) => row.name },
      { column: vendors.id, type: "uuid", of: (row) => row.id },
    ],
    page,
  );
  const term = filter.search ? `%${filter.search}%` : undefined;
  const rows = await db
    .select()
    .from(vendors)
    .where(
      and(
        filter.archived
          ? and(isNotNull(vendors.archivedAt), notDeleted("vendor", vendors.id))
          : isNull(vendors.archivedAt),
        filter.types?.length ? inArray(vendors.type, filter.types) : undefined,
        // Marketing › Partners' Status filter.
        filter.marketingStatuses?.length ? inArray(vendors.marketingStatus, filter.marketingStatuses) : undefined,
        term
          // The name, or the vendor's Company notes; personal notes are never searched.
          ? or(ilike(vendors.name, term), sql`${recordNotesSql("vendor", vendors.id)} ilike ${term}`)
          : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) => toVendors(db, actor, kept));
}

export async function findVendor(db: DbLike, id: string) {
  const [row] = await db.select().from(vendors).where(eq(vendors.id, id));
  if (!row) throw notFound("Vendor");
  return row;
}

// What the vendor supplies. Consumables they're the preferred vendor for and
// rentals sub-rented from them, live items only, by name.
export async function vendorItems(
  db: DbLike,
  vendorId: string,
): Promise<VendorItem[]> {
  const rows = await db
    .select({
      id: allInventoryItems.id,
      name: allInventoryItems.name,
      code: allInventoryItems.code,
      kind: allInventoryItems.kind,
      subtype: allInventoryItems.subtype,
      subRental: sql<boolean>`coalesce(${inventoryRentalDetails.vendorId} = ${vendorId}, false)`,
    })
    .from(allInventoryItems)
    .leftJoin(
      inventoryRentalDetails,
      and(
        eq(inventoryRentalDetails.itemId, allInventoryItems.id),
        or(
          eq(inventoryRentalDetails.vendorId, vendorId),
          eq(inventoryRentalDetails.supplierId, vendorId),
        ),
      ),
    )
    .leftJoin(
      inventoryConsumableDetails,
      and(
        eq(inventoryConsumableDetails.itemId, allInventoryItems.id),
        eq(inventoryConsumableDetails.preferredVendorId, vendorId),
      ),
    )
    .where(
      and(
        isNull(allInventoryItems.archivedAt),
        or(
          isNotNull(inventoryRentalDetails.itemId),
          isNotNull(inventoryConsumableDetails.itemId),
        ),
      ),
    )
    .orderBy(asc(allInventoryItems.name), asc(allInventoryItems.id));
  return rows.map(({ subRental, ...item }) => ({
    ...item,
    relation: subRental ? ("sub_rental" as const) : ("supplies" as const),
  }));
}

export async function getVendor(
  db: DbLike,
  actor: Actor,
  id: string,
): Promise<VendorDetail> {
  const [vendor] = await toVendors(db, actor, [await findVendor(db, id)]);
  return { ...vendor, items: await vendorItems(db, id) };
}

// The vendor as an audit snapshot: every field, whoever is writing.
async function vendorSnapshot(db: DbLike, id: string) {
  const [vendor] = await toVendors(db, fullView, [await findVendor(db, id)]);
  return vendor;
}

// History hides contacts and the account number from part-time users, as
// toVendors does.
export async function vendorHistory(
  db: DbLike,
  actor: Actor,
  id: string,
  page: PageRequest = {},
) {
  await findVendor(db, id);
  return listHistoryPage(
    db,
    "vendor",
    id,
    (changes) => redactFieldHistory(actor, "vendor", changes),
    page,
  );
}

async function requireUniqueName(db: DbLike, name: string, exceptId?: string) {
  const [clash] = await db
    .select({ id: vendors.id, name: vendors.name })
    .from(vendors)
    .where(
      and(
        sql`lower(${vendors.name}) = lower(${name})`,
        isNull(vendors.archivedAt),
        exceptId ? sql`${vendors.id} <> ${exceptId}` : undefined,
      ),
    );
  if (clash)
    throw conflict(
      "DUPLICATE_VENDOR",
      `${clash.name} is already in the vendor directory.`,
    );
}

const vendorValues = (input: VendorInput, actor: Actor) => ({
  name: input.name,
  type: input.type,
  portalUrl: input.portalUrl,
  orderCutoff: input.orderCutoff,
  deliveryDays: input.deliveryDays,
  minimumOrderCents: input.minimumOrderCents,
  leadTimeDays: input.leadTimeDays,
  orderingInstructions: input.orderingInstructions,
  marketingStatus: input.marketingStatus,
  // Omitted keeps the stored handles.
  ...(input.handles !== undefined && { handles: input.handles.map(({ platform, handle }) => ({ platform, handle: handle.trim() })) }),
  ...(input.accountNumber !== undefined && {
    accountNumber: input.accountNumber,
  }),
  updatedBy: actor.userId,
});

// marketing.write adds and edits partners (photographers,
// videographers, event partners) without vendors.write; any other vendor type,
// as the new or the stored type, needs vendors.write.
export function requireVendorWrite(actor: Actor, ...types: VendorType[]) {
  if (can(actor, "vendors.write")) return;
  if (can(actor, "marketing.write") && types.every(isPartnerType)) return;
  throw forbidden();
}

// The vendor's Notes card: its Company notes are written by whoever may edit
// the vendor.
export async function mayWriteVendorNotes(db: DbLike, actor: Actor, id: string): Promise<boolean> {
  const { type } = await findVendor(db, id);
  return can(actor, "vendors.write") || (can(actor, "marketing.write") && isPartnerType(type));
}

// Contacts and the account number are FT+ to see and so to change; omitted keeps
// the stored ones.
function requireContactAccess(actor: Actor, input: VendorInput) {
  if (
    (input.contacts !== undefined || input.accountNumber !== undefined) &&
    !canSeeField(actor, "vendor_contact")
  )
    throw forbidden();
}

async function syncContacts(
  tx: DbLike,
  vendorId: string,
  input: VendorInput,
) {
  if (!input.contacts) return;
  const live = await tx
    .select()
    .from(vendorContacts)
    .where(
      and(
        eq(vendorContacts.vendorId, vendorId),
        isNull(vendorContacts.archivedAt),
      ),
    );
  await syncChildren(
    live,
    input.contacts,
    ({ name, role, email, phone }, sortOrder) => ({ name, role, email, phone, sortOrder }),
    {
      insert: (rows) =>
        tx.insert(vendorContacts).values(rows.map(({ input: { name, role, email, phone }, sortOrder }) =>
          ({ vendorId, name, role, email, phone, sortOrder }))),
      update: (id, { name, role, email, phone }, sortOrder) =>
        tx
          .update(vendorContacts)
          .set({ name, role, email, phone, sortOrder })
          .where(eq(vendorContacts.id, id)),
      archive: (ids) =>
        tx
          .update(vendorContacts)
          .set({ archivedAt: new Date() })
          .where(inArray(vendorContacts.id, ids)),
    },
  );
}

async function insertVendor(tx: DbLike, actor: Actor, input: VendorInput) {
  const [row] = await tx
    .insert(vendors)
    .values({ ...vendorValues(input, actor), createdBy: actor.userId })
    .returning({ id: vendors.id });
  await syncContacts(tx, row.id, input);
  // Notes a vendor is made with are its first Company note.
  await writeFirstNoteText(tx, actor, "vendor", row.id, input.notes);
  await writeAudit(tx, actor, {
    entityType: "vendor",
    entityId: row.id,
    action: "create",
    before: null,
    after: await vendorSnapshot(tx, row.id),
  });
  await emitDomainEvent(tx, { name: "vendor.created", entityId: row.id });
  return row.id;
}

export async function createVendor(
  db: Db,
  actor: Actor,
  input: VendorInput,
): Promise<VendorDetail> {
  requireVendorWrite(actor, input.type);
  requireContactAccess(actor, input);
  await requireUniqueName(db, input.name);
  const id = await db.transaction((tx) => insertVendor(tx, actor, input));
  return getVendor(db, actor, id);
}

// The live vendor with this name (any case), created with the given type when
// there is none. Imports call it inside their transaction, e.g. the bar import
// for "Imperio".
export async function ensureVendor(
  tx: DbLike,
  actor: Actor,
  vendor: { name: string; type: VendorType },
): Promise<string> {
  const name = vendor.name.trim();
  const [found] = await tx
    .select({ id: vendors.id })
    .from(vendors)
    .where(
      and(
        sql`lower(${vendors.name}) = lower(${name})`,
        isNull(vendors.archivedAt),
      ),
    );
  if (found) return found.id;
  return insertVendor(tx, actor, {
    name,
    type: vendor.type,
    portalUrl: "",
    orderCutoff: "",
    deliveryDays: [],
    minimumOrderCents: null,
    leadTimeDays: null,
    orderingInstructions: "",
    notes: "",
    marketingStatus: "potential",
  });
}

export async function updateVendor(
  db: Db,
  actor: Actor,
  id: string,
  input: VendorInput,
): Promise<VendorDetail> {
  const stored = await findVendor(db, id);
  requireVendorWrite(actor, stored.type, input.type);
  requireContactAccess(actor, input);
  await requireUniqueName(db, input.name, id);
  await db.transaction(async (tx) => {
    const before = await vendorSnapshot(tx, id);
    await tx
      .update(vendors)
      .set(vendorValues(input, actor))
      .where(eq(vendors.id, id));
    await syncContacts(tx, id, input);
    // Items keep the vendor's current name as their preferred vendor label.
    await tx
      .update(inventoryConsumableDetails)
      .set({ preferredVendor: input.name })
      .where(eq(inventoryConsumableDetails.preferredVendorId, id));
    await writeAudit(tx, actor, {
      entityType: "vendor",
      entityId: id,
      action: "update",
      before,
      after: await vendorSnapshot(tx, id),
    });
    await emitDomainEvent(tx, { name: "vendor.updated", entityId: id });
  });
  return getVendor(db, actor, id);
}

export async function setVendorArchived(
  db: Db,
  actor: Actor,
  id: string,
  archived: boolean,
): Promise<VendorDetail> {
  const current = await findVendor(db, id);
  if (!archived) await requireUniqueName(db, current.name, id);
  await setArchived(db, actor, id, archived, {
    update: (tx, values) =>
      tx.update(vendors).set(values).where(eq(vendors.id, id)),
    audit: { entityType: "vendor", snapshot: vendorSnapshot },
    event: "vendor",
  });
  return getVendor(db, actor, id);
}

// Names of live and archived vendors by id, for items that link to them.
export async function vendorNames(db: DbLike, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db
    .select({ id: vendors.id, name: vendors.name })
    .from(vendors)
    .where(inArray(vendors.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

// The vendor an item links to must be live.
export async function requireLiveVendor(db: DbLike, id: string) {
  const row = await findVendor(db, id);
  if (row.archivedAt)
    throw conflict("VENDOR_ARCHIVED", `${row.name} is archived.`);
  return row;
}

// A consumable's vendor from a typed name: the directory's vendor when one goes
// by that name, else the name alone.
export async function vendorNamed(db: DbLike, name: string) {
  const named = name.trim();
  // ilike reads % and _ as wildcards, so the name is compared once more.
  const found = named ? (await db.select({ id: vendors.id, name: vendors.name }).from(vendors)
    .where(and(ilike(vendors.name, named), isNull(vendors.archivedAt))))
    .filter((vendor) => vendor.name.toLowerCase() === named.toLowerCase()) : [];
  return found.length === 1
    ? { preferredVendorId: found[0].id, preferredVendor: found[0].name }
    : { preferredVendorId: null, preferredVendor: named };
}
