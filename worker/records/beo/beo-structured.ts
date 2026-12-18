import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS, UPLOAD_URL_SECONDS } from "../../../shared/attachments";
import { beoSectionSchema } from "../../../shared/beo";
import {
  beoRecipeIds,
  beoSectionChanges,
  beoTimelineRows,
  buildBeoDocument,
  proposalChanges,
  resyncBeoDocument,
  type StructuredBeo,
  type structuredBeoSaveCompleteSchema,
  type structuredBeoSaveStartSchema,
} from "../../../shared/structured-beo";
import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";
import { fileStorage } from "../../attachments/storage";
import { pictureUrls } from "../../attachments/records";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, beoChanges, beos, events, proposals, proposalVersions, recipes, truckAssignments, trucks, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { defaultPublishedTemplate, publishedTemplateVersion } from "../settings/document-templates";
import { eventDocumentValuesFor } from "../sales/proposal-drafts";
import { liveDrinks, profileOf, rentalsFromLinked } from "../sales/proposal-structured";
import { findVisibleEvent, lockVisibleEvent } from "../events/events";
import { getTimeline } from "../events/event-timeline";
import type { EventTimeline } from "../../../shared/event-timeline";
import { ensureBeoDraft, findBeo } from "./beo";

// A BEO on the structured model (shared/structured-beo.ts). Built
// from a structured proposal version (Generate BEO), its document lives on the
// event's beos row (beos.document); classic and imported BEOs keep a null
// document and today's screens. Saving uploads the PDF the renderer made as
// the BEO's next file in Documents (docType "beo", document = the event), which
// Print and offline reading open; changes saved after approval go to the
// change log, marked until the next approval.

// The BEO's timeline is the event's, edited in the BEO
// editor's Timeline section; a BEO whose event has no entries yet keeps the
// rows it was built with (the proposal's schedule).
function withEventTimeline(document: StructuredDocument, timeline: EventTimeline): StructuredDocument {
  const rows = beoTimelineRows(timeline.days);
  return rows.length && document.beo ? { ...document, beo: { ...document.beo, timeline: rows } } : document;
}

type Version = { id: string; number: number; proposalId: string; document: StructuredDocument };

async function proposalVersion(db: DbLike, versionId: string): Promise<Version | null> {
  const [row] = await db.select({ id: proposalVersions.id, number: proposalVersions.number, proposalId: proposalVersions.proposalId, document: proposalVersions.document })
    .from(proposalVersions).where(eq(proposalVersions.id, versionId));
  return row?.document && row.number ? { id: row.id, number: row.number, proposalId: row.proposalId, document: structuredDocumentSchema.parse(row.document) } : null;
}

// The proposal's current version when it was made in the structured editor.
export async function currentStructuredVersion(db: DbLike, proposalId: string): Promise<Version | null> {
  const [proposal] = await db.select({ currentVersionId: proposals.currentVersionId }).from(proposals).where(eq(proposals.id, proposalId));
  return proposal?.currentVersionId ? proposalVersion(db, proposal.currentVersionId) : null;
}

// The event's trucks, else the BEO's own transportation notes (
// The event has no transportation field any more).
async function transportationOf(db: DbLike, eventId: string) {
  const names = (await db.select({ name: trucks.name }).from(truckAssignments)
    .innerJoin(trucks, eq(trucks.id, truckAssignments.truckId))
    .where(and(eq(truckAssignments.eventId, eventId), isNull(truckAssignments.archivedAt)))
    .orderBy(asc(truckAssignments.departsAt), asc(trucks.name))).map((row) => row.name);
  if (names.length) return [...new Set(names)].join(", ").slice(0, 500);
  return ((await findBeo(db, eventId))?.transportationNotes ?? "").slice(0, 500);
}

// The BEO note of each of these recipes that has one, by recipe id.
async function recipeNotesFor(db: DbLike, recipeIds: string[]): Promise<Record<string, string>> {
  if (!recipeIds.length) return {};
  const rows = await db.select({ id: recipes.id, beoNote: recipes.beoNote }).from(recipes).where(inArray(recipes.id, recipeIds));
  return Object.fromEntries(rows.filter((row) => row.beoNote.trim()).map((row) => [row.id, row.beoNote]));
}

// The event's values, drinks, linked inventory and trucks now, and the BEO
// notes of the recipes the version's menu and the drinks bring (a line new to
// the BEO starts with its recipe's note).
async function fromEvent(db: DbLike, actor: Actor, eventId: string, version: Pick<Version, "document">) {
  const values = ((await eventDocumentValuesFor(db, [eventId])).get(eventId) ?? {}) as Record<string, string>;
  const { drinks } = await liveDrinks(db, eventId);
  const rentals = await rentalsFromLinked(db as Db, actor, eventId);
  const recipeNotes = await recipeNotesFor(db, beoRecipeIds({ catering: version.document.catering, drinks, staffing: [], rentals: [] }));
  return { values, drinks, rentals, recipeNotes, transportation: await transportationOf(db, eventId) };
}

// Generate BEO on a proposal whose current version is structured. A BEO
// already built from the proposal is re-synced instead (overrides kept).
export async function generateStructuredBeo(tx: DbLike, actor: Actor, eventId: string, version: Version) {
  await lockVisibleEvent(tx, actor, eventId);
  const created = await ensureBeoDraft(tx, actor.userId, eventId);
  const beo = (await findBeo(tx, eventId, true))!;
  const live = await fromEvent(tx, actor, eventId, version);
  const input = { version: { proposalId: version.proposalId, versionId: version.id, versionNumber: version.number, document: version.document }, ...live };
  const document = beo.document
    ? resyncBeoDocument(structuredDocumentSchema.parse(beo.document), input)
    : buildBeoDocument({ ...input, template: await defaultPublishedTemplate(tx as Db, "beo"), components: beo.components });
  await recordChanges(tx, actor, beo, document);
  await tx.update(beos)
    .set({ document, sourceProposalId: version.proposalId, sourceVersionId: version.id, updatedBy: actor.userId })
    .where(eq(beos.id, beo.id));
  await writeAudit(tx, actor, {
    entityType: "beo", entityId: beo.id, action: created ? "create" : "update",
    before: { sourceVersionId: beo.sourceVersionId, structured: Boolean(beo.document) },
    after: { sourceProposalId: version.proposalId, sourceVersionId: version.id, structured: true },
  });
}

// Changes after approval: one marked change-log row per part.
async function recordChanges(tx: DbLike, actor: Actor, beo: NonNullable<Awaited<ReturnType<typeof findBeo>>>, next: StructuredDocument) {
  if (!beo.approvedAt || !beo.document) return;
  const changes = beoSectionChanges(structuredDocumentSchema.parse(beo.document), next);
  if (!changes.length) return;
  await tx.insert(beoChanges).values(changes.map((change) => ({
    beoId: beo.id, eventId: beo.eventId, fieldKey: change.key, fieldLabel: change.label, section: change.section,
    oldValue: change.from, newValue: change.to, changedBy: actor.userId, createdBy: actor.userId, updatedBy: actor.userId,
  })));
}

async function structuredRow(db: DbLike, eventId: string) {
  const beo = await findBeo(db, eventId);
  if (!beo) throw notFound("Banquet event order");
  if (!beo.document) throw new ApiError(409, "NOT_STRUCTURED", "This BEO wasn't built from a structured proposal. It opens on the BEO page.");
  return { beo, document: structuredDocumentSchema.parse(beo.document) };
}

// The newest saved BEO file of each of these events, by event id.
async function savedPdfs(db: DbLike, env: Partial<Bindings>, eventIds: string[]): Promise<Map<string, NonNullable<StructuredBeo["savedPdf"]>>> {
  if (!eventIds.length) return new Map();
  const rows = await db.selectDistinctOn([attachments.documentId]).from(attachments)
    .where(and(inArray(attachments.documentId, eventIds), eq(attachments.docType, "beo"), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
    .orderBy(attachments.documentId, desc(attachments.versionNumber));
  return new Map(await Promise.all(rows.flatMap((row) => (row.documentId ? [{ ...row, documentId: row.documentId }] : [])).map(async (row) => {
    const variant = row.variants.find((one) => one.name === "original");
    let url: string | null = null;
    try {
      if (variant) url = await fileStorage(env).downloadUrl(variant.key, DOWNLOAD_URL_SECONDS, new Date());
    } catch { /* no storage binding: no link */ }
    return [row.documentId, { attachmentId: row.id, fileName: row.fileName, url, versionNumber: row.versionNumber }] as const;
  })));
}

// The saved PDF of each structured BEO, by event id, for the BEO page's Print and
// offline reading; a classic BEO has none.
export const structuredBeoPdfs = (db: DbLike, env: Partial<Bindings>, rows: { eventId: string; document: unknown }[]) =>
  savedPdfs(db, env, rows.filter((row) => row.document).map((row) => row.eventId));

export async function getStructuredBeo(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string): Promise<StructuredBeo> {
  await findVisibleEvent(db, actor, eventId);
  const { beo, document: stored } = await structuredRow(db, eventId);
  const [event] = await db.select({ title: events.title, guestCount: events.guestCount, leadId: events.leadId }).from(events).where(eq(events.id, eventId));
  const values = ((await eventDocumentValuesFor(db, [eventId])).get(eventId) ?? {}) as Record<string, string>;
  const document = { ...withEventTimeline(stored, await getTimeline(db, actor, eventId)), values };
  const template = await publishedTemplateVersion(db, document.templateVersionId);
  const builtFrom = document.beo?.builtFrom ?? null;
  const [proposal] = beo.sourceProposalId
    ? await db.select({ id: proposals.id, title: proposals.title }).from(proposals).where(eq(proposals.id, beo.sourceProposalId))
    : [];
  // A newer structured version than the one it was built from.
  let proposalChanged: StructuredBeo["proposalChanged"] = null;
  if (builtFrom) {
    const latest = await currentStructuredVersion(db, builtFrom.proposalId);
    const built = await proposalVersion(db, builtFrom.versionId);
    if (latest && built && latest.id !== built.id && latest.number > built.number) {
      const [saved] = await db.select({ at: proposalVersions.createdAt, name: users.name }).from(proposalVersions)
        .leftJoin(users, eq(users.id, proposalVersions.createdBy)).where(eq(proposalVersions.id, latest.id));
      proposalChanged = {
        versionNumber: latest.number, changes: proposalChanges(built.document, latest.document),
        savedBy: saved?.name ?? "", savedAt: (saved?.at ?? new Date()).toISOString(),
      };
    }
  }
  const rows = await db.select({ change: beoChanges, name: users.name }).from(beoChanges)
    .leftJoin(users, eq(users.id, beoChanges.changedBy))
    .where(and(eq(beoChanges.beoId, beo.id), eq(beoChanges.marked, true), isNull(beoChanges.archivedAt)))
    .orderBy(desc(beoChanges.createdAt));
  const seen = new Set<string>();
  const changedSinceApproval = rows.flatMap(({ change, name }) => {
    if (seen.has(change.fieldKey)) return [];
    seen.add(change.fieldKey);
    return [{
      key: change.fieldKey, label: change.fieldLabel, section: beoSectionSchema.catch("notes").parse(change.section),
      from: change.oldValue, to: change.newValue, changedAt: change.createdAt.toISOString(), changedBy: name ?? "",
    }];
  });
  return {
    beoId: beo.id,
    context: {
      proposalId: proposal?.id ?? builtFrom?.proposalId ?? beo.id,
      proposalTitle: proposal?.title ?? "",
      leadId: event?.leadId ?? null,
      eventId,
      eventTitle: event?.title ?? "",
      versionId: null,
      versionNumber: builtFrom?.versionNumber ?? null,
      template,
      document,
      values,
      guestCount: event?.guestCount ?? null,
      salesperson: null,
      you: (await profileOf(db, actor.userId))[0] ?? null,
      pictures: await pictureUrls(db, actor, env, [
        ...[template.content.style.logo, template.content.style.watermark].flatMap((one) => (one ? [one.attachmentId] : [])),
        ...document.photos.map((photo) => photo.attachmentId),
      ]),
    },
    status: beo.status,
    approvedAt: beo.approvedAt?.toISOString() ?? null,
    proposalChanged,
    changedSinceApproval,
    savedPdf: (await savedPdfs(db, env, [eventId])).get(eventId) ?? null,
    canEdit: can(actor, "events.write"),
    recipeNotes: await recipeNotesFor(db, beoRecipeIds(document)),
  };
}

// Review changes: the BEO brought up to the proposal's current
// version, as the editor will save it. Nothing is written here.
export async function resyncStructuredBeo(db: Db, actor: Actor, eventId: string, current: StructuredDocument): Promise<{ document: StructuredDocument }> {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  const { document: stored } = await structuredRow(db, eventId);
  const builtFrom = stored.beo?.builtFrom;
  const latest = builtFrom ? await currentStructuredVersion(db, builtFrom.proposalId) : null;
  if (!latest) throw new ApiError(409, "NOT_STRUCTURED", "The proposal has no structured version to re-sync from.");
  const live = await fromEvent(db, actor, eventId, latest);
  return {
    document: resyncBeoDocument(current, {
      version: { proposalId: latest.proposalId, versionId: latest.id, versionNumber: latest.number, document: latest.document }, ...live,
    }),
  };
}

// Save, step 1: a pending Documents file for the PDF, with its upload link.
export async function startStructuredBeoSave(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string, input: z.output<typeof structuredBeoSaveStartSchema>, now = new Date()) {
  if (!can(actor, "events.write")) throw forbidden();
  const storage = fileStorage(env);
  await findVisibleEvent(db, actor, eventId);
  await structuredRow(db, eventId);
  const [event] = await db.select({ title: events.title }).from(events).where(eq(events.id, eventId));
  const id = crypto.randomUUID();
  const key = `beo/${eventId}/${id}/beo.pdf`;
  await db.insert(attachments).values({
    id, documentId: eventId, recordType: "event", recordId: eventId, group: "generated",
    fileName: input.fileName, displayName: `BEO - ${event?.title ?? ""}`.slice(0, 200), docType: "beo", status: "pending",
    variants: [{ name: "original", key, contentType: "application/pdf", size: input.size }],
    createdBy: actor.userId, updatedBy: actor.userId,
  });
  return { attachmentId: id, url: await storage.uploadUrl(key, "application/pdf", input.size, UPLOAD_URL_SECONDS, now), headers: { "Content-Type": "application/pdf" } };
}

// Save, step 2: the PDF is stored; the document and the file become the BEO's.
export async function completeStructuredBeoSave(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string, input: z.output<typeof structuredBeoSaveCompleteSchema>) {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  const [file] = await db.select().from(attachments)
    .where(and(eq(attachments.id, input.attachmentId), eq(attachments.documentId, eventId), eq(attachments.docType, "beo"), eq(attachments.status, "pending")));
  if (!file) throw notFound("Pending BEO file");
  if (env.FILES)
    for (const variant of file.variants) {
      const object = await env.FILES.head(variant.key);
      if (object?.size !== variant.size) throw notFound(`Uploaded file ${file.fileName}`);
    }
  const document = input.document;
  const timeline = await getTimeline(db, actor, eventId);
  if (document.documentType !== "beo" || !document.beo)
    throw new ApiError(400, "VALIDATION_ERROR", "This isn't a BEO document. Reload the editor and save again.");
  const template = await publishedTemplateVersion(db, document.templateVersionId).catch(() => null);
  if (!template || template.number !== document.templateVersion || template.templateId !== document.templateId)
    throw new ApiError(400, "VALIDATION_ERROR", "This document's template version wasn't found. Reload the editor and save again.");
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    const beo = await findBeo(tx, eventId, true);
    if (!beo?.document) throw new ApiError(409, "NOT_STRUCTURED", "This BEO wasn't built from a structured proposal.");
    const builtFrom = document.beo?.builtFrom;
    if (builtFrom && builtFrom.proposalId !== beo.sourceProposalId)
      throw new ApiError(400, "VALIDATION_ERROR", "This BEO is built from another proposal. Reload the editor and save again.");
    // A BEO never carries a price.
    const priceless: StructuredDocument = {
      ...withEventTimeline(document, timeline),
      catering: { ...document.catering, perGuestCents: null, customItems: document.catering.customItems.map((item) => ({ ...item, priceCents: 0 })) },
      drinks: document.drinks.map((pack) => ({ ...pack, priceCents: 0, pricing: null })),
      staffing: document.staffing.map((line) => ({ ...line, hourlyRateCents: 0 })),
      rentals: document.rentals.map((line) => ({ ...line, unitPriceCents: 0 })),
      fees: [], adjustments: null, team: [],
    };
    await recordChanges(tx, actor, beo, priceless);
    await tx.update(beos).set({
      document: priceless,
      ...(builtFrom && { sourceVersionId: builtFrom.versionId }),
      updatedBy: actor.userId,
    }).where(eq(beos.id, beo.id));
    const [last] = await tx.select({ versionNumber: attachments.versionNumber }).from(attachments)
      .where(and(eq(attachments.documentId, eventId), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
      .orderBy(desc(attachments.versionNumber)).limit(1);
    await tx.update(attachments).set({ status: "ready", versionNumber: (last?.versionNumber ?? 0) + 1, updatedBy: actor.userId })
      .where(eq(attachments.id, file.id));
    await writeAudit(tx, actor, { entityType: "beo", entityId: beo.id, action: "update", before: null, after: { savedPdf: file.id } });
  });
  return getStructuredBeo(db, actor, env, eventId);
}
