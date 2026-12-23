import { and, desc, eq, isNotNull, isNull, ne, or, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { UPLOAD_URL_SECONDS } from "../../../shared/attachments";
import { renderPdf } from "../../../shared/doc-pdf";
import type { DocImage } from "../../../shared/doc-model";
import type { PublishedTemplate } from "../../../shared/document-template";
import { drinkPackagePriceCents } from "../../../shared/drinks";
import { generatedFileName } from "../../../shared/file-names";
import { buildProposalModel } from "../../../shared/proposal-model";
import type { ProposalPricing } from "../../../shared/proposal-pricing";
import {
  DOCX_TYPE,
  PDF_TYPE,
  type ProposalCopyChoice,
  type ProposalCopyChoices,
  type ProposalDetail,
  type ProposalImportTicket,
  type proposalCreateSchema,
  type proposalImportSchema,
} from "../../../shared/proposals";
import { structuredDocumentSchema, structuredPricing, type StructuredDocument } from "../../../shared/structured-document";
import { fileStorage } from "../../attachments/storage";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, clients, leads, proposals, proposalVersions, type ProposalFile } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { eventScope } from "../../policy";
import { storedPictures } from "../beo/beo-render";
import { contains } from "../core/text-search";
import { previewAssociatedRentals } from "../events/linked-inventory";
import { leadTitle } from "../leads/lead-columns";
import { choosablePublishedTemplate, publishedTemplateVersion } from "../settings/document-templates";
import { pdfFonts } from "./invoice-documents";
import { proposalLead, refuseLostLead, visibleProposals } from "./proposal-lead";
import { freshDocument, leadFacts, templateAdjustments, type LeadFacts } from "./proposal-structured";
import {
  applyDocumentToEvent,
  createProposal,
  findVisibleProposal,
  getProposal,
  insertProposal,
  leadForNewProposal,
  pricedTotal,
  proposalSnapshot,
  setProposalSalesperson,
} from "./proposals";

// How a proposal the Create Proposal dialog makes starts (shared/proposals.ts,
// ProposalStart). The proposal and its first version are made in one
// transaction, so a failure leaves neither. Such a proposal takes its lead's
// salesperson, and is Active only when the lead has no other proposal.

type CreateInput = z.output<typeof proposalCreateSchema>;
type FirstVersion = {
  id: string;
  docx: ProposalFile | null;
  pdf: ProposalFile | null;
  document: StructuredDocument | null;
  pricing: ProposalPricing | null;
};

const fileKey = (proposalId: string, versionId: string, extension: "docx" | "pdf") => `proposal/${proposalId}/${versionId}/proposal.${extension}`;

export async function startProposal(db: Db, actor: Actor, env: Partial<Bindings>, input: CreateInput): Promise<ProposalDetail> {
  const { start } = input;
  if (!start) return createProposal(db, actor, env, input);
  const leadId = await leadForNewProposal(db, actor, input);
  if (start.from === "import") return importedProposal(db, actor, env, { leadId, title: input.title, importId: start.importId });
  const id = crypto.randomUUID();
  const version = start.from === "scratch" ? null : await madeVersion(db, actor, env, { id, leadId, start });
  try {
    await db.transaction((tx) => insertStarted(tx, actor, { id, leadId, title: input.title, version }));
  } catch (error) {
    // Its PDF is no proposal's.
    if (version?.pdf) await env.FILES?.delete([version.pdf.key]).catch(() => undefined);
    throw error;
  }
  return getProposal(db, actor, env, id);
}

// The proposal, its first version (when it has one) and the version's row on the
// lead's Documents, inside the caller's transaction.
async function insertStarted(
  tx: DbLike,
  actor: Actor,
  input: { id: string; leadId: string; title: string; version: FirstVersion | null; attachmentId?: string },
) {
  const { id, leadId, title, version } = input;
  const lead = await proposalLead(tx, leadId, { lock: true });
  if (!lead) throw notFound("Lead");
  if (version) await refuseLostLead(tx, leadId);
  const salesperson = lead.assignedSalespersonId ?? (eventScope(actor) === "all" ? null : actor.userId);
  await setProposalSalesperson(tx, actor, leadId, salesperson);
  await insertProposal(tx, actor, { id, leadId, clientId: lead.clientId, title, assignedSalespersonId: salesperson }, "first");
  if (!version) return;
  const by = { createdBy: actor.userId, updatedBy: actor.userId };
  await tx.insert(proposalVersions).values({
    ...version, proposalId: id, number: 1, status: "ready", completedAt: new Date(),
    templateVersionId: version.document?.templateVersionId ?? null, ...by,
  });
  const before = await proposalSnapshot(tx, id);
  const [{ active }] = await tx.update(proposals).set({ currentVersionId: version.id, updatedBy: actor.userId })
    .where(eq(proposals.id, id)).returning({ active: proposals.active });
  // Its Rentals and Drinks are the event's from now on, as for any saved version,
  // unless the event already has another proposal's.
  if (version.document && lead.eventId && active) await applyDocumentToEvent(tx, actor, lead.eventId, version.document);
  const shown = (version.docx ?? version.pdf)!;
  if (input.attachmentId)
    await tx.update(attachments).set({ status: "ready", displayName: title, updatedBy: actor.userId }).where(eq(attachments.id, input.attachmentId));
  else
    await tx.insert(attachments).values({
      recordType: "lead", recordId: leadId, group: "generated", fileName: shown.fileName, documentId: id, displayName: title,
      docType: "proposal", versionNumber: 1, status: "ready",
      variants: [{ name: "original", key: shown.key, contentType: shown.contentType, size: shown.size }], ...by,
    });
  await writeAudit(tx, actor, { entityType: "proposal", entityId: id, action: "update", before, after: await proposalSnapshot(tx, id) });
  await emitDomainEvent(tx, { name: "proposal.version_uploaded", entityId: id, data: { versionId: version.id, number: 1 } });
}

// --- From a template, or as a copy -------------------------------------------

async function madeVersion(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  input: { id: string; leadId: string; start: { from: "template"; templateId: string } | { from: "copy"; proposalId: string } },
): Promise<FirstVersion> {
  await refuseLostLead(db, input.leadId);
  const facts = await leadFacts(db, actor, input.leadId);
  const { template, document } = input.start.from === "template"
    ? await fromTemplate(db, actor, facts, input.start.templateId)
    : await fromProposal(db, actor, facts, input.start.proposalId);
  const versionId = crypto.randomUUID();
  return {
    id: versionId,
    docx: null,
    pdf: await storedPdf(db, env, fileKey(input.id, versionId, "pdf"), facts, template, document),
    document,
    pricing: structuredPricing(document, document.adjustments ?? templateAdjustments(template) ?? [], facts.guestCount),
  };
}

async function fromTemplate(db: Db, actor: Actor, facts: LeadFacts, templateId: string) {
  const template = await choosablePublishedTemplate(db, actor, templateId);
  return { template, document: await freshDocument(db, actor, facts, template, null) };
}

// Another proposal's current version with this lead's details.
async function fromProposal(db: Db, actor: Actor, facts: LeadFacts, proposalId: string) {
  const source = await findVisibleProposal(db, actor, proposalId);
  const [version] = source.currentVersionId
    ? await db.select({ document: proposalVersions.document }).from(proposalVersions).where(eq(proposalVersions.id, source.currentVersionId))
    : [];
  if (!version?.document)
    throw new ApiError(409, "NOT_STRUCTURED", "Only a proposal made in Flowbase's proposal editor can be copied.");
  const original = structuredDocumentSchema.parse(version.document);
  return {
    template: await publishedTemplateVersion(db, original.templateVersionId),
    document: await documentForLead(db, original, facts),
  };
}

// The document with another lead's details in it, and what depends on the guest
// count worked out for that lead's guests: the drink packages' prices, and the
// quantities of the rentals its menu items bring that nobody changed by hand.
// Prices per guest are multiplied out from the guest count wherever they show.
export async function documentForLead(db: DbLike, original: StructuredDocument, facts: Pick<LeadFacts, "values" | "guestCount">): Promise<StructuredDocument> {
  const guests = facts.guestCount ?? 0;
  return {
    ...original,
    values: facts.values,
    drinks: original.drinks.map((pack) => ({
      ...pack, priceCents: (pack.pricing && drinkPackagePriceCents(pack.pricing, { guests, barHours: pack.barHours })) ?? pack.priceCents,
    })),
    rentals: await rentalsForGuests(db, original, guests),
    pdfTotalCents: null,
  };
}

async function rentalsForGuests(db: DbLike, original: StructuredDocument, guests: number) {
  const follows = (line: StructuredDocument["rentals"][number]) => line.source === "associated" && line.generatedQuantity === line.quantity && line.itemId;
  if (!original.rentals.some(follows)) return original.rentals;
  const recipes = new Map(original.catering.menuItems.flatMap((item) => (item.recipeId ? [[item.recipeId, { id: item.recipeId, name: item.name }] as const] : [])));
  const wanted = await previewAssociatedRentals(db, guests, [], [...recipes.values()]);
  const quantities = new Map(wanted.map((line) => [line.itemId, line.quantity]));
  return original.rentals.map((line) => {
    const quantity = follows(line) ? quantities.get(line.itemId!) : undefined;
    return quantity === undefined ? line : { ...line, quantity, generatedQuantity: quantity };
  });
}

// The version's PDF, drawn here and put in the file store under its key.
async function storedPdf(db: Db, env: Partial<Bindings>, key: string, facts: LeadFacts, template: PublishedTemplate, document: StructuredDocument): Promise<ProposalFile> {
  const { logo, watermark } = template.content.style;
  const pictures = await storedPictures(db, env, [logo, watermark, ...document.photos].flatMap((one) => (one ? [one.attachmentId] : [])));
  const picture = (one: { attachmentId: string } | null | undefined): DocImage | null => (one && pictures.get(one.attachmentId)) || null;
  const title = facts.title ?? "";
  const { bytes } = await renderPdf(buildProposalModel({
    template, document, values: facts.values, title, guestCount: facts.guestCount, salesperson: facts.salesperson, you: facts.you,
    images: {
      logo: picture(logo),
      watermark: picture(watermark),
      photos: new Map(document.photos.flatMap((photo) => {
        const image = picture(photo);
        return image ? [[photo.id, image] as const] : [];
      })),
    },
  }), pdfFonts, title);
  const stored = new Uint8Array(bytes).buffer;
  await env.FILES?.put?.(key, stored, { httpMetadata: { contentType: PDF_TYPE } });
  return { key, fileName: generatedFileName(title, "Proposal v1", PDF_TYPE), contentType: PDF_TYPE, size: stored.byteLength };
}

// --- From a file --------------------------------------------------------------

// A signed link to upload a file for a proposal that isn't made yet. Until the
// proposal is made the file is a pending upload, which the storage cleanup
// removes after a day.
export async function startProposalImport(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  input: z.output<typeof proposalImportSchema>,
  now = new Date(),
): Promise<ProposalImportTicket> {
  const storage = fileStorage(env);
  const leadId = await leadForNewProposal(db, actor, input);
  await refuseLostLead(db, leadId);
  const { fileName, contentType, size } = input.file;
  const proposalId = crypto.randomUUID();
  const key = fileKey(proposalId, crypto.randomUUID(), contentType === DOCX_TYPE ? "docx" : "pdf");
  const [row] = await db.insert(attachments).values({
    recordType: "lead", recordId: leadId, group: "generated", fileName, documentId: proposalId, docType: "proposal",
    versionNumber: 1, status: "pending", variants: [{ name: "original", key, contentType, size }],
    createdBy: actor.userId, updatedBy: actor.userId,
  }).returning({ id: attachments.id });
  return {
    importId: row.id,
    upload: { url: await storage.uploadUrl(key, contentType, size, UPLOAD_URL_SECONDS, now), headers: { "Content-Type": contentType } },
    expiresAt: new Date(now.getTime() + UPLOAD_URL_SECONDS * 1000).toISOString(),
  };
}

// The proposal whose first version is an uploaded file. The same file asked for
// again answers with the proposal it already made.
async function importedProposal(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  input: { leadId: string; title: string; importId: string },
): Promise<ProposalDetail> {
  const mine = and(
    eq(attachments.id, input.importId), eq(attachments.createdBy, actor.userId), eq(attachments.docType, "proposal"),
    eq(attachments.recordType, "lead"), eq(attachments.recordId, input.leadId), isNull(attachments.archivedAt),
  );
  const [found] = await db.select().from(attachments).where(mine);
  if (!found?.documentId) throw notFound("Uploaded file");
  const proposalId = found.documentId;
  const [{ key, contentType, size }] = found.variants;
  if (found.status === "pending" && env.FILES && (await env.FILES.head(key))?.size !== size)
    throw notFound(`Uploaded file ${found.fileName}`);
  await db.transaction(async (tx) => {
    // The lead first, as every change of its proposals takes them.
    await proposalLead(tx, input.leadId, { lock: true });
    const [row] = await tx.select({ status: attachments.status }).from(attachments).where(mine).for("update");
    if (row?.status !== "pending") return;
    const file: ProposalFile = { key, fileName: found.fileName, contentType, size };
    const docx = contentType === DOCX_TYPE;
    await insertStarted(tx, actor, {
      id: proposalId, leadId: input.leadId, title: input.title, attachmentId: found.id,
      version: { id: key.split("/")[2], docx: docx ? file : null, pdf: docx ? null : file, document: null, pricing: null },
    });
  });
  return getProposal(db, actor, env, proposalId);
}

// --- What can be copied --------------------------------------------------------

export const COPY_SEARCH_LIMIT = 20;

// The lead's own proposals, and the proposals of other leads whose title,
// client or event holds the search; only ones the person can open.
export async function proposalCopyChoices(db: Db, actor: Actor, query: { leadId: string; search: string }): Promise<ProposalCopyChoices> {
  await leadForNewProposal(db, actor, query);
  const search = query.search.trim();
  const list = (where: SQL | undefined, limit = 200) =>
    db.select({
      id: proposals.id, title: proposals.title, leadId: leads.id, eventName: leads.eventName, person: leads.name, client: clients.name,
      versionId: proposals.currentVersionId, pricing: proposalVersions.pricing, templateVersionId: proposalVersions.templateVersionId,
    })
      .from(proposals)
      .innerJoin(leads, eq(leads.id, proposals.leadId))
      .leftJoin(clients, eq(clients.id, leads.clientId))
      .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
      .where(and(isNull(proposals.archivedAt), isNull(leads.archivedAt), visibleProposals(actor), where))
      .orderBy(desc(proposals.active), desc(proposals.createdAt), desc(proposals.id))
      .limit(limit);
  const [own, found, copyable] = await Promise.all([
    list(eq(proposals.leadId, query.leadId)),
    search
      ? list(and(ne(proposals.leadId, query.leadId),
        or(contains(proposals.title, search), contains(clients.name, search), contains(leads.name, search), contains(leads.eventName, search))), COPY_SEARCH_LIMIT)
      : [],
    list(isNotNull(proposalVersions.document), 1),
  ]);
  const choice = (row: (typeof own)[number]): ProposalCopyChoice => ({
    id: row.id,
    title: row.title,
    lead: { id: row.leadId, name: leadTitle(row.eventName, row.person) },
    client: row.client ?? row.person,
    totalCents: pricedTotal(row.pricing),
    refusal: !row.versionId ? "empty" : row.templateVersionId ? null : "file",
  });
  return { lead: own.map(choice), found: found.map(choice), any: copyable.length > 0 };
}
