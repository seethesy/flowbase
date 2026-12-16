import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { clientContacts, clients, events, leadDuplicates, leads } from "../../db/schema";
import { phoneDigits } from "../core/sync";
import { eventSnapshot } from "../events/events";
import { leadSnapshot } from "./lead-audit";
import { insertClient } from "../sales/clients";
import { clientSalespersonIdsSql } from "../sales/salespeople";

// A lead's or event's client from a contact. A new lead is linked to the one
// client whose contact has its email (any case) or phone (digits only); a
// person who isn't a client yet becomes one when the lead's event is made, or
// when an event with no client reaches Finished. Nothing links when the contact
// matches more than one client (the matches stay in the lead's Possible
// duplicates card with "Link client"), or when the one client belongs to a
// different salesperson than the record (the match stays flagged for Admin
// like a cross-owner duplicate).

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

// The record a client is linked to: a lead (its event, when it has one with no
// client yet, follows) or an event made without a lead.
export type ClientTarget = { kind: "lead" | "event"; id: string };
type Contact = { name: string; email: string; phone: string };

async function setClient(tx: DbLike, actor: Actor | null, target: ClientTarget, clientId: string, contactId: string | null) {
  if (target.kind === "event") {
    const before = await eventSnapshot(tx, target.id);
    await tx.update(events).set({ clientId, pocContactId: contactId, updatedBy: actor?.userId ?? null }).where(eq(events.id, target.id));
    await writeAudit(tx, actor, { entityType: "event", entityId: target.id, action: "update", before, after: await eventSnapshot(tx, target.id) });
    return;
  }
  const before = await leadSnapshot(tx, target.id);
  await tx.update(leads).set({ clientId, pocContactId: contactId, updatedBy: actor?.userId ?? null }).where(eq(leads.id, target.id));
  await writeAudit(tx, actor, { entityType: "lead", entityId: target.id, action: "update", before, after: await leadSnapshot(tx, target.id) });
  const [event] = await tx.select({ id: events.id }).from(events)
    .where(and(eq(events.leadId, target.id), isNull(events.clientId), eq(events.internal, false)));
  if (event) await setClient(tx, actor, { kind: "event", id: event.id }, clientId, contactId);
  // The client match it came from is settled.
  await tx
    .update(leadDuplicates)
    .set({ status: "merged", resolvedAt: new Date(), resolvedBy: actor?.userId ?? null, updatedBy: actor?.userId ?? null })
    .where(and(eq(leadDuplicates.leadId, target.id), eq(leadDuplicates.matchedClientId, clientId), eq(leadDuplicates.status, "open")));
}

// What linking reads of the record: its client, salesperson and contact.
async function linkSource(tx: DbLike, target: ClientTarget): Promise<{ clientId: string | null; owner: string | null; contact: Contact } | null> {
  if (target.kind === "lead") {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, target.id));
    return lead ? { clientId: lead.clientId, owner: lead.assignedSalespersonId, contact: { name: lead.name, email: lead.email, phone: lead.phone } } : null;
  }
  const [event] = await tx.select().from(events).where(eq(events.id, target.id));
  if (!event) return null;
  const [lead] = event.leadId ? await tx.select().from(leads).where(eq(leads.id, event.leadId)) : [];
  return { clientId: event.clientId, owner: event.assignedSalespersonId,
    contact: { name: lead?.name ?? "", email: lead?.email ?? "", phone: lead?.phone ?? "" } };
}

async function linkToMatch(tx: DbLike, actor: Actor | null, target: ClientTarget, contact?: Contact): Promise<ClientLink> {
  const source = await linkSource(tx, target);
  if (!source || source.clientId) return { outcome: "already" };
  const from = contact ?? source.contact;
  const matches = await matchingClients(tx, from.email, from.phone);
  if (matches.size === 0) return { outcome: "none" };
  if (matches.size > 1) return { outcome: "ambiguous" };
  const [match] = matches.values();
  if (!sameOwner(source.owner, match.owners)) return { outcome: "cross_owner" };
  await setClient(tx, actor, target, match.clientId, match.contactId);
  return { outcome: "linked", clientId: match.clientId };
}

// Links the lead to the one client its contact matches, if it has none yet.
export const linkMatchingClient = (tx: DbLike, actor: Actor | null, leadId: string): Promise<ClientLink> =>
  linkToMatch(tx, actor, { kind: "lead", id: leadId });

// Links an event made without a lead to the one client this contact matches,
// if it has none yet.
export const linkEventToMatchingClient = (tx: DbLike, actor: Actor | null, eventId: string, contact: Contact): Promise<ClientLink> =>
  linkToMatch(tx, actor, { kind: "event", id: eventId }, contact);

// "Link client" on a client match in the lead's Possible duplicates card:
// the person chose the client, so it links whatever else matches.
export async function linkClientFromMatch(tx: DbLike, actor: Actor, leadId: string, clientId: string) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) return;
  const match = (await matchingClients(tx, lead.email, lead.phone)).get(clientId);
  await setClient(tx, actor, { kind: "lead", id: leadId }, clientId, match?.contactId ?? null);
}

// Links the record to its one matching client, else makes a Person client from
// the contact (as Primary POC, with the record's salesperson). A record with no
// contact gets none, and its history says why (`when` names the moment).
async function linkOrCreateClient(tx: DbLike, actor: Actor | null, target: ClientTarget, when: string, contact?: Contact) {
  const link = await linkToMatch(tx, actor, target, contact);
  if (link.outcome === "linked" || link.outcome === "already") return link;
  const source = (await linkSource(tx, target))!;
  const from = contact ?? source.contact;
  const name = from.name.trim();
  const email = from.email.trim();
  const phone = from.phone.trim();
  if (!name && !email && !phone) {
    await writeAudit(tx, actor, {
      entityType: target.kind,
      entityId: target.id,
      action: "update",
      before: { client: null },
      after: { client: `No client was created ${when}: the record has no contact name, email or phone.` },
    });
    return link;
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
      assignedSalespersonId: source.owner,
    },
    others,
  );
  const [poc] = await tx.select({ id: clientContacts.id }).from(clientContacts).where(eq(clientContacts.clientId, clientId)).limit(1);
  await setClient(tx, actor, target, clientId, poc?.id ?? null);
  return link;
}

// A record a file import created, with the client read from the file: linked
// to the one matching client, else a new Person client from that contact.
// Nothing when the file named no client. A lead keeps the contact as its own.
export async function linkImportedClient(
  tx: DbLike, actor: Actor, target: ClientTarget, client: { name?: string; phone?: string; email?: string },
): Promise<{ clientId: string | null; linked: boolean }> {
  const contact = { name: (client.name ?? "").trim(), email: (client.email ?? "").trim(), phone: (client.phone ?? "").trim() };
  if (!contact.name && !contact.email && !contact.phone) return { clientId: null, linked: false };
  if (target.kind === "lead")
    await tx.update(leads).set({ name: contact.name, email: contact.email, phone: contact.phone, phoneDigits: phoneDigits(contact.phone), updatedBy: actor.userId })
      .where(eq(leads.id, target.id));
  const link = await linkOrCreateClient(tx, actor, target, "on import", contact);
  const source = await linkSource(tx, target);
  return { clientId: source?.clientId ?? null, linked: link.outcome === "linked" };
}

// The lead's event is being made: with no client yet the lead is linked to its
// one matching client (the match runs again: a client may have been added
// since) or else gets a new Person client from its contact. Returns the lead's
// client, if it has one now.
export async function ensureLeadClient(tx: DbLike, actor: Actor | null, leadId: string): Promise<string | null> {
  await linkOrCreateClient(tx, actor, { kind: "lead", id: leadId }, "with the event");
  return (await linkSource(tx, { kind: "lead", id: leadId }))?.clientId ?? null;
}

// An event reached Finished (any path) with no client: its lead's client, a
// match for its lead's contact, or a new Person client from that contact. An
// event with no lead has no contact to make one from, and its history says so.
export async function ensureFinishedClient(tx: DbLike, actor: Actor | null, eventId: string) {
  const [event] = await tx.select({ clientId: events.clientId, leadId: events.leadId, internal: events.internal }).from(events).where(eq(events.id, eventId));
  if (!event || event.clientId || event.internal) return;
  if (event.leadId) {
    const clientId = await ensureLeadClient(tx, actor, event.leadId);
    const [now] = await tx.select({ clientId: events.clientId }).from(events).where(eq(events.id, eventId));
    if (clientId && !now?.clientId) {
      const [lead] = await tx.select({ pocContactId: leads.pocContactId }).from(leads).where(eq(leads.id, event.leadId));
      await setClient(tx, actor, { kind: "event", id: eventId }, clientId, lead?.pocContactId ?? null);
    }
    return;
  }
  await linkOrCreateClient(tx, actor, { kind: "event", id: eventId }, "at Finished");
}
