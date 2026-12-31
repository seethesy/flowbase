import { and, asc, desc, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { ContractListRow, ProposalSentInput, RecordContractInput } from "../../../shared/contracts";
import { LIST_PAGE } from "../../../shared/list-pages";
import type { Db, DbLike } from "../../db/client";
import { addendums, attachments, clients, contracts, events, proposalChangeLog, proposals, proposalVersions, settings } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { writeAudit } from "../../audit/log";
import { emitDomainEvent } from "../../jobs/queue";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { findVisibleEvent, lockEvent, lockVisibleEvent, requireEventClient, visibleEvents } from "../events/events";
import { leadOfEvent, liveEventOfLead, requireLeadClient } from "./proposal-lead";
import { can } from "../../policy";
import { markProposalSent } from "./proposals";
import { defaultBusinessDefaults, businessDefaultsSchema } from "../../../shared/settings";

const contractView = (row: typeof contracts.$inferSelect) => ({
  id: row.id, eventId: row.eventId, proposalId: row.proposalId, versionId: row.versionId,
  signedAt: row.signedAt.toISOString(), clientSigner: row.clientSigner,
  salespersonSigner: row.salespersonSigner, cardOnFile: row.cardOnFile,
  cardLast4: row.cardLast4, attachmentId: row.attachmentId,
});
const addendumView = (row: typeof addendums.$inferSelect) => ({
  id: row.id, eventId: row.eventId, proposalId: row.proposalId, proposalVersionId: row.proposalVersionId,
  changeIds: row.changeIds, sentAt: row.sentAt.toISOString(),
  signedAt: row.signedAt?.toISOString() ?? null,
  reminderSentAt: row.reminderSentAt?.toISOString() ?? null,
});

export async function listEventContracts(db: Db, actor: Actor, eventId: string) {
  await findVisibleEvent(db, actor, eventId);
  return (await db.select().from(contracts).where(eq(contracts.eventId, eventId))).map(contractView);
}
// Every contract of the events the actor may open, a page at a time, the latest
// signed first, each with its file's document and how many addendums its event
// has out for signature.
export async function listContracts(db: Db, actor: Actor, request: PageRequest = {}): Promise<Page<ContractListRow>> {
  type Row = { contract: typeof contracts.$inferSelect; eventTitle: string; clientName: string | null; proposalTitle: string; documentId: string | null; openAddendums: number };
  const list = keyset<Row>([
    { column: contracts.signedAt, type: "timestamp", desc: true, of: (row) => row.contract.signedAt },
    { column: contracts.createdAt, type: "timestamp", desc: true, of: (row) => row.contract.createdAt },
    { column: contracts.id, type: "uuid", desc: true, of: (row) => row.contract.id },
  ], request, LIST_PAGE.contracts);
  const rows: Row[] = await db.select({ contract: contracts, eventTitle: events.title, clientName: clients.name, proposalTitle: proposals.title,
    documentId: sql<string | null>`coalesce(${attachments.documentId}, ${attachments.id})`,
    openAddendums: sql<number>`(select count(*)::int from ${addendums} a where a.event_id = ${contracts.eventId} and a.archived_at is null and a.signed_at is null)` })
    .from(contracts).innerJoin(events, eq(events.id, contracts.eventId))
    .innerJoin(proposals, eq(proposals.id, contracts.proposalId))
    .leftJoin(clients, eq(clients.id, events.clientId))
    .leftJoin(attachments, eq(attachments.id, contracts.attachmentId))
    .where(and(visibleEvents(actor), isNull(events.archivedAt), isNull(contracts.archivedAt), list.where))
    .orderBy(...list.orderBy).limit(list.limit);
  return list.page(rows, (kept) => kept.map(({ contract, ...beside }) => ({ ...contractView(contract), ...beside })));
}
// The signed contract of a proposal's current version, in the caller's
// transaction (its lead's move to Closed, which made or moved the lead's event:
// the contract is that event's). Only a proposal with a sent date is signed.
export async function recordContract(tx: DbLike, actor: Actor, proposalId: string, input: RecordContractInput) {
  const [current] = await tx.select().from(proposals).where(eq(proposals.id, proposalId)).for("update");
  if (!current?.sentAt || !current.currentVersionId)
    throw new ApiError(409, "INVALID_TRANSITION", "Record when the proposal was sent before its signed contract.");
  await requireLeadClient(tx, current.leadId);
  const eventId = await liveEventOfLead(tx, current.leadId);
  if (!eventId) throw new ApiError(409, "NO_EVENT", "The lead has no event to keep its contract.");
  const event = await lockEvent(tx, eventId);
  if (input.attachmentId) {
    // A file of the lead or of its event.
    const [file] = await tx.select().from(attachments).where(and(eq(attachments.id, input.attachmentId),
      or(and(eq(attachments.recordType, "event"), eq(attachments.recordId, event.id)), and(eq(attachments.recordType, "lead"), eq(attachments.recordId, current.leadId))),
      eq(attachments.status, "ready"), isNull(attachments.archivedAt)));
    if (!file || !/\.pdf$/i.test(file.fileName) || file.variants[0]?.contentType !== "application/pdf")
      throw new ApiError(400, "INVALID_ATTACHMENT", "Choose a completed event PDF attachment.");
  }
  await insertContract(tx, actor, event, {
    proposalId, versionId: current.currentVersionId,
    signedAt: new Date(input.signedAt), clientSigner: input.clientSigner,
    salespersonSigner: input.salespersonSigner, cardOnFile: input.cardOnFile,
    cardLast4: input.cardLast4, attachmentId: input.attachmentId,
  });
}
async function insertContract(tx: DbLike, actor: Actor, event: { id: string; bookedAt: Date | null },
  values: Omit<typeof contracts.$inferInsert, "eventId"> & { signedAt: Date }) {
  const [row] = await tx.insert(contracts).values({ ...values, eventId: event.id, createdBy: actor.userId, updatedBy: actor.userId }).returning();
  await writeAudit(tx, actor, { entityType: "contract", entityId: row.id, action: "create", before: null, after: contractView(row) });
  if (!event.bookedAt) {
    await tx.update(events).set({ bookedAt: values.signedAt, updatedBy: actor.userId }).where(eq(events.id, event.id));
    await writeAudit(tx, actor, { entityType: "event", entityId: event.id, action: "update",
      before: { bookedAt: null }, after: { bookedAt: values.signedAt.toISOString() } });
  }
}
// The contract the client signed in DocuSign, on the lead's event. Only the
// client signs there, so it names no company signer. A contract someone
// recorded for the same version by hand stays the one, and takes the file when
// it has none.
export async function insertSignedContract(tx: DbLike, actor: Actor, signed: {
  leadId: string; proposalId: string; versionId: string; signedAt: Date; clientSigner: string; attachmentId: string | null;
}) {
  const { leadId, ...values } = signed;
  const [recorded] = await tx.select().from(contracts)
    .where(and(eq(contracts.versionId, signed.versionId), isNull(contracts.archivedAt))).limit(1);
  if (recorded) {
    if (recorded.attachmentId || !signed.attachmentId) return;
    const [row] = await tx.update(contracts).set({ attachmentId: signed.attachmentId, updatedBy: actor.userId }).where(eq(contracts.id, recorded.id)).returning();
    await writeAudit(tx, actor, { entityType: "contract", entityId: row.id, action: "update", before: contractView(recorded), after: contractView(row) });
    return;
  }
  const eventId = await liveEventOfLead(tx, leadId);
  if (!eventId) throw new ApiError(409, "NO_EVENT", "The lead has no event to keep its contract.");
  await insertContract(tx, actor, await lockEvent(tx, eventId), { ...values, salespersonSigner: "" });
}

// What a person's status change records on the lead's Active proposal (the
// newest when none is marked); a lead with no proposal records nothing. The
// sent date goes in before the move, so the event the move makes holds what the
// sent version names; the contract after it, on that event.
async function recordedProposal(tx: DbLike, leadId: string) {
  const [row] = await tx.select({ id: proposals.id }).from(proposals)
    .where(and(eq(proposals.leadId, leadId), isNull(proposals.archivedAt)))
    .orderBy(desc(proposals.active), desc(proposals.createdAt), desc(proposals.id)).limit(1);
  return row?.id ?? null;
}
export async function recordSentOnMove(tx: DbLike, actor: Actor, leadId: string, sent: ProposalSentInput) {
  if (!can(actor, "proposals.write")) throw forbidden();
  const id = await recordedProposal(tx, leadId);
  if (id) await markProposalSent(tx, actor, id, sent);
}
export async function recordContractOnMove(tx: DbLike, actor: Actor, leadId: string, contract: RecordContractInput) {
  if (!can(actor, "bookings.record")) throw forbidden();
  const id = await recordedProposal(tx, leadId);
  if (id) await recordContract(tx, actor, id, contract);
}

export async function listEventAddendums(db: Db, actor: Actor, eventId: string) {
  await findVisibleEvent(db, actor, eventId);
  return (await db.select().from(addendums).where(eq(addendums.eventId, eventId))).map(addendumView);
}
export async function recordAddendum(db: Db, actor: Actor, eventId: string, input: { proposalVersionId: string; changeIds: string[]; sentAt: string }) {
  await findVisibleEvent(db, actor, eventId);
  return db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    await requireEventClient(tx, eventId);
    const [version] = await tx.select({ proposalId: proposalVersions.proposalId, sentAt: proposalVersions.sentAt }).from(proposalVersions).where(eq(proposalVersions.id, input.proposalVersionId));
    const [proposal] = version ? await tx.select({ leadId: proposals.leadId }).from(proposals).where(eq(proposals.id, version.proposalId)) : [];
    if (!proposal || (await leadOfEvent(tx, eventId)) !== proposal.leadId) throw notFound("Proposal version");
    if (!version!.sentAt) throw new ApiError(409, "INVALID_TRANSITION", "Record the revised proposal as sent before its addendum.");
    const [contract] = await tx.select({ id: contracts.id }).from(contracts).where(eq(contracts.eventId, eventId));
    if (!contract) throw new ApiError(409, "CONTRACT_REQUIRED", "Record a signed contract before an addendum.");
    const changes = await tx.select({ id: proposalChangeLog.id }).from(proposalChangeLog).where(eq(proposalChangeLog.versionId, input.proposalVersionId));
    if (input.changeIds.some((id) => !changes.some((change) => change.id === id)))
      throw new ApiError(400, "INVALID_CHANGE", "Choose changes from this proposal version.");
    const [row] = await tx.insert(addendums).values({ eventId, proposalId: version!.proposalId, proposalVersionId: input.proposalVersionId,
      changeIds: input.changeIds, sentAt: new Date(input.sentAt), createdBy: actor.userId, updatedBy: actor.userId }).returning();
    await writeAudit(tx, actor, { entityType: "addendum", entityId: row.id, action: "create", before: null, after: addendumView(row) });
    return addendumView(row);
  });
}
export async function signAddendum(db: Db, actor: Actor, eventId: string, id: string, signedAt: string) {
  await findVisibleEvent(db, actor, eventId);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(addendums).where(and(eq(addendums.id, id), eq(addendums.eventId, eventId))).for("update");
    if (!row) throw notFound("Addendum");
    if (row.signedAt) throw new ApiError(409, "ALREADY_SIGNED", "This addendum is already signed.");
    const [updated] = await tx.update(addendums).set({ signedAt: new Date(signedAt), updatedBy: actor.userId }).where(eq(addendums.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "addendum", entityId: id, action: "update", before: addendumView(row), after: addendumView(updated) });
    return addendumView(updated);
  });
}

// The most addendums one sweep reminds about; the next sweep takes the rest.
export const ADDENDUM_REMINDER_BATCH = 100;

// One reminder per addendum still unsigned the set number of days after it was
// sent, to the event's salesperson. Run by the cron.
export async function emitAddendumReminders(db: Db, now = new Date()) {
  const [setting] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, "defaults"));
  const parsed = businessDefaultsSchema.safeParse(setting?.value);
  const days = parsed.success ? parsed.data.addendumReminderDays : defaultBusinessDefaults.addendumReminderDays;
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  // Only addendums that can be reminded about: not archived, on a live event with
  // a salesperson, so none of the others takes a place in the batch.
  const remindable = and(isNull(addendums.signedAt), isNull(addendums.reminderSentAt), isNull(addendums.archivedAt),
    isNull(events.archivedAt), isNotNull(events.assignedSalespersonId));
  const due = await db.select({ id: addendums.id }).from(addendums)
    .innerJoin(events, eq(events.id, addendums.eventId))
    .where(and(remindable, lte(addendums.sentAt, cutoff)))
    .orderBy(asc(addendums.sentAt), asc(addendums.id)).limit(ADDENDUM_REMINDER_BATCH);
  let count = 0;
  for (const { id } of due) await db.transaction(async (tx) => {
    const [found] = await tx.select({ row: addendums, salespersonId: events.assignedSalespersonId, title: events.title }).from(addendums)
      .innerJoin(events, eq(events.id, addendums.eventId))
      .where(and(eq(addendums.id, id), remindable)).for("update", { of: addendums });
    if (!found?.salespersonId) return;
    const { row, salespersonId, title } = found;
    await tx.update(addendums).set({ reminderSentAt: now }).where(eq(addendums.id, row.id));
    await emitDomainEvent(tx, { name: "addendum.reminder", entityId: row.id,
      idempotencyKey: `addendum.reminder:${row.id}`, data: { recipientIds: [salespersonId],
        title: `Unsigned addendum: ${title}`, body: `Sent ${row.sentAt.toISOString().slice(0, 10)} and still unsigned.`, link: `/events/${row.eventId}` } });
    count++;
  });
  return count;
}
