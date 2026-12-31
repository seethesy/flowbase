import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { beoOwnTextSchema } from "../../../shared/beo";
import { beoOptional, beoOwnText, beoValues, ownBeoDocument, withEventRecords } from "../../../shared/beo-document";
import { beoLineChanges, pruneServings } from "../../../shared/beo-servings";
import { placedPictures } from "../../../shared/rich-text";
import {
  beoRecipeIds,
  beoSectionChanges,
  buildBeoDocument,
  proposalChanges,
  resyncBeoDocument,
  type StructuredBeo,
  type StructuredBeoSave,
} from "../../../shared/structured-beo";
import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";
import { pictureUrls } from "../../attachments/records";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { beos, events, proposals, proposalVersions, recipes, truckAssignments, trucks, users } from "../../db/schema";
import { fingerprint } from "../../google/crypto";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { publishedTemplateVersion, templateOfBeo } from "../settings/live-templates";
import { getCachedSettings } from "../settings/settings";
import { eventDocumentValuesFor } from "../sales/proposal-drafts";
import { rentalsFromLinked, savedDrinks } from "../sales/proposal-structured";
import { profileOf } from "../staff/printed-profile";
import { findVisibleEvent, lockVisibleEvent } from "../events/events";
import { ensureBeoDraft, findBeo, logBeoChanges, startBeoLog, syncBeo } from "./beo";
import { composeBeo, storedBeoDocument } from "./beo-document";
import { saveOptional } from "./beo-parts";
import { requestBeoPdf } from "./beo-documents";
import { refuseWhileOthersEdit } from "./beo-edit-locks";

// A BEO in the editor: its structured document (composeBeo), built from a
// proposal's structured version (Generate BEO) or from the event itself. The
// BEO's own part of it is kept on the event's beos row (beos.document) from its
// first save; a save goes straight to the BEO, logs what changed and has the
// PDF in Documents made again.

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
  const { drinks } = await savedDrinks(db, eventId);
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
  const before = storedBeoDocument(beo);
  const live = await fromEvent(tx, actor, eventId, version);
  const input = { version: { proposalId: version.proposalId, versionId: version.id, versionNumber: version.number, document: version.document }, ...live };
  const built = before
    ? resyncBeoDocument(before, input)
    : buildBeoDocument({ ...input, template: await templateOfBeo(tx, beo, null), components: beo.components });
  // A BEO the event already had keeps its own parts beside the proposal's.
  const document = ownBeoDocument(built.beo && !before && !created ? { ...built, beo: { ...built.beo, fromEvent: true } } : built);
  if (before) await logBeoChanges(tx, actor, beo, beoSectionChanges(before, document));
  await tx.update(beos)
    .set({ document, sourceProposalId: version.proposalId, sourceVersionId: version.id, updatedBy: actor.userId })
    .where(eq(beos.id, beo.id));
  if (created) await startBeoLog(tx, actor, eventId);
  else await requestBeoPdf(tx, beo.id);
  await writeAudit(tx, actor, {
    entityType: "beo", entityId: beo.id, action: created ? "create" : "update",
    before: { sourceVersionId: beo.sourceVersionId, structured: Boolean(beo.document) },
    after: { sourceProposalId: version.proposalId, sourceVersionId: version.id, structured: true },
  });
}

// The BEO row and everything the editor's Save writes on it, as one short name.
const revisionOf = (beo: NonNullable<Awaited<ReturnType<typeof findBeo>>>, document: StructuredDocument) => fingerprint([
  beo.id, beo.document, beo.components, beo.setupDetails, beo.transportationNotes, beo.additionalNotes, beo.setupStart, beo.setupEnd, beo.breakdownStart, beo.breakdownEnd,
  beo.runOfShowMode, beoOptional(document)?.runOfShow.rows, beo.rentalDivision,
]);

async function findDocument(db: DbLike, eventId: string) {
  const beo = await findBeo(db, eventId);
  if (!beo) throw notFound("Banquet event order");
  return beo;
}

export async function getStructuredBeo(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string): Promise<StructuredBeo> {
  await findVisibleEvent(db, actor, eventId);
  const beo = await findDocument(db, eventId);
  const [event] = await db.select({ title: events.title, guestCount: events.guestCount, leadId: events.leadId, assignedSalespersonId: events.assignedSalespersonId }).from(events).where(eq(events.id, eventId));
  const { template, document, values } = await composeBeo(db, actor, beo);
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
  return {
    beoId: beo.id,
    revision: await revisionOf(beo, document),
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
      salesperson: event?.assignedSalespersonId ? (await profileOf(db, event.assignedSalespersonId))[0] ?? null : null,
      you: (await profileOf(db, actor.userId))[0] ?? null,
      pictures: await pictureUrls(db, actor, env, [
        ...[template.content.style.logo, template.content.style.watermark].flatMap((one) => (one ? [one.attachmentId] : [])),
        ...document.photos.map((photo) => photo.attachmentId),
        ...(document.beo?.areaPhotos ?? []).map((photo) => photo.attachmentId),
        ...placedPictures(template.content, document),
      ]),
      company: (await getCachedSettings(db)).company.name,
    },
    proposalChanged,
    canEdit: can(actor, "events.write"),
    recipeNotes: await recipeNotesFor(db, beoRecipeIds(document)),
  };
}

// Review changes: the BEO brought up to the proposal's current
// version, as the editor will save it. Nothing is written here.
export async function resyncStructuredBeo(db: Db, actor: Actor, eventId: string, current: StructuredDocument): Promise<{ document: StructuredDocument }> {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  const beo = await findDocument(db, eventId);
  const builtFrom = storedBeoDocument(beo)?.beo?.builtFrom;
  const latest = builtFrom ? await currentStructuredVersion(db, builtFrom.proposalId) : null;
  if (!latest) throw new ApiError(409, "NOT_STRUCTURED", "The proposal has no structured version to re-sync from.");
  const live = await fromEvent(db, actor, eventId, latest);
  const document = resyncBeoDocument(current, {
    version: { proposalId: latest.proposalId, versionId: latest.id, versionNumber: latest.number, document: latest.document },
    ...live, values: beoValues(live.values, can(actor, "contacts.read")),
  });
  // A BEO that shows its event's records keeps its transportation as they have it.
  if (document.beo?.fromEvent && current.beo) document.beo.transportation = current.beo.transportation;
  return { document };
}

// Save: the document becomes the BEO's. The parts with a column of their own on
// a BEO that shows its event's records are written there, and logged with it.
// Refused while someone else has it open, and once it isn't the BEO that was
// opened any more.
export async function saveStructuredBeo(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string, { revision, document }: StructuredBeoSave): Promise<StructuredBeo> {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  if (document.documentType !== "beo" || !document.beo)
    throw new ApiError(400, "VALIDATION_ERROR", "This isn't a BEO document. Reload the editor and save again.");
  const template = await publishedTemplateVersion(db, document.templateVersionId).catch(() => null);
  if (!template || template.documentType !== "beo" || template.number !== document.templateVersion || template.templateId !== document.templateId)
    throw new ApiError(400, "VALIDATION_ERROR", "This document's template version wasn't found. Reload the editor and save again.");
  const typed = document.beo.content && beoOwnTextSchema.safeParse(beoOwnText(document.beo.content));
  if (typed && !typed.success) throw new ApiError(400, "VALIDATION_ERROR", typed.error.issues[0].message);
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    const beo = await findBeo(tx, eventId, true);
    if (!beo) throw notFound("Banquet event order");
    await refuseWhileOthersEdit(tx, actor, beo.id);
    const builtFrom = document.beo?.builtFrom ?? null;
    const { document: before, template: had } = await composeBeo(tx, actor, beo);
    // An import, a proposal's Generate BEO or someone else's Save came first.
    if (revision !== await revisionOf(beo, before) || (builtFrom?.proposalId ?? null) !== (storedBeoDocument(beo)?.beo?.builtFrom?.proposalId ?? null))
      throw new ApiError(409, "BEO_CHANGED", "This event's BEO was changed or replaced while you were editing. Reload the editor to see it as it is now.");
    const fromEvent = before.beo!.fromEvent;
    // Servings and key moments go with the lines the event has now.
    const after = pruneServings(withEventRecords({ ...document, beo: { ...document.beo!, fromEvent } }, before));
    const own = ownBeoDocument({ ...document, beo: { ...document.beo!, fromEvent, servings: after.beo!.servings, keyMoments: after.beo!.keyMoments.filter((id) => after.beo!.timeline.some((row) => row.id === id)) } });
    await logBeoChanges(tx, actor, beo, [
      ...(had.templateId === template.templateId ? [] : [{ key: "structured.template", label: "Template", section: "summary" as const, from: had.name, to: template.name }]),
      ...beoSectionChanges(ownBeoDocument(before), own), ...beoLineChanges(before, { ...after, beo: { ...after.beo!, keyMoments: own.beo!.keyMoments } }),
    ]);
    await tx.update(beos).set({
      document: own,
      templateId: template.templateId,
      ...(builtFrom && { sourceVersionId: builtFrom.versionId }),
      ...(fromEvent && { components: document.beo!.components }),
      ...(fromEvent && typed?.data),
      updatedBy: actor.userId,
    }).where(eq(beos.id, beo.id));
    const optional = beoOptional(document);
    if (optional) await saveOptional(tx, actor, beo, beoOptional(before)!, optional);
    await syncBeo(tx, actor, eventId);
    await requestBeoPdf(tx, beo.id);
    await writeAudit(tx, actor, { entityType: "beo", entityId: beo.id, action: "update", before: null, after: { document: true } });
  });
  return getStructuredBeo(db, actor, env, eventId);
}
