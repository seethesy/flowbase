import { serializeFields, redactFieldHistory } from "../../../shared/visibility";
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
  type SQL,
} from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { clientHasSalesperson, clientSalespeopleOf, clientSalespersonIdsOf, clientSalespersonIdsSql, requireSalespeople, writeClientSalespeople } from "./salespeople";
import {
  clientCreateSchema,
  clientInputSchema,
  clientNameFor,
  type Client,
  type ClientContactChange,
} from "../../../shared/core-records";
import type { z } from "zod";
import { STALE_CODE, type Version } from "../../../shared/schema-primitives";
import { fullView, listHistoryPage, writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { clientContacts, clients } from "../../db/schema";
import { ApiError, forbidden, notFound, requireVersion } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can, clientScope, type Scope } from "../../policy";
import { setArchived } from "../settings/archive";
import {
  groupBy,
  indexBy,
  keyset,
  type Page,
  type PageRequest,
} from "../core/paging";
import { phoneDigits, syncChildren } from "../core/sync";
import { notDeleted } from "../settings/deleted";
import { recordNotesText, writeFirstNoteText } from "../notes/record-notes";

type ClientRow = typeof clients.$inferSelect;
type ContactRow = typeof clientContacts.$inferSelect;
type ClientCreate = z.output<typeof clientCreateSchema>;
type ClientUpdate = z.output<typeof clientInputSchema> & Partial<Version>;
type ContactInput = ClientUpdate["contacts"][number];

// Clients the actor may see: all for Admin, Technical and Sales Manager,
// their own for a salesperson (every client they are listed on),
// none for other roles.
export function visibleClients(actor: Actor): SQL | undefined {
  const scope = clientScope(actor);
  if (scope === "all") return undefined;
  if (scope === "own") return or(eq(clients.assignedSalespersonId, actor.userId), clientHasSalesperson(actor.userId));
  return sql`false`;
}

export function requireClientAccess(actor: Actor): Scope {
  const scope = clientScope(actor);
  if (scope === "none") throw forbidden();
  return scope;
}

const toContact = (row: ContactRow, actor: Actor) =>
  serializeFields(actor, "client_contact", {
    id: row.id,
    name: row.name,
    role: row.role,
    email: row.email,
    phone: row.phone,
    notes: row.notes,
  });

async function toClients(db: DbLike, actor: Actor, rows: ClientRow[]) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const contacts = await db
    .select()
    .from(clientContacts)
    .where(
      and(
        inArray(clientContacts.clientId, ids),
        isNull(clientContacts.archivedAt),
      ),
    )
    .orderBy(asc(clientContacts.sortOrder));
  const showDuplicates = clientScope(actor) === "all";
  const duplicateIds = rows
    .map((row) => row.possibleDuplicateOfId)
    .filter((id): id is string => Boolean(id));
  const duplicates =
    showDuplicates && duplicateIds.length
      ? await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(inArray(clients.id, duplicateIds))
      : [];
  const contactsByClient = groupBy(contacts, (contact) => contact.clientId);
  const duplicateById = indexBy(duplicates, (duplicate) => duplicate.id);
  const salespeople = await clientSalespeopleOf(db, ids);
  // Notes are the Company notes of each client's Notes card, as one text.
  const notes = await recordNotesText(db, "client", ids);
  return rows.map((row): Client =>
    serializeFields<Client>(actor, "client", {
      id: row.id,
      name: row.name,
      kind: row.kind,
      assignedSalespersonId: row.assignedSalespersonId,
      salespeople: salespeople.get(row.id) ?? [],
      notes: notes.get(row.id) ?? "",
      tags: row.tags,
      contacts: (contactsByClient.get(row.id) ?? []).map((contact) =>
        toContact(contact, actor),
      ),
      possibleDuplicateOf:
        (row.possibleDuplicateOfId &&
          duplicateById.get(row.possibleDuplicateOfId)) ||
        null,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }),
  );
}

export async function listClients(
  db: Db,
  actor: Actor,
  filter: { archived?: boolean; search?: string; flagged?: boolean },
  page: PageRequest = {},
): Promise<Page<Client>> {
  const scope = requireClientAccess(actor);
  const paging = keyset<ClientRow>(
    [
      { column: clients.name, type: "text", of: (row) => row.name },
      { column: clients.id, type: "uuid", of: (row) => row.id },
    ],
    page,
  );
  // Search matches the client's name or any live contact's name, as
  // the Clients screen did on what it had loaded.
  const term = filter.search ? `%${filter.search}%` : undefined;
  const rows = await db
    .select()
    .from(clients)
    .where(
      and(
        visibleClients(actor),
        filter.archived
          ? and(isNotNull(clients.archivedAt), notDeleted("client", clients.id))
          : isNull(clients.archivedAt),
        term
          ? or(
              ilike(clients.name, term),
              sql`exists (select 1 from ${clientContacts} where ${clientContacts.clientId} = ${clients.id} and ${clientContacts.archivedAt} is null and ${clientContacts.name} ilike ${term})`,
            )
          : undefined,
        filter.flagged && scope === "all"
          ? isNotNull(clients.possibleDuplicateOfId)
          : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) => toClients(db, actor, kept));
}

// A client the actor may see, archived or not; otherwise 404, never 403.
// With `lock`, the row is locked first: the visibility check then runs
// on the current row, after any concurrent reassignment has committed, and the
// row can't be reassigned until the caller's transaction ends.
export async function findVisibleClient(
  db: DbLike,
  actor: Actor,
  id: string,
  lock?: "update" | "share",
) {
  requireClientAccess(actor);
  if (lock)
    await db
      .select({ id: clients.id })
      .from(clients)
      .where(eq(clients.id, id))
      .for(lock);
  const [row] = await db
    .select()
    .from(clients)
    .where(and(eq(clients.id, id), visibleClients(actor)));
  if (!row) throw notFound("Client");
  return row;
}

export async function getClient(db: Db, actor: Actor, id: string) {
  const [client] = await toClients(db, actor, [
    await findVisibleClient(db, actor, id),
  ]);
  return client;
}

// The client as an audit snapshot: every field, whoever is writing.
export async function clientSnapshot(db: DbLike, id: string) {
  const [row] = await db.select().from(clients).where(eq(clients.id, id));
  const [client] = await toClients(db, fullView, [row]);
  return client;
}

// History hides what toClients hides from the caller: contact email and phone from
// part-time users, and the possible-duplicate match from salespeople.
export async function clientHistory(db: DbLike, actor: Actor, id: string, page: PageRequest = {}) {
  await findVisibleClient(db, actor, id);
  return listHistoryPage(db, "client", id, (changes) =>
    redactFieldHistory(actor, "client", changes), page);
}

// Clients whose live contacts share an email or phone with the new contacts.
async function findDuplicates(db: DbLike, contacts: ContactInput[]) {
  const emails = contacts
    .map((contact) => contact.email?.toLowerCase())
    .filter((email): email is string => Boolean(email));
  const phones = contacts
    .map((contact) => phoneDigits(contact.phone ?? ""))
    .filter((digits) => digits.length >= 7);
  if (!emails.length && !phones.length) return [];
  return db
    .selectDistinct({
      id: clients.id,
      name: clients.name,
      salespeople: sql<string[]>`${clientSalespersonIdsSql}::jsonb`,
    })
    .from(clientContacts)
    .innerJoin(clients, eq(clientContacts.clientId, clients.id))
    .where(
      and(
        isNull(clientContacts.archivedAt),
        or(
          emails.length
            ? inArray(sql`lower(${clientContacts.email})`, emails)
            : undefined,
          phones.length
            ? inArray(clientContacts.phoneDigits, phones)
            : undefined,
        ),
      ),
    );
}

const contactValues = (input: ContactInput, sortOrder: number) => ({
  name: input.name,
  role: input.role,
  notes: input.notes,
  sortOrder,
  ...(input.email !== undefined && { email: input.email }),
  ...(input.phone !== undefined && {
    phone: input.phone,
    phoneDigits: phoneDigits(input.phone),
  }),
});

async function syncContacts(
  tx: DbLike,
  clientId: string,
  inputs: ContactInput[],
) {
  const existing = await tx
    .select()
    .from(clientContacts)
    .where(
      and(
        eq(clientContacts.clientId, clientId),
        isNull(clientContacts.archivedAt),
      ),
    );
  await syncChildren(
    existing,
    inputs,
    contactValues,
    {
      insert: (rows) =>
        tx.insert(clientContacts).values(rows.map(({ input, sortOrder }) => ({
          clientId, ...contactValues(input, sortOrder),
        }))),
      update: (id, input, sortOrder) =>
        tx
          .update(clientContacts)
          .set(contactValues(input, sortOrder))
          .where(eq(clientContacts.id, id)),
      archive: (ids) =>
        tx
          .update(clientContacts)
          .set({ archivedAt: new Date() })
          .where(inArray(clientContacts.id, ids)),
    },
  );
}

export type ClientDuplicates = {
  visible: { id: string; name: string }[];
  hidden: { id: string; name: string }[];
};

// Matches for new contacts. Admin, Technical and Sales Manager see every match. A
// salesperson sees only their own clients; a match among clients they can't see is
// "hidden": flagged to Admin on the new client, never returned to them.
export async function checkDuplicates(
  db: DbLike,
  actor: Actor,
  scope: Scope,
  contacts: ContactInput[],
): Promise<ClientDuplicates> {
  const matches = await findDuplicates(db, contacts);
  const visible =
    scope === "all"
      ? matches
      : matches.filter((match) => match.salespeople.includes(actor.userId));
  const hidden = matches.filter((match) => !visible.includes(match));
  return {
    visible: visible.map(({ id, name }) => ({ id, name })),
    hidden: hidden.map(({ id, name }) => ({ id, name })),
  };
}

export const duplicateClientError = (duplicates: ClientDuplicates["visible"]) =>
  new ApiError(
    409,
    "POSSIBLE_DUPLICATE",
    "A client with this email or phone already exists.",
    { duplicates },
  );

// Inserts the client, its contacts and the client events inside the caller's
// transaction; returns the new id.
// actor null: the system (a record reaching Finished), with scope "all".
export async function insertClient(
  tx: DbLike,
  actor: Actor | null,
  scope: Scope,
  input: Pick<
    ClientCreate,
    "name" | "kind" | "notes" | "tags" | "contacts" | "assignedSalespersonId"
  > & { salespeopleIds?: string[] },
  hidden: ClientDuplicates["hidden"],
): Promise<string> {
  // Someone who sees only their own clients is the new client's only
  // salesperson; anyone else picks the list (checked like an event's), and the
  // system copies the salesperson it is given.
  const salespeople =
    scope === "own" && actor ? [actor.userId]
    : input.salespeopleIds ?? (input.assignedSalespersonId ? [input.assignedSalespersonId] : []);
  if (actor && scope === "all" && input.salespeopleIds) await requireSalespeople(tx, input.salespeopleIds);
  const [row] = await tx
    .insert(clients)
    .values({
      // A Person client is named for its Primary POC.
      name: clientNameFor(input),
      kind: input.kind,
      tags: input.tags,
      assignedSalespersonId: salespeople[0] ?? null,
      possibleDuplicateOfId: hidden[0]?.id ?? null,
      createdBy: actor?.userId ?? null,
      updatedBy: actor?.userId ?? null,
    })
    .returning({ id: clients.id });
  await writeClientSalespeople(tx, actor, row.id, salespeople);
  await syncContacts(tx, row.id, input.contacts);
  // Notes a client is made with are its first Company note.
  await writeFirstNoteText(tx, actor, "client", row.id, input.notes);
  await writeAudit(tx, actor, {
    entityType: "client",
    entityId: row.id,
    action: "create",
    before: null,
    after: await clientSnapshot(tx, row.id),
  });
  await emitDomainEvent(tx, { name: "client.created", entityId: row.id });
  if (hidden.length)
    await emitDomainEvent(tx, {
      name: "client.duplicate_flagged",
      entityId: row.id,
      data: { possibleDuplicateOfIds: hidden.map((match) => match.id) },
    });
  return row.id;
}

// Creates a client. A matching email or phone warns Admin and Sales Manager (409
// with the matches). A salesperson is warned only about their own clients; a match
// among clients they can't see is flagged to Admin instead, and nothing about it
// is returned to them.
export async function createClient(
  db: Db,
  actor: Actor,
  input: ClientCreate,
): Promise<Client> {
  const scope = requireClientAccess(actor);
  const { visible, hidden } = await checkDuplicates(
    db,
    actor,
    scope,
    input.contacts,
  );
  if (visible.length && !input.allowDuplicate)
    throw duplicateClientError(visible);
  const id = await db.transaction((tx) =>
    insertClient(tx, actor, scope, input, hidden),
  );
  return getClient(db, actor, id);
}

export async function updateClient(
  db: Db,
  actor: Actor,
  id: string,
  input: ClientUpdate,
): Promise<Client> {
  const scope = requireClientAccess(actor);
  await db.transaction(async (tx) => {
    // Authorized and version-checked against the current row, locked until this
    // save commits.
    const current = await findVisibleClient(tx, actor, id, "update");
    requireVersion(current.updatedAt, input.updatedAt, "client");
    const before = await clientSnapshot(tx, id);
    // Only managers change the salespeople; a salesperson keeps the
    // client as it is. `salespeopleIds` replaces the list; an older caller's
    // `assignedSalespersonId` keeps it when unchanged, else makes a list of one.
    const previous = await clientSalespersonIdsOf(tx, id);
    const next =
      scope !== "all" ? undefined
      : input.salespeopleIds !== undefined ? input.salespeopleIds
      : input.assignedSalespersonId !== undefined && input.assignedSalespersonId !== current.assignedSalespersonId
        ? (input.assignedSalespersonId ? [input.assignedSalespersonId] : [])
        : undefined;
    // Someone new must be someone the Salespeople picker offers;
    // keeping someone already listed is always allowed.
    if (next) await requireSalespeople(tx, next.filter((person) => !previous.includes(person)));
    await tx
      .update(clients)
      .set({
        // A Person client is named for its Primary POC whatever name was sent;
        // switching to Organization keeps that name, now editable.
        name: clientNameFor(input),
        kind: input.kind,
        tags: input.tags,
        updatedBy: actor.userId,
      })
      .where(eq(clients.id, id));
    if (next) await writeClientSalespeople(tx, actor, id, next);
    await syncContacts(tx, id, input.contacts);
    await writeAudit(tx, actor, {
      entityType: "client",
      entityId: id,
      action: "update",
      before,
      after: await clientSnapshot(tx, id),
    });
    await emitDomainEvent(tx, { name: "client.updated", entityId: id });
  });
  return getClient(db, actor, id);
}

// The phone and email of the contact a lead's or an event's Client field shows
// (its point of contact, else the client's first), changed on that record's page:
// an edit of the client, by someone who may change it, inside the caller's
// transaction. `was` holds the values the person started from.
export async function updateShownContact(
  tx: DbLike,
  actor: Actor,
  shown: { clientId: string | null; pocContactId: string | null },
  { was, ...typed }: ClientContactChange,
) {
  if (!shown.clientId) throw new ApiError(400, "INVALID_REQUEST", "Choose a client before changing its phone or email.");
  if (!can(actor, "clients.write")) throw forbidden();
  const client = await findVisibleClient(tx, actor, shown.clientId, "update");
  const contacts = await tx.select().from(clientContacts)
    .where(and(eq(clientContacts.clientId, client.id), isNull(clientContacts.archivedAt)))
    .orderBy(asc(clientContacts.sortOrder));
  const contact = contacts.find((each) => each.id === shown.pocContactId) ?? contacts[0];
  if (!contact) throw new ApiError(400, "INVALID_REQUEST", "This client has no contact to change.");
  if (was && (["phone", "email"] as const).some((key) => was[key] !== undefined && was[key] !== contact[key]))
    throw new ApiError(409, STALE_CODE, "This client changed since you opened it. Load the current version and make your changes again.");
  const phone = typed.phone ?? contact.phone;
  const email = typed.email ?? contact.email;
  if (phone === contact.phone && email === contact.email) return;
  const before = await clientSnapshot(tx, client.id);
  await tx.update(clientContacts).set({ phone, phoneDigits: phoneDigits(phone), email }).where(eq(clientContacts.id, contact.id));
  await tx.update(clients).set({ updatedBy: actor.userId }).where(eq(clients.id, client.id));
  await writeAudit(tx, actor, { entityType: "client", entityId: client.id, action: "update", before, after: await clientSnapshot(tx, client.id) });
  await emitDomainEvent(tx, { name: "client.updated", entityId: client.id });
}

export async function setClientArchived(
  db: Db,
  actor: Actor,
  id: string,
  archived: boolean,
): Promise<Client> {
  await setArchived(db, actor, id, archived, {
    lock: (tx) => findVisibleClient(tx, actor, id, "update"),
    update: (tx, values) =>
      tx.update(clients).set(values).where(eq(clients.id, id)),
    audit: { entityType: "client", snapshot: clientSnapshot },
    event: "client",
  });
  return getClient(db, actor, id);
}
