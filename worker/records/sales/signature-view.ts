import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS } from "../../../shared/attachments";
import { envelopeStatuses, sendsForSignature, signingRefusal, type EnvelopeStatus, type SignatureRequest, type Signing } from "../../../shared/signatures";
import { fileStorage } from "../../attachments/storage";
import type { Bindings } from "../../bindings";
import type { DbLike } from "../../db/client";
import { attachments, clientContacts, clients, events, leads, proposals, proposalSignatures, proposalVersions } from "../../db/schema";
import { can } from "../../policy";
import { signingProvider } from "../../signing/docusign";
import { liveEventOfLead } from "./proposal-lead";

// What a proposal's page shows of its signing: the requests that went out, and
// what sending the current version would take.

type ProposalRow = typeof proposals.$inferSelect;
export const maySendForSignature = (actor: Actor) => sendsForSignature(actor) && can(actor, "proposals.write");

// Who signs: the client's contact the proposal's page shows (the record's point
// of contact, else the client's first), or whoever inquired while the lead has
// no client yet. Null when that person has no email.
export async function signerOf(db: DbLike, leadId: string): Promise<Signing["signer"] | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) return null;
  if (!lead.clientId) return lead.email.trim() ? { name: lead.name.trim() || lead.email.trim(), email: lead.email.trim() } : null;
  const eventId = await liveEventOfLead(db, leadId);
  const [event] = eventId ? await db.select({ pocContactId: events.pocContactId }).from(events).where(eq(events.id, eventId)) : [];
  const poc = event ? event.pocContactId : lead.pocContactId;
  const contacts = await db.select().from(clientContacts)
    .where(and(eq(clientContacts.clientId, lead.clientId), isNull(clientContacts.archivedAt)))
    .orderBy(asc(clientContacts.sortOrder), asc(clientContacts.createdAt));
  const contact = contacts.find((each) => each.id === poc) ?? contacts[0];
  if (!contact?.email.trim()) return null;
  const [client] = await db.select({ name: clients.name }).from(clients).where(eq(clients.id, lead.clientId));
  return { name: contact.name.trim() || client?.name || contact.email.trim(), email: contact.email.trim() };
}

// Why the proposal can't go out now; null when it can.
export async function refusalOf(db: DbLike, row: ProposalRow): Promise<string | null> {
  const [lead] = await db.select({ status: leads.status }).from(leads).where(eq(leads.id, row.leadId));
  const requests = await db.select({ versionId: proposalSignatures.versionId, status: proposalSignatures.status })
    .from(proposalSignatures).where(eq(proposalSignatures.proposalId, row.id));
  return signingRefusal({ leadLost: lead?.status === "lost", active: row.active, currentVersionId: row.currentVersionId, requests });
}

export async function signaturesOf(
  db: DbLike, actor: Actor, env: Partial<Bindings>, row: ProposalRow, now: Date,
): Promise<{ signatures: SignatureRequest[]; signing: Signing | null }> {
  const sent = await db
    .select({ request: proposalSignatures, versionNumber: proposalVersions.number, signed: attachments })
    .from(proposalSignatures)
    .innerJoin(proposalVersions, eq(proposalVersions.id, proposalSignatures.versionId))
    .leftJoin(attachments, and(eq(attachments.id, proposalSignatures.attachmentId), isNull(attachments.archivedAt)))
    .where(and(eq(proposalSignatures.proposalId, row.id), inArray(proposalSignatures.status, [...envelopeStatuses])))
    .orderBy(desc(proposalSignatures.createdAt), desc(proposalSignatures.id));
  const signatures = await Promise.all(sent.map(async ({ request, versionNumber, signed }): Promise<SignatureRequest> => {
    const file = signed?.variants[0];
    return {
      id: request.id,
      versionId: request.versionId,
      versionNumber: versionNumber!,
      signerName: request.signerName,
      status: request.status as EnvelopeStatus,
      history: request.history,
      signedUrl: signed && file
        ? await fileStorage(env).downloadUrl(file.key, DOWNLOAD_URL_SECONDS, now, { fileName: signed.fileName, contentType: file.contentType, mode: "view" })
        : null,
    };
  }));
  const signer = maySendForSignature(actor) && signingProvider(env) ? await signerOf(db, row.leadId) : null;
  return { signatures, signing: signer && { signer, refusal: await refusalOf(db, row) } };
}
