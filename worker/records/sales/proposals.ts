import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { hasDefaultTemplate, publishedTemplateVersion, templateVersionOwner } from "../settings/document-templates";
import { rentalItems, writeLinkedFromProposal } from "../events/linked-inventory";
import { checkEventDrinks, savedValue as savedEventDrinks, writeEventDrinks } from "../events/drinks";
import { structuredDocumentSchema, structuredPricing } from "../../../shared/structured-document";
import type { ProposalPricing } from "../../../shared/proposal-pricing";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { isForward, pipelineStatuses, type PipelineStatus } from "../../../shared/pipeline";
import { DOWNLOAD_URL_SECONDS, UPLOAD_URL_SECONDS } from "../../../shared/attachments";
import {
  manualProposalStages,
  manualProposalTargets,
  proposalStageLabels,
  uploadableProposalStages,
  proposalPath,
  proposalUploadRefusal,
  type Proposal,
  type ProposalDetail,
  type ProposalLibraryFile,
  type ProposalStage,
  type ProposalStageChangeEntry,
  type ProposalUploadTicket,
  type ProposalVersion,
  type proposalCreateSchema,
  type proposalInputSchema,
  type proposalStageChangeSchema,
  type proposalUploadSchema,
} from "../../../shared/proposals";
import { fileStorage } from "../../attachments/storage";
import { generatedFileName } from "../../../shared/file-names";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import {
  attachments,
  beos,
  contracts,
  documentTemplateVersions,
  events,
  approvalRequests,
  proposalMappings,
  proposalVersionMappings,
  proposalChangeLog,
  proposals,
  proposalStageHistory,
  proposalVersions,
  users,
  type ProposalFile,
} from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can, eventScope } from "../../policy";
import { advanceEventStatus, changeEventStatus, eventSnapshot, findVisibleEvent, requireEventClient, savePaymentMethodAtClosing, visibleEvents } from "../events/events";
import { closeForDeletedSubject, registerApprovalSubject, requestApproval } from "../inventory/approvals";
import { syncProposalRentalHolds } from "../inventory/reservations";
import { indexBy } from "../core/paging";
import { markPlanningStale } from "../events/planning-stale";
import { draftUnfinished } from "../../../shared/proposal-drafts";
import { ensureProposalDrafts, findProposalTemplate } from "./proposal-drafts";
import { setLeadSalesperson } from "./salespeople";

// Proposals and their versions. A proposal belongs to one
// event and is visible to whoever can open that event and read proposals.
type ProposalRow = typeof proposals.$inferSelect;

async function userNames(db: DbLike, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  const rows = wanted.length
    ? await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, wanted))
    : [];
  return indexBy(rows, (row) => row.id);
}

// The Admin and the record's salesperson may delete a proposal.
const isAdmin = (actor: Actor) => can(actor, "settings.manage");
export const mayDeleteProposal = (actor: Actor, row: { assignedSalespersonId: string | null }) =>
  can(actor, "proposals.write") &&
  (isAdmin(actor) || (!!row.assignedSalespersonId && row.assignedSalespersonId === actor.userId));

async function toProposals(db: DbLike, rows: ProposalRow[], actor?: Actor): Promise<Proposal[]> {
  if (!rows.length) return [];
  const versionIds = rows
    .map((row) => row.currentVersionId)
    .filter((id): id is string => !!id);
  const [names, current, approvals] = await Promise.all([
    userNames(
      db,
      rows.map((row) => row.assignedSalespersonId),
    ),
    versionIds.length
      ? db
          .select({ id: proposalVersions.id, number: proposalVersions.number, draft: proposalVersions.draft })
          .from(proposalVersions)
          .where(inArray(proposalVersions.id, versionIds))
      : Promise.resolve([]),
    versionIds.length ? db.select({ subjectId: approvalRequests.subjectId,
      status: approvalRequests.status, createdAt: approvalRequests.createdAt })
      .from(approvalRequests).where(and(eq(approvalRequests.subjectType, "proposal_version"),
        inArray(approvalRequests.subjectId, versionIds)))
      .orderBy(desc(approvalRequests.createdAt)) : Promise.resolve([]),
  ]);
  const numberOf = indexBy(current, (row) => row.id);
  const approvalOf = indexBy(approvals, (row) => row.subjectId);
  return rows.map((row) => ({
    id: row.id,
    eventId: row.eventId,
    clientId: row.clientId,
    title: row.title,
    assignedSalesperson: row.assignedSalespersonId
      ? (names.get(row.assignedSalespersonId) ?? {
          id: row.assignedSalespersonId,
          name: "",
        })
      : null,
    notes: row.notes,
    stage: row.stage,
    lostReason: row.lostReason,
    currentVersion:
      (row.currentVersionId && numberOf.get(row.currentVersionId)?.number) ||
      null,
    approvalStatus: row.currentVersionId ? approvalOf.get(row.currentVersionId)?.status ?? null : null,
    // The current version is a generated draft that isn't complete.
    unfinished: (() => {
      const draft = row.currentVersionId ? numberOf.get(row.currentVersionId)?.draft : null;
      return draft ? draftUnfinished(draft) : false;
    })(),
    canDelete: actor ? mayDeleteProposal(actor, row) : false,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

// The proposal as an audit snapshot: the salesperson by id.
async function proposalSnapshot(db: DbLike, id: string) {
  const [row] = await db.select().from(proposals).where(eq(proposals.id, id));
  const [proposal] = await toProposals(db, [row]);
  const snapshot: Record<string, unknown> = {
    ...proposal,
    assignedSalespersonId: row.assignedSalespersonId,
  };
  delete snapshot.assignedSalesperson;
  delete snapshot.canDelete;
  return snapshot;
}

export async function findVisibleProposal(db: DbLike, actor: Actor, id: string) {
  const [row] = await db
    .select()
    .from(proposals)
    .where(and(eq(proposals.id, id), isNull(proposals.archivedAt)));
  if (!row) throw notFound("Proposal");
  // An event the actor can't open hides its proposals too.
  await findVisibleEvent(db, actor, row.eventId).catch((error: unknown) => {
    throw error instanceof ApiError && error.status === 404
      ? notFound("Proposal")
      : error;
  });
  return row;
}

// The event's proposals, oldest first.
export async function listProposals(
  db: Db,
  actor: Actor,
  eventId: string,
): Promise<Proposal[]> {
  await findVisibleEvent(db, actor, eventId);
  const rows = await db
    .select()
    .from(proposals)
    .where(and(eq(proposals.eventId, eventId), isNull(proposals.archivedAt)))
    .orderBy(asc(proposals.createdAt), asc(proposals.id));
  return toProposals(db, rows, actor);
}

// A version's file with a view link (opens in the browser) and a
// download link, both under its name: the uploaded file's own name, or for a
// version Flowbase made (a draft or a generated version) "<Event title> -
// Proposal v<n>.docx|pdf".
type VersionNaming = { eventTitle: string; number: number | null; generated: boolean };
const file = async (
  storage: ReturnType<typeof fileStorage>,
  stored: ProposalFile,
  now: Date,
  naming: VersionNaming,
) => {
  const fileName = naming.generated
    ? generatedFileName(naming.eventTitle, `Proposal${naming.number ? ` v${naming.number}` : ""}`, stored.contentType)
    : stored.fileName;
  const signed = (mode: "view" | "download") =>
    storage.downloadUrl(stored.key, DOWNLOAD_URL_SECONDS, now, { fileName, contentType: stored.contentType, mode });
  return { fileName: stored.fileName, size: stored.size, url: await signed("view"), downloadUrl: await signed("download") };
};
const isGenerated = (version: { draft: unknown; pricing: unknown; document?: unknown }) => Boolean(version.draft || version.pricing || version.document);

// One proposal with its versions and stage history, both newest first. Download
// links are signed only when there is a version to download.
export async function getProposal(
  db: DbLike,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  now = new Date(),
): Promise<ProposalDetail> {
  const row = await findVisibleProposal(db, actor, id);
  const [event] = await db.select({ title: events.title }).from(events).where(eq(events.id, row.eventId));
  const [[proposal], versions, history, approvals, changes] = await Promise.all([
    toProposals(db, [row], actor),
    db
      .select()
      .from(proposalVersions)
      .where(
        and(
          eq(proposalVersions.proposalId, id),
          eq(proposalVersions.status, "ready"),
        ),
      )
      .orderBy(desc(proposalVersions.number)),
    db
      .select()
      .from(proposalStageHistory)
      .where(eq(proposalStageHistory.proposalId, id))
      .orderBy(desc(proposalStageHistory.createdAt), desc(proposalStageHistory.id)),
    db.select({ id: approvalRequests.id, status: approvalRequests.status, subjectId: approvalRequests.subjectId })
      .from(approvalRequests).where(and(eq(approvalRequests.subjectType, "proposal_version"), eq(approvalRequests.subjectId, row.currentVersionId ?? "00000000-0000-0000-0000-000000000000")))
      .orderBy(desc(approvalRequests.createdAt)).limit(1),
    db.select().from(proposalChangeLog).where(eq(proposalChangeLog.proposalId, id))
      .orderBy(desc(proposalChangeLog.createdAt), desc(proposalChangeLog.id)),
  ]);
  const names = await userNames(db, [
    ...versions.map((version) => version.createdBy),
    ...history.map((change) => change.createdBy),
    ...changes.map((change) => change.createdBy),
  ]);
  const person = (userId: string | null) =>
    userId ? (names.get(userId) ?? { id: userId, name: "" }) : null;
  const storage = versions.length ? fileStorage(env) : undefined;
  const currentRow = versions.find((version) => version.id === row.currentVersionId);
  return {
    ...proposal,
    pricing: currentRow?.pricing ?? null,
    currentGenerated: Boolean(currentRow?.draft),
    approval: approvals[0] ? { id: approvals[0].id, status: approvals[0].status, versionId: approvals[0].subjectId } : null,
    sentAt: row.sentAt?.toISOString() ?? null,
    sentMethod: row.sentMethod,
    changeLog: changes.map((change) => ({ id: change.id, versionId: change.versionId,
      path: change.path, oldValue: change.oldValue, newValue: change.newValue,
      actor: person(change.createdBy), at: change.createdAt.toISOString() })),
    versions: storage
      ? await Promise.all(
          versions.map(
            async (version): Promise<ProposalVersion> => {
              const naming = { eventTitle: event?.title ?? row.title, number: version.number, generated: isGenerated(version) };
              return {
              id: version.id,
              number: version.number!,
              docx: version.docx ? await file(storage, version.docx, now, naming) : null,
              pdf: version.pdf ? await file(storage, version.pdf, now, naming) : null,
              uploadedBy: person(version.createdBy),
              uploadedAt: version.completedAt!.toISOString(),
              sentAt: version.sentAt?.toISOString() ?? null,
              sentMethod: version.sentMethod,
              current: version.id === row.currentVersionId,
              structured: Boolean(version.document),
              templateVersion: version.document?.templateVersion ?? null,
            };
            },
          ),
        )
      : [],
    history: history.map(
      (change): ProposalStageChangeEntry => ({
        id: change.id,
        from: change.fromStage,
        to: change.toStage,
        reason: change.reason,
        manual: change.manual,
        actor: person(change.createdBy),
        at: change.createdAt.toISOString(),
      }),
    ),
    urlsExpireAt: storage
      ? new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString()
      : null,
  };
}

// The Proposals library: for each event the actor can open, the most
// recently uploaded ready version among its live proposals, with signed links.
export async function listProposalFiles(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  now = new Date(),
): Promise<ProposalLibraryFile[]> {
  // Every proposal the caller can open, with its latest uploaded
  // version when it has one.
  const listed = await db
    .select({
      proposalId: proposals.id,
      title: proposals.title,
      stage: proposals.stage,
      assignedSalespersonId: proposals.assignedSalespersonId,
      active: proposals.active,
      createdAt: proposals.createdAt,
      eventId: events.id,
      eventName: events.title,
    })
    .from(proposals)
    .innerJoin(events, eq(events.id, proposals.eventId))
    .where(and(isNull(proposals.archivedAt), isNull(events.archivedAt), visibleEvents(actor)))
    .orderBy(desc(proposals.createdAt), desc(proposals.id));
  if (!listed.length) return [];
  // file-less proposals get a generated draft first (the draft
  // generator); a failure never keeps the list from loading.
  await ensureProposalDrafts(db, env, listed.map((row) => row.proposalId)).catch((error: unknown) => {
      console.error(JSON.stringify({ message: "proposal draft generation failed", error: String(error) }));
    });
  const versions = await db
    .select({
      proposalId: proposalVersions.proposalId,
      versionId: proposalVersions.id,
      number: proposalVersions.number,
      completedAt: proposalVersions.completedAt,
      docx: proposalVersions.docx,
      pdf: proposalVersions.pdf,
      draft: proposalVersions.draft,
      pricing: proposalVersions.pricing,
    })
    .from(proposalVersions)
    .where(and(eq(proposalVersions.status, "ready"), inArray(proposalVersions.proposalId, listed.map((row) => row.proposalId))))
    .orderBy(desc(proposalVersions.completedAt), desc(proposalVersions.number));
  // Newest first, so the first row per proposal is the one shown.
  const latestOf = indexBy(versions, (row) => row.proposalId);
  const versionIds = [...latestOf.values()].map((row) => row.versionId);
  const approvals = versionIds.length ? await db.select({ subjectId: approvalRequests.subjectId, status: approvalRequests.status })
    .from(approvalRequests)
    .where(and(eq(approvalRequests.subjectType, "proposal_version"), inArray(approvalRequests.subjectId, versionIds)))
    .orderBy(desc(approvalRequests.createdAt)) : [];
  // indexBy keeps the first row: the newest request per version.
  const approvalOf = indexBy(approvals, (row) => row.subjectId);
  // Final: the client signed a contract for this exact version.
  const signed = new Set(versionIds.length ? (await db.select({ versionId: contracts.versionId }).from(contracts)
    .where(and(inArray(contracts.versionId, versionIds), isNull(contracts.archivedAt))))
    .map((row) => row.versionId) : []);
  const storage = fileStorage(env);
  const rows = await Promise.all(listed.map(async (row): Promise<ProposalLibraryFile> => {
    const version = latestOf.get(row.proposalId);
    const naming = { eventTitle: row.eventName, number: version?.number ?? null, generated: version ? isGenerated(version) : false };
    return {
      proposalId: row.proposalId,
      title: row.title,
      stage: row.stage,
      event: { id: row.eventId, name: row.eventName },
      versionId: version?.versionId ?? null,
      versionNumber: version?.number ?? null,
      uploadedAt: version?.completedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      docx: version?.docx ? await file(storage, version.docx, now, naming) : null,
      pdf: version?.pdf ? await file(storage, version.pdf, now, naming) : null,
      approved: version ? approvalOf.get(version.versionId)?.status === "approved" : false,
      final: version ? signed.has(version.versionId) : false,
      unfinished: version?.draft ? draftUnfinished(version.draft) : false,
      active: row.active,
      canDelete: mayDeleteProposal(actor, row),
    };
  }));
  // Latest upload (or, without one, creation) first.
  return rows.sort((a, b) => (b.uploadedAt ?? b.createdAt).localeCompare(a.uploadedAt ?? a.createdAt));
}

// The salesperson a proposal is assigned to: whoever the caller names when they
// see every event, otherwise the caller (a salesperson works their own events).
const salespersonFor = (
  actor: Actor,
  named: string | null | undefined,
  fallback: string | null,
) =>
  eventScope(actor) === "all"
    ? named === undefined
      ? fallback
      : named
    : actor.userId;

// Inserts the proposal in Client communication, its first stage history row, its
// audit row and proposal.created inside the caller's transaction (lead conversion
// shares it); returns the new id.
export async function insertProposal(
  tx: DbLike,
  actor: Actor | null,
  input: {
    eventId: string;
    clientId: string | null;
    title: string;
    assignedSalespersonId: string | null;
    notes: string;
  },
): Promise<string> {
  // A new proposal becomes its event's Active one. The event
  // row is locked so two new proposals can't both take it.
  const [locked] = await tx.select({ internal: events.internal }).from(events).where(eq(events.id, input.eventId)).for("update");
  // An internal event has no proposals.
  if (locked?.internal) throw new ApiError(400, "INTERNAL_EVENT", "An internal event has no proposals.");
  await tx.update(proposals).set({ active: false, updatedBy: actor?.userId ?? null })
    .where(and(eq(proposals.eventId, input.eventId), eq(proposals.active, true)));
  const [row] = await tx
    .insert(proposals)
    .values({
      ...input,
      active: true,
      stage: "p_creation",
      createdBy: actor?.userId ?? null,
      updatedBy: actor?.userId ?? null,
    })
    .returning({ id: proposals.id });
  await tx.insert(proposalStageHistory).values({
    proposalId: row.id,
    fromStage: null,
    toStage: "p_creation",
    createdBy: actor?.userId ?? null,
    updatedBy: actor?.userId ?? null,
  });
  await writeAudit(tx, actor, {
    entityType: "proposal",
    entityId: row.id,
    action: "create",
    before: null,
    after: await proposalSnapshot(tx, row.id),
  });
  await emitDomainEvent(tx, {
    name: "proposal.created",
    entityId: row.id,
    data: { eventId: input.eventId },
  });
  return row.id;
}

export async function createProposal(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  input: z.output<typeof proposalCreateSchema>,
): Promise<ProposalDetail> {
  const event = await findVisibleEvent(db, actor, input.eventId);
  const id = await db.transaction(async (tx) => {
    const salesperson = salespersonFor(actor, input.assignedSalespersonId, event.assignedSalespersonId);
    await setEventSalesperson(tx, actor, event.id, salesperson);
    return insertProposal(tx, actor, {
      eventId: event.id,
      clientId: event.clientId,
      title: input.title,
      assignedSalespersonId: salesperson,
      notes: input.notes,
    });
  });
  return getProposal(db, actor, env, id);
}

// The Documents menu's Proposal, made once. Runs in the caller's
// transaction with the event row locked, so two clicks never make two: with an
// open proposal already there, it answers that one. A new one is titled with
// the event's title and takes its salesperson as New proposal does.
export async function ensureEventProposal(tx: DbLike, actor: Actor, eventId: string) {
  const [existing] = await tx.select({ id: proposals.id, currentVersionId: proposals.currentVersionId }).from(proposals)
    .where(and(eq(proposals.eventId, eventId), isNull(proposals.archivedAt)))
    .orderBy(desc(proposals.active), desc(proposals.createdAt), desc(proposals.id))
    .limit(1);
  if (existing) return { id: existing.id, created: false, hasVersion: existing.currentVersionId !== null };
  const event = await findVisibleEvent(tx, actor, eventId);
  const salesperson = salespersonFor(actor, undefined, event.assignedSalespersonId);
  await setEventSalesperson(tx, actor, eventId, salesperson);
  const id = await insertProposal(tx, actor, {
    eventId, clientId: event.clientId, title: event.title, assignedSalespersonId: salesperson, notes: "",
  });
  return { id, created: true, hasVersion: false };
}

// A record reaching P Creation (by any path: its status control, a
// table, an import or a proposal moving it along) starts its proposal: one in
// P Creation with the record's title, client and salesperson, unless it already
// has an open one, so moving back and forth never makes a second. Runs inside
// the status change's transaction; the draft from the template follows
// (draftEventProposals here, or on the next visit to Leads › Proposals).
export async function startProposalAtPCreation(tx: DbLike, actor: Actor | null, eventId: string) {
  const [open] = await tx.select({ id: proposals.id }).from(proposals)
    .where(and(eq(proposals.eventId, eventId), isNull(proposals.archivedAt), sql`${proposals.stage} <> 'lost'`))
    .limit(1);
  if (open) return null;
  const [event] = await tx.select({ title: events.title, clientId: events.clientId,
    salespersonId: events.assignedSalespersonId }).from(events).where(eq(events.id, eventId));
  if (!event) return null;
  return insertProposal(tx, actor, {
    eventId, clientId: event.clientId, title: event.title, assignedSalespersonId: event.salespersonId, notes: "",
  });
}

// Drafts the record's file-less proposals from the Admin's template right
// after a status change, so the draft is there when the record is opened. With no
// template or no file storage nothing is drafted; the status change
// has already been saved and never fails because of this.
export async function draftEventProposals(db: Db, env: Partial<Bindings>, eventId: string) {
  try {
    if (!env.FILES?.get || !env.FILES.put) return;
    const live = await db.select({ id: proposals.id }).from(proposals)
      .where(and(eq(proposals.eventId, eventId), isNull(proposals.archivedAt)));
    await ensureProposalDrafts(db, env, live.map((row) => row.id));
  } catch (error) {
    console.error(JSON.stringify({ message: "proposal draft after status change failed", eventId, error: String(error) }));
  }
}

// Whether the Admin has uploaded a proposal template (Word
// drafts). Whether a default structured proposal template exists
// (Settings › Templates), which the proposal editor starts from.
export async function proposalTemplateStatus(db: Db) {
  return { exists: (await findProposalTemplate(db)) !== null, structured: await hasDefaultTemplate(db, "proposal") };
}

export async function updateProposal(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  input: z.output<typeof proposalInputSchema>,
): Promise<ProposalDetail> {
  const current = await findVisibleProposal(db, actor, id);
  await db.transaction(async (tx) => {
    const before = await proposalSnapshot(tx, id);
    // The salesperson is the record's; choosing one here writes the
    // Events record, and every proposal of it follows (migration 0106).
    await setEventSalesperson(tx, actor, current.eventId,
      salespersonFor(actor, input.assignedSalespersonId, current.assignedSalespersonId));
    await tx
      .update(proposals)
      .set({
        title: input.title,
        notes: input.notes,
        updatedBy: actor.userId,
      })
      .where(eq(proposals.id, id));
    await writeAudit(tx, actor, {
      entityType: "proposal",
      entityId: id,
      action: "update",
      before,
      after: await proposalSnapshot(tx, id),
    });
    await emitDomainEvent(tx, { name: "proposal.updated", entityId: id });
  });
  return getProposal(db, actor, env, id);
}

const SYNCED_FROM_PROPOSAL = "Synced from proposal";
const SYNCED_FROM_EVENT = "Synced from event";
// The record statuses a person's move carries to the Active proposal.
const eventSyncedProposalStages = [...manualProposalStages, "p_sent", "closed"] as const;
const pipelineSyncStatuses = ["inquiry", "pitching", "p_creation", "p_sent", "negotiation", "closing"] as const;

// A person moving the record's status moves its
// primary proposal too: its Active proposal, while it is open. That covers every
// stage a proposal can share with the record, P Sent and Closed included (the
// browser first asks when the proposal isn't sent or the contract isn't
// signed). Lost marks every open proposal Lost with the record's reason. Each
// move is recorded as "Synced from event" and doesn't move the record back (no
// loop). Runs in the status change's transaction.
export async function syncProposalsFromEvent(
  tx: DbLike,
  actor: Actor,
  eventId: string,
  change: { to: string; reason: string },
) {
  const open = await tx.select().from(proposals)
    .where(and(eq(proposals.eventId, eventId), isNull(proposals.archivedAt),
      sql`${proposals.stage} not in ('closed', 'lost')`))
    .orderBy(desc(proposals.createdAt), desc(proposals.id))
    .for("update");
  if (change.to === "lost") {
    for (const proposal of open)
      await changeStage(tx, actor, proposal, { to: "lost", reason: SYNCED_FROM_EVENT, lostReason: change.reason, manual: false, synced: true });
    return;
  }
  // The Active proposal follows the record, when it is open. An event
  // with no Active proposal (none was ever marked) falls back to the newest open.
  const [active] = await tx.select({ id: proposals.id }).from(proposals)
    .where(and(eq(proposals.eventId, eventId), eq(proposals.active, true), isNull(proposals.archivedAt)));
  const follower = active ? open.find((proposal) => proposal.id === active.id) : open[0];
  if (follower && (eventSyncedProposalStages as readonly string[]).includes(change.to) && follower.stage !== change.to)
    await changeStage(tx, actor, follower, { to: change.to as ProposalStage, reason: SYNCED_FROM_EVENT, manual: false, synced: true });
}

// One source per fact. A proposal's client and salesperson are its
// Events record's: a database trigger copies them to the proposals whenever the
// record changes (from any page, import or merge), and a proposal always takes
// them from its record. Choosing a salesperson on a proposal writes the record.
// The person becomes the record's lead salesperson; its other
// salespeople stay after them.
async function setEventSalesperson(tx: DbLike, actor: Actor, eventId: string, salespersonId: string | null) {
  const [event] = await tx.select({ salesperson: events.assignedSalespersonId }).from(events)
    .where(eq(events.id, eventId)).for("update");
  if (!event || event.salesperson === salespersonId) return;
  const before = await eventSnapshot(tx, eventId);
  await setLeadSalesperson(tx, actor, eventId, salespersonId);
  await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
  await emitDomainEvent(tx, { name: "event.updated", entityId: eventId, data: { reason: "Synced from proposal" } });
}

// Locked so two changes to the same proposal can't both succeed.
async function lockProposal(tx: DbLike, id: string) {
  const [row] = await tx
    .select()
    .from(proposals)
    .where(eq(proposals.id, id))
    .for("update");
  if (!row) throw notFound("Proposal");
  return row;
}

// Every stage change, by hand or by an action, records who, when and why in
// proposal_stage_history, writes the audit row and emits proposal.stage_changed
// (which the sales tracker, follows), all in the caller's transaction.
async function changeStage(
  tx: DbLike,
  actor: Actor,
  current: ProposalRow,
  // synced: set by the record's own status change, so the record is
  // not moved back in turn; lostReason: the record's reason, when it differs.
  change: { to: ProposalStage; reason: string; manual: boolean; synced?: boolean; lostReason?: string },
) {
  const { to, reason, manual } = change;
  const before = await proposalSnapshot(tx, current.id);
  await tx
    .update(proposals)
    .set({
      stage: to,
      lostReason: to === "lost" ? (change.lostReason ?? reason) : current.lostReason,
      updatedBy: actor.userId,
    })
    .where(eq(proposals.id, current.id));
  await tx.insert(proposalStageHistory).values({
    proposalId: current.id,
    fromStage: current.stage,
    toStage: to,
    reason,
    manual,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  });
  await writeAudit(tx, actor, {
    entityType: "proposal",
    entityId: current.id,
    action: "update",
    before,
    after: await proposalSnapshot(tx, current.id),
  });
  await emitDomainEvent(tx, {
    name: "proposal.stage_changed",
    entityId: current.id,
    data: { eventId: current.eventId, from: current.stage, to, reason, manual },
  });
  if (!change.synced && isForward(current.stage, to)) {
    const [event] = await tx.select({ status: events.status }).from(events).where(eq(events.id, current.eventId));
    if (event && event.status !== "lost" && event.status !== "finished") {
      const chain = pipelineStatuses.slice(0, -1);
      const start = chain.indexOf(event.status as PipelineStatus);
      const end = chain.indexOf(to);
      if (start >= 0) for (let index = start + 1; index <= end; index++)
        await advanceEventStatus(tx, current.eventId, chain[index], SYNCED_FROM_PROPOSAL);
    }
  }
}

export async function markProposalSigned(tx: DbLike, actor: Actor, id: string) {
  const proposal = await lockProposal(tx, id);
  if (!proposal.sentAt) throw new ApiError(409, "INVALID_TRANSITION", "The proposal must be sent before signing.");
  if (isForward(proposal.stage, "closed")) await changeStage(tx, actor, proposal, { to: "closed", reason: "Contract signed", manual: false });
}

// Bulk proposal import: sets an imported proposal's stage, by
// default its event's status. The files are history, so this is not a move
// through the stages: the record's status is left as it is (recorded like a
// move synced from the record) and nothing follows from it.
const IMPORTED = "Imported";
export async function setImportedProposalStage(db: Db, actor: Actor, env: Partial<Bindings>, id: string, stage: ProposalStage) {
  if (!can(actor, "imports.run")) throw forbidden();
  await findVisibleProposal(db, actor, id);
  await db.transaction(async (tx) => {
    const current = await lockProposal(tx, id);
    if (current.stage !== stage)
      await changeStage(tx, actor, current, { to: stage, reason: IMPORTED, manual: false, synced: true });
  });
  return getProposal(db, actor, env, id);
}

// A person moving a proposal: only between the manual stages, back to
// Revisions, or to Lost with a reason. Losing the event's last open proposal also
// moves the event to Lost; a signed proposal keeps the event too.
export async function changeProposalStage(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  input: z.output<typeof proposalStageChangeSchema>,
): Promise<ProposalDetail> {
  await findVisibleProposal(db, actor, id);
  await db.transaction(async (tx) => {
    const current = await lockProposal(tx, id);
    // Closing no longer needs a client; one is linked at intake or
    // made when the record reaches Finished.
    if (!manualProposalTargets(current.stage).includes(input.stage))
      throw new ApiError(
        409,
        "INVALID_TRANSITION",
        current.stage === input.stage
          ? `The proposal is already ${proposalStageLabels[input.stage]}.`
          : `A ${proposalStageLabels[current.stage]} proposal can't be moved to ${proposalStageLabels[input.stage]}.`,
        { allowed: manualProposalTargets(current.stage) },
      );
    await changeStage(tx, actor, current, {
      to: input.stage,
      reason: input.reason,
      manual: true,
    });
    // The payment method picked with the move, on its event.
    await savePaymentMethodAtClosing(tx, actor, current.eventId, input.stage, input.paymentMethod);
    // The record's status is the one pipeline. Moving a
    // proposal back between the manual stages moves the record with it (moving
    // forward already does, above); a record that is Lost, Closed or past it
    // stays. The change is recorded as automatic, so it doesn't sync back.
    if (!isForward(current.stage, input.stage) && (manualProposalStages as readonly string[]).includes(input.stage)) {
      const [event] = await tx.select({ status: events.status }).from(events).where(eq(events.id, current.eventId));
      if (event && event.status !== input.stage && (pipelineSyncStatuses as readonly string[]).includes(event.status))
        await changeEventStatus(tx, current.eventId, { to: input.stage, reason: SYNCED_FROM_PROPOSAL, manual: false, actor });
    }
  });
  return getProposal(db, actor, env, id);
}

export const uploadRefusal = (stage: ProposalStage) =>
  new ApiError(409, "INVALID_TRANSITION", proposalUploadRefusal(stage));
export const mayUpload = (stage: ProposalStage) =>
  (uploadableProposalStages as readonly ProposalStage[]).includes(stage);

// Starts a version upload: records it as pending and returns signed PUT
// URLs for its .docx, its PDF, or both. Object keys are generated here; file
// names never become storage paths.
// Whether one of the proposal's versions was made from a template.
async function usedTemplateBefore(db: Db, proposalId: string, templateId: string) {
  const [row] = await db.select({ id: proposalVersions.id }).from(proposalVersions)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, proposalVersions.templateVersionId))
    .where(and(eq(proposalVersions.proposalId, proposalId), eq(documentTemplateVersions.templateId, templateId)))
    .limit(1);
  return Boolean(row);
}

export async function startProposalUpload(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  input: z.output<typeof proposalUploadSchema>,
  now = new Date(),
): Promise<ProposalUploadTicket> {
  const storage = fileStorage(env);
  const proposal = await findVisibleProposal(db, actor, id);
  if (!mayUpload(proposal.stage)) throw uploadRefusal(proposal.stage);
  const versionId = crypto.randomUUID();
  const stored = (
    name: "docx" | "pdf",
    picked: { fileName: string; contentType: string; size: number },
  ): ProposalFile => ({
    key: `proposal/${id}/${versionId}/proposal.${name}`,
    fileName: picked.fileName,
    contentType: picked.contentType,
    size: picked.size,
  });
  const docx = input.docx ? stored("docx", input.docx) : null;
  const pdf = input.pdf ? stored("pdf", input.pdf) : null;
  // A structured version names the published template version it
  // was made from; that version must exist and match.
  let pricing: ProposalPricing | null = null;
  if (input.document) {
    const template = await publishedTemplateVersion(db, input.document.templateVersionId).catch(() => null);
    if (!template || template.number !== input.document.templateVersion || template.templateId !== input.document.templateId)
      throw new ApiError(400, "VALIDATION_ERROR", "This document's template version wasn't found. Reload the editor and save again.");
    if (template.documentType !== "proposal")
      throw new ApiError(400, "VALIDATION_ERROR", "A proposal is made from a proposal template.");
    // Someone's personal template: its owner starts from it; anyone else only
    // continues a proposal already made from it.
    const owner = await templateVersionOwner(db, template.id);
    if (owner && owner !== actor.userId && !(await usedTemplateBefore(db, id, template.templateId)))
      throw new ApiError(400, "VALIDATION_ERROR", "This document's template version wasn't found. Reload the editor and save again.");
    // Its Rentals become the event's linked inventory items when the
    // version is saved, so each must be a live rental item, once.
    const rentalIds = input.document.rentals.flatMap((line) => (line.itemId && line.quantity > 0 ? [line.itemId] : []));
    if (new Set(rentalIds).size !== rentalIds.length)
      throw new ApiError(400, "VALIDATION_ERROR", "List each rental item once.");
    const items = await rentalItems(db, rentalIds);
    if (rentalIds.some((itemId) => !items.get(itemId)?.live))
      throw new ApiError(400, "VALIDATION_ERROR", "Choose current rental items from the Master Inventory.");
    // Its Drinks become the event's drinks when the version is saved.
    if (input.document.eventDrinks)
      await checkEventDrinks(db, await savedEventDrinks(db, proposal.eventId), input.document.eventDrinks);
    const breakdown = template.content.blocks.find((block) => block.kind === "breakdown");
    const [event] = await db.select({ guestCount: events.guestCount }).from(events).where(eq(events.id, proposal.eventId));
    pricing = structuredPricing(input.document, input.document.adjustments ?? (breakdown?.kind === "breakdown" ? breakdown.adjustments : []), event?.guestCount ?? null);
  }
  await db.insert(proposalVersions).values({
    id: versionId,
    proposalId: id,
    docx,
    pdf,
    document: input.document ?? null,
    templateVersionId: input.document?.templateVersionId ?? null,
    pricing,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  });
  const files = [
    ...(docx ? [{ name: "docx" as const, file: docx }] : []),
    ...(pdf ? [{ name: "pdf" as const, file: pdf }] : []),
  ];
  return {
    versionId,
    uploads: await Promise.all(
      files.map(async ({ name, file }) => ({
        name,
        url: await storage.uploadUrl(
          file.key,
          file.contentType,
          file.size,
          UPLOAD_URL_SECONDS,
          now,
        ),
        headers: { "Content-Type": file.contentType },
      })),
    ),
    expiresAt: new Date(now.getTime() + UPLOAD_URL_SECONDS * 1000).toISOString(),
  };
}

// Completes the upload: with the file store, each file must exist at its declared
// size first. The version takes the next number and becomes current, and the
// proposal moves to Finalized. A ready version is never changed again.
export async function completeProposalUpload(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  versionId: string,
): Promise<ProposalDetail> {
  await findVisibleProposal(db, actor, id);
  const [version] = await db
    .select()
    .from(proposalVersions)
    .where(
      and(eq(proposalVersions.id, versionId), eq(proposalVersions.proposalId, id)),
    );
  if (!version) throw notFound("Proposal version");
  if (version.status !== "pending")
    throw new ApiError(409, "ALREADY_UPLOADED", "This version was already uploaded.");
  if (env.FILES)
    for (const stored of [version.docx, version.pdf])
      if (stored) {
        const object = await env.FILES.head(stored.key);
        if (object?.size !== stored.size)
          throw notFound(`Uploaded file ${stored.fileName}`);
      }
  await db.transaction(async (tx) => {
    const current = await lockProposal(tx, id);
    if (!mayUpload(current.stage)) throw uploadRefusal(current.stage);
    const [{ last }] = await tx
      .select({ last: sql<number>`coalesce(max(${proposalVersions.number}), 0)::int` })
      .from(proposalVersions)
      .where(eq(proposalVersions.proposalId, id));
    const number = last + 1;
    const ready = await tx
      .update(proposalVersions)
      .set({
        status: "ready",
        number,
        completedAt: new Date(),
        updatedBy: actor.userId,
      })
      .where(
        and(
          eq(proposalVersions.id, versionId),
          eq(proposalVersions.status, "pending"),
        ),
      )
      .returning({ id: proposalVersions.id });
    if (!ready.length)
      throw new ApiError(409, "ALREADY_UPLOADED", "This version was already uploaded.");
    // A structured version's Rentals are the event's linked
    // inventory items from now on (one source).
    if (version.document) {
      const document = structuredDocumentSchema.parse(version.document);
      await writeLinkedFromProposal(tx, actor, current.eventId, document.rentals.flatMap((line) =>
        line.itemId && line.quantity > 0
          ? [{ itemId: line.itemId, quantity: line.quantity, unitPriceCents: line.unitPriceCents, note: line.details, source: line.source, generatedQuantity: line.generatedQuantity, associatedFrom: line.associatedFrom }]
          : []));
      // And its Drinks are the event's drinks (the Drinks card).
      if (document.eventDrinks) {
        const [event] = await tx.select().from(events).where(eq(events.id, current.eventId)).for("update");
        await writeEventDrinks(tx, actor, event, document.eventDrinks);
      }
    }
    const before = await proposalSnapshot(tx, id);
    await tx
      .update(proposals)
      .set({ currentVersionId: versionId, sentAt: null, sentMethod: null, updatedBy: actor.userId })
      .where(eq(proposals.id, id));
    const [lastDocumentVersion] = await tx.select({ versionNumber: attachments.versionNumber }).from(attachments)
      .where(eq(attachments.documentId, id)).orderBy(desc(attachments.versionNumber)).limit(1);
    // The version on the event's Documents, its .docx or (PDF-only) its PDF.
    const shown = (version.docx ?? version.pdf)!;
    await tx.insert(attachments).values({
      recordType: "event", recordId: current.eventId, group: "generated",
      fileName: shown.fileName, documentId: id, displayName: current.title,
      docType: "proposal", versionNumber: (lastDocumentVersion?.versionNumber ?? 0) + 1, status: "ready",
      variants: [{ name: "original", key: shown.key, contentType: shown.contentType, size: shown.size }],
      createdBy: actor.userId, updatedBy: actor.userId,
    });
    if (number > 1) {
      const [event] = await tx.select({ status: events.status }).from(events).where(eq(events.id, current.eventId));
      if (["closed", "finished"].includes(event.status))
        if (!(await markPlanningStale(tx, actor, current.eventId, `Proposal version ${number} uploaded`)))
          await tx.update(events).set({ planningStaleAt: new Date(), updatedBy: actor.userId }).where(eq(events.id, current.eventId));
    }
    await writeAudit(tx, actor, {
      entityType: "proposal",
      entityId: id,
      action: "update",
      before,
      after: await proposalSnapshot(tx, id),
    });
    await emitDomainEvent(tx, {
      name: "proposal.version_uploaded",
      entityId: id,
      data: { versionId, number },
    });
    // Uploading creates a new version; approval stays separate from pipeline status.
  });
  return getProposal(db, actor, env, id);
}

// Removes a pending version whose files never reached storage, so a
// failed upload leaves nothing behind; only its uploader can cancel it, and a
// ready version is never removed.
export async function cancelProposalUpload(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  versionId: string,
) {
  await findVisibleProposal(db, actor, id);
  const [version] = await db
    .select()
    .from(proposalVersions)
    .where(and(eq(proposalVersions.id, versionId), eq(proposalVersions.proposalId, id)));
  if (!version || version.createdBy !== actor.userId) throw notFound("Proposal version");
  if (version.status !== "pending")
    throw new ApiError(409, "ALREADY_UPLOADED", "This version was already uploaded.");
  try {
    await env.FILES?.delete([version.docx, version.pdf].flatMap((file) => (file ? [file.key] : [])));
  } catch {
    // A partly arrived object is left for the storage cleanup.
  }
  await db
    .delete(proposalVersions)
    .where(and(eq(proposalVersions.id, versionId), eq(proposalVersions.status, "pending")));
  return { id: versionId, cancelled: true as const };
}

// Deleting a proposal (through Settings › Deletions). Its
// label, read through the proposal's visibility; only the Admin and the record's
// salesperson may delete it, anyone else is refused (403).
export async function proposalDeleteName(db: DbLike, actor: Actor, id: string) {
  const row = await findVisibleProposal(db, actor, id);
  if (!mayDeleteProposal(actor, row)) throw forbidden();
  return row.title;
}

// A proposal with a signed contract, or one that produced a BEO, is kept
// unless an Admin deletes it.
export async function proposalDeleteBlocked(db: DbLike, actor: Actor, id: string) {
  if (isAdmin(actor)) return null;
  const [contract] = await db.select({ id: contracts.id }).from(contracts)
    .where(and(eq(contracts.proposalId, id), isNull(contracts.archivedAt))).limit(1);
  if (contract) return "has a signed contract";
  const [beo] = await db.select({ id: beos.id }).from(beos)
    .where(and(eq(beos.sourceProposalId, id), isNull(beos.archivedAt))).limit(1);
  return beo ? "produced a BEO" : null;
}

// Archives (or restores) the proposal, its versions and its files on the event's
// Documents, all with the same timestamp, so a restore brings back exactly what
// the delete took. Stage history, change log and approval rows stay; a pending
// approval is withdrawn. The audit log records the delete and the restore.
export async function setProposalArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  return db.transaction(async (tx) => {
    const row = await lockProposal(tx, id);
    if (Boolean(row.archivedAt) === archived) throw notFound("Proposal");
    await findVisibleEvent(tx, actor, row.eventId).catch((error: unknown) => {
      throw error instanceof ApiError && error.status === 404 ? notFound("Proposal") : error;
    });
    if (archived) {
      if (!mayDeleteProposal(actor, row)) throw forbidden();
      const reason = await proposalDeleteBlocked(tx, actor, id);
      if (reason) throw new ApiError(409, "PROPOSAL_KEPT", `This proposal ${reason}, so only an Admin can delete it.`);
    }
    const at = archived ? new Date() : null;
    // Restore takes back only what this delete archived.
    const versions = await tx.update(proposalVersions).set({ archivedAt: at, updatedBy: actor.userId })
      .where(and(eq(proposalVersions.proposalId, id),
        archived ? isNull(proposalVersions.archivedAt) : eq(proposalVersions.archivedAt, row.archivedAt!)))
      .returning({ id: proposalVersions.id });
    await tx.update(attachments).set({ archivedAt: at, updatedBy: actor.userId })
      .where(and(eq(attachments.documentId, id), eq(attachments.docType, "proposal"),
        archived ? isNull(attachments.archivedAt) : eq(attachments.archivedAt, row.archivedAt!)));
    if (archived && versions.length) {
      const pending = await tx.select({ id: approvalRequests.id }).from(approvalRequests)
        .where(and(eq(approvalRequests.subjectType, "proposal_version"), eq(approvalRequests.status, "pending"),
          inArray(approvalRequests.subjectId, versions.map((version) => version.id))));
      for (const request of pending) await closeForDeletedSubject(tx, actor, request.id);
    }
    // A deleted proposal stops being Active and the event's most
    // recently created remaining one takes over; a restored one is Active again
    // only when its event has none.
    const [otherActive] = archived ? [] : await tx.select({ id: proposals.id }).from(proposals)
      .where(and(eq(proposals.eventId, row.eventId), eq(proposals.active, true), isNull(proposals.archivedAt)));
    await tx.update(proposals).set({ archivedAt: at, active: archived ? false : !otherActive, updatedBy: actor.userId })
      .where(eq(proposals.id, id));
    if (archived && row.active) await activateNewest(tx, actor, row.eventId);
    await writeAudit(tx, actor, {
      entityType: "proposal",
      entityId: id,
      action: archived ? "archive" : "restore",
      before: { title: row.title, archivedAt: row.archivedAt?.toISOString() ?? null },
      after: { title: row.title, archivedAt: at?.toISOString() ?? null },
    });
    await emitDomainEvent(tx, { name: "proposal.updated", entityId: id, data: { eventId: row.eventId } });
    return { id };
  });
}

// The event's most recently created live proposal becomes Active
// (after the Active one was deleted).
async function activateNewest(tx: DbLike, actor: Actor, eventId: string) {
  const [next] = await tx.select({ id: proposals.id }).from(proposals)
    .where(and(eq(proposals.eventId, eventId), isNull(proposals.archivedAt)))
    .orderBy(desc(proposals.createdAt), desc(proposals.id)).limit(1);
  if (next) await tx.update(proposals).set({ active: true, updatedBy: actor.userId }).where(eq(proposals.id, next.id));
}

// Anyone who can edit proposals on the event makes another proposal
// its Active one; the previous one loses the mark. Audited on both.
export async function activateProposal(db: Db, actor: Actor, env: Partial<Bindings>, id: string) {
  if (!can(actor, "proposals.write")) throw forbidden();
  const visible = await findVisibleProposal(db, actor, id);
  await db.transaction(async (tx) => {
    await tx.select({ id: events.id }).from(events).where(eq(events.id, visible.eventId)).for("update");
    const current = await lockProposal(tx, id);
    if (current.archivedAt) throw notFound("Proposal");
    if (current.active) return;
    const previous = await tx.select({ id: proposals.id }).from(proposals)
      .where(and(eq(proposals.eventId, current.eventId), eq(proposals.active, true)));
    const befores = new Map<string, Record<string, unknown>>();
    for (const changed of [...previous.map((row) => row.id), id]) befores.set(changed, await proposalSnapshot(tx, changed));
    await tx.update(proposals).set({ active: false, updatedBy: actor.userId })
      .where(and(eq(proposals.eventId, current.eventId), eq(proposals.active, true)));
    await tx.update(proposals).set({ active: true, updatedBy: actor.userId }).where(eq(proposals.id, id));
    for (const [changed, before] of befores) {
      await writeAudit(tx, actor, { entityType: "proposal", entityId: changed, action: "update", before, after: await proposalSnapshot(tx, changed) });
      await emitDomainEvent(tx, { name: "proposal.updated", entityId: changed, data: { eventId: current.eventId } });
    }
  });
  return getProposal(db, actor, env, id);
}

registerApprovalSubject("proposal_version", {
  approverRole: "admin",
  onApproved: async (tx, _actor, request) => {
    const [version] = await tx.select().from(proposalVersions).where(eq(proposalVersions.id, request.subjectId));
    if (!version) throw notFound("Proposal version");
    const proposal = await lockProposal(tx, version.proposalId);
    if (proposal.currentVersionId !== version.id)
      throw new ApiError(409, "VERSION_CHANGED", "This proposal version is no longer awaiting approval.");
  },
  onRejected: async (tx, _actor, request, comment) => {
    const [version] = await tx.select().from(proposalVersions).where(eq(proposalVersions.id, request.subjectId));
    if (!version) throw notFound("Proposal version");
    const proposal = await lockProposal(tx, version.proposalId);
    if (proposal.currentVersionId !== version.id)
      throw new ApiError(409, "VERSION_CHANGED", "This proposal version is no longer awaiting approval.");
    if (proposal.assignedSalespersonId && proposal.assignedSalespersonId !== request.requesterId)
      await emitDomainEvent(tx, { name: "approval.decided", entityId: request.id,
        idempotencyKey: `proposal.rejected:${request.id}`, data: {
          recipientIds: [proposal.assignedSalespersonId], title: `Proposal rejected: ${proposal.title}`,
          body: comment, link: proposalPath(proposal.id),
        } });
  },
});

export async function submitProposalForApproval(db: Db, actor: Actor, env: Partial<Bindings>, id: string) {
  await findVisibleProposal(db, actor, id);
  await db.transaction(async (tx) => {
    const proposal = await lockProposal(tx, id);
    if (proposal.stage === "lost" || !proposal.currentVersionId)
      throw new ApiError(409, "INVALID_TRANSITION", "Upload and review the current version first.");
    const [mapping] = await tx.select({ versionId: proposalMappings.versionId, data: proposalMappings.data })
      .from(proposalMappings).where(eq(proposalMappings.proposalId, id));
    if (mapping?.versionId !== proposal.currentVersionId)
      throw new ApiError(409, "MAPPING_REQUIRED", "Review and save the current version's mapping first.");
    const [pending] = await tx.select({ id: approvalRequests.id }).from(approvalRequests)
      .where(and(eq(approvalRequests.subjectType, "proposal_version"), eq(approvalRequests.subjectId, proposal.currentVersionId), eq(approvalRequests.status, "pending")));
    if (pending) throw new ApiError(409, "APPROVAL_PENDING", "This version already awaits approval.");
    const [version] = await tx.select({ number: proposalVersions.number, docx: proposalVersions.docx, pdf: proposalVersions.pdf })
      .from(proposalVersions).where(eq(proposalVersions.id, proposal.currentVersionId));
    await requestApproval(tx, actor, { subjectType: "proposal_version", subjectId: proposal.currentVersionId,
      summary: `${proposal.title} · version ${version.number} · ${Object.entries(mapping.data.fields).map(([key, field]) => `${key}: ${field.value}`).join(", ")} · ${(version.docx ?? version.pdf)?.fileName ?? ""}`,
      link: proposalPath(id) });
  });
  return getProposal(db, actor, env, id);
}

export async function recordProposalSent(db: Db, actor: Actor, env: Partial<Bindings>, id: string, input: { sentAt: string; method: string }) {
  await findVisibleProposal(db, actor, id);
  await db.transaction(async (tx) => {
    const proposal = await lockProposal(tx, id);
    if (proposal.stage === "lost" || !proposal.currentVersionId)
      throw new ApiError(409, "INVALID_TRANSITION", "The current version must be approved before it is recorded as sent.");
    await requireEventClient(tx, proposal.eventId);
    const [approved] = await tx.select({ id: approvalRequests.id }).from(approvalRequests)
      .where(and(eq(approvalRequests.subjectType, "proposal_version"), eq(approvalRequests.subjectId, proposal.currentVersionId), eq(approvalRequests.status, "approved")));
    if (!approved) throw new ApiError(409, "APPROVAL_REQUIRED", "The current version must be approved.");
    const [mapping] = await tx.select({ data: proposalMappings.data, versionId: proposalMappings.versionId })
      .from(proposalMappings).where(eq(proposalMappings.proposalId, id));
    if (mapping?.versionId !== proposal.currentVersionId)
      throw new ApiError(409, "MAPPING_REQUIRED", "Review the current version's mapping first.");
    await tx.update(proposals).set({ sentAt: new Date(input.sentAt), sentMethod: input.method, updatedBy: actor.userId }).where(eq(proposals.id, id));
    await tx.update(proposalVersions).set({ sentAt: new Date(input.sentAt), sentMethod: input.method }).where(eq(proposalVersions.id, proposal.currentVersionId));
    if (isForward(proposal.stage, "p_sent"))
      await changeStage(tx, actor, proposal, { to: "p_sent", reason: `Sent by ${input.method}`, manual: false });
    const [version] = await tx.select({ number: proposalVersions.number }).from(proposalVersions).where(eq(proposalVersions.id, proposal.currentVersionId));
    const [priorVersion] = version.number && version.number > 1
      ? await tx.select({ id: proposalVersions.id }).from(proposalVersions)
        .where(and(eq(proposalVersions.proposalId, id), eq(proposalVersions.number, version.number - 1))) : [];
    const [priorMapping] = priorVersion ? await tx.select({ data: proposalVersionMappings.data })
      .from(proposalVersionMappings).where(eq(proposalVersionMappings.versionId, priorVersion.id)) : [];
    await syncProposalRentalHolds(tx, actor, proposal.eventId, mapping.data, priorMapping?.data ?? null);
  });
  return getProposal(db, actor, env, id);
}
