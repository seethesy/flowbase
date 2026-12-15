import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { clientContacts, clients, events, leadDuplicates } from "../../db/schema";
import { phoneDigits } from "../core/sync";
import { eventSnapshot } from "../events/events";
import { insertClient } from "../sales/clients";
import { clientSalespersonIdsSql } from "../sales/salespeople";

// A record's client from its lead contact. A new lead is linked to the
// one client whose contact has its email (any case) or phone (digits only); a
// person who isn't a client yet becomes one when their record reaches Finished.
// Nothing links when the contact matches more than one client (the matches
// stay in the record's Possible duplicates card with "Link client"), or when the
// one client belongs to a different salesperson than the record (the match
// stays flagged for Admin like a cross-owner duplicate).

export type ClientLink =
  | { outcome: "linked"; clientId: string }
  | { outcome: "already" | "none" | "ambiguous" | "cross_owner" };

// `owners` is every salesperson listed on the client.
type ContactMatch = { clientId: string; contactId: string; byEmail: boolean; owners: string[] };

// Active client contacts matching the record's contact, by client.
async function matchingClients(tx: DbLike, email: string, phone: string) {
  const address = email.trim().toLowerCase();
  const digits = phoneDigits(phone);
  const tests: SQL[] = [];
  if (address) tests.push(sql`lower(${clientContacts.email}) = ${address}`);
  if (digits.length >= 7) tests.push(eq(clientContacts.phoneDigits, digits));
  if (!tests.length) return new Map<string, ContactMatch>();
  const rows = await tx
    .select({
      clientId: clients.id,
      contactId: clientContacts.id,
      byEmail: address ? sql<boolean>`lower(${clientContacts.email}) = ${address}` : sql<boolean>`false`,
      owners: clientSalespersonIdsSql,
      role: clientContacts.role,
    })
    .from(clientContacts)
    .innerJoin(clients, eq(clients.id, clientContacts.clientId))
    .where(and(isNull(clientContacts.archivedAt), isNull(clients.archivedAt), or(...tests)));
  // One contact per client: the email match first, then the Primary POC.
  const byClient = new Map<string, ContactMatch & { role: string }>();
  for (const row of rows) {
    const kept = byClient.get(row.clientId);
    const better = !kept || (row.byEmail && !kept.byEmail) || (row.byEmail === kept.byEmail && row.role === "primary_poc" && kept.role !== "primary_poc");
    if (better) byClient.set(row.clientId, row);
  }
  return byClient;
}

// May the record be linked to a client with these salespeople? A client its
// own salesperson is listed on (any of the client's salespeople), an
// unowned one, or any while the record has no salesperson yet (only Admin and
// the Sales Manager, who see every client, see unassigned records).
const sameOwner = (recordOwner: string | null, clientOwners: readonly string[]) =>
  clientOwners.length === 0 || recordOwner === null || clientOwners.includes(recordOwner);

async function setClient(tx: DbLike, actor: Actor | null, eventId: string, clientId: string, contactId: string | null) {
  const before = await eventSnapshot(tx, eventId);
  await tx
    .update(events)
    .set({ clientId, pocContactId: contactId, updatedBy: actor?.userId ?? null })
    .where(eq(events.id, eventId));
  await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
  // The client match it came from is settled.
  await tx
    .update(leadDuplicates)
    .set({ status: "merged", resolvedAt: new Date(), resolvedBy: actor?.userId ?? null, updatedBy: actor?.userId ?? null })
    .where(and(eq(leadDuplicates.leadId, eventId), eq(leadDuplicates.matchedClientId, clientId), eq(leadDuplicates.status, "open")));
}

// Links the record to the one client its contact matches, if it has none yet.
export async function linkMatchingClient(tx: DbLike, actor: Actor | null, eventId: string): Promise<ClientLink> {
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  if (!event || event.clientId) return { outcome: "already" };
  const matches = await matchingClients(tx, event.contactEmail, event.contactPhone);
  if (matches.size === 0) return { outcome: "none" };
  if (matches.size > 1) return { outcome: "ambiguous" };
  const [match] = matches.values();
  if (!sameOwner(event.assignedSalespersonId, match.owners)) return { outcome: "cross_owner" };
  await setClient(tx, actor, eventId, match.clientId, match.contactId);
  return { outcome: "linked", clientId: match.clientId };
}

// "Link client" on a client match in the record's Possible duplicates card:
// the person chose the client, so it links whatever else matches.
export async function linkClientFromMatch(tx: DbLike, actor: Actor, eventId: string, clientId: string) {
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  if (!event) return;
  const match = (await matchingClients(tx, event.contactEmail, event.contactPhone)).get(clientId);
  await setClient(tx, actor, eventId, clientId, match?.contactId ?? null);
}

// A record a bulk file import created, with the client read from the
// file as its lead contact: linked to the one matching client, else a new
// Person client from that contact (as at Finished). Nothing when the file named
// no client.
export async function linkImportedClient(
  tx: DbLike, actor: Actor, eventId: string, client: { name?: string; phone?: string; email?: string },
): Promise<{ clientId: string | null; linked: boolean }> {
  const name = (client.name ?? "").trim(), email = (client.email ?? "").trim(), phone = (client.phone ?? "").trim();
  if (!name && !email && !phone) return { clientId: null, linked: false };
  await tx.update(events).set({ contactName: name, contactEmail: email, contactPhone: phone, contactPhoneDigits: phoneDigits(phone), updatedBy: actor.userId })
    .where(eq(events.id, eventId));
  const link = await linkMatchingClient(tx, actor, eventId);
  if (link.outcome !== "linked") await ensureFinishedClient(tx, actor, eventId);
  const [row] = await tx.select({ clientId: events.clientId }).from(events).where(eq(events.id, eventId));
  return { clientId: row?.clientId ?? null, linked: link.outcome === "linked" };
}

// The record reached Finished (any path). With no client yet it is linked to its
// one matching client (the match runs again: a client may have been added since)
// or else gets a new Person client from its lead contact, as Primary POC, with
// the record's salesperson. A record with no contact gets none, and its history
// says why.
export async function ensureFinishedClient(tx: DbLike, actor: Actor | null, eventId: string) {
  const link = await linkMatchingClient(tx, actor, eventId);
  if (link.outcome === "linked" || link.outcome === "already") return;
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  const name = event.contactName.trim();
  const email = event.contactEmail.trim();
  const phone = event.contactPhone.trim();
  if (!name && !email && !phone) {
    await writeAudit(tx, actor, {
      entityType: "event",
      entityId: eventId,
      action: "update",
      before: { client: null },
      after: { client: "No client was created at Finished: the record has no contact name, email or phone." },
    });
    return;
  }
  // A match left unlinked (several clients, or another salesperson's) is flagged
  // on the new client as a possible duplicate, for Admin.
  const others = [...(await matchingClients(tx, email, phone)).keys()].map((id) => ({ id, name: "" }));
  const clientId = await insertClient(
    tx,
    actor,
    "all",
    {
      name: name || email || phone,
      kind: "person",
      notes: "",
      tags: [],
      contacts: [{ name: name || email || phone, role: "primary_poc", email: email || undefined, phone: phone || undefined, notes: "" }],
      assignedSalespersonId: event.assignedSalespersonId,
    },
    others,
  );
  const [poc] = await tx.select({ id: clientContacts.id }).from(clientContacts).where(eq(clientContacts.clientId, clientId)).limit(1);
  await setClient(tx, actor, eventId, clientId, poc?.id ?? null);
}
