import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  BASE_BEO_NAME,
  BASE_PROPOSAL_NAME,
  baseContent,
  documentTypes,
  sameContent,
  templateContentSchema,
  type DocumentTemplate,
  type DocumentType,
  type ProposalTemplateChoice,
  type PublishedTemplate,
  type TemplateContent,
  type TemplateStyle,
  type templateCopySchema,
  type templateCreateSchema,
  type templateDraftSchema,
  type TemplateSummary,
  type TemplateVersion,
} from "../../../shared/document-template";
import { writeAudit } from "../../audit/log";
import { placedPictures } from "../../../shared/rich-text";
import { pictureUrls } from "../../attachments/records";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { documentTemplates, documentTemplateVersions, proposalVersions, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";

// Company settings › Templates: structured proposal and BEO templates. The
// builder edits a template's draft; Publish stores the draft as the next
// version and makes it live. Published versions never change, so a proposal
// version made from v5 keeps v5's wording after v6 is published. Each
// document type has exactly one default template, always a company one.
// The base default proposal and BEO are seeded the first time templates are read.
//
// Company templates are the Admin's (settings.manage). Anyone who writes
// proposals (proposals.write) keeps personal proposal templates in Settings ›
// My Templates: Make My Copy of a published company proposal template gives them
// its blocks and wording to edit, New Template the base default's, while the
// style (fonts, colours, logo, watermark, margins) follows the company template
// (New Template's, the default proposal's): each copy's draft and published
// versions always carry the source's live style, and publishing the source gives
// every copy a new version with the new style and its own blocks unchanged. A
// copy whose source is archived keeps its last style. A personal template is
// seen by its owner and the Admin only (404 for anyone else); the Admin may Make
// company template from one. BEO and invoice templates stay company-only.

type Row = typeof documentTemplates.$inferSelect;
const baseNames: Record<DocumentType, string> = { proposal: BASE_PROPOSAL_NAME, beo: BASE_BEO_NAME, invoice: "Base default invoice" };

// Seeds each document type's base default once (a type with no template).
export async function ensureBaseTemplates(db: Db) {
  const present = await db.selectDistinct({ type: documentTemplates.documentType }).from(documentTemplates)
    .where(isNull(documentTemplates.archivedAt));
  const missing = documentTypes.filter((type) => !present.some((row) => row.type === type));
  if (!missing.length) return;
  await db.transaction(async (tx) => {
    // One seeder at a time.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('flowbase.document_templates.seed'))`);
    for (const type of missing) {
      const [already] = await tx.select({ id: documentTemplates.id }).from(documentTemplates)
        .where(and(eq(documentTemplates.documentType, type), isNull(documentTemplates.archivedAt))).limit(1);
      if (already) continue;
      const content = baseContent(type);
      const [template] = await tx.insert(documentTemplates)
        .values({ name: baseNames[type], documentType: type, isDefault: true, draft: content })
        .returning();
      const [version] = await tx.insert(documentTemplateVersions)
        .values({ templateId: template.id, number: 1, content })
        .returning();
      await tx.update(documentTemplates).set({ liveVersionId: version.id }).where(eq(documentTemplates.id, template.id));
    }
  });
}

async function findTemplate(db: DbLike, id: string, lock = false) {
  const query = db.select().from(documentTemplates).where(and(eq(documentTemplates.id, id), isNull(documentTemplates.archivedAt)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw notFound("Template");
  return row;
}

const isAdmin = (actor: Actor) => can(actor, "settings.manage");
const ownsTemplate = (actor: Actor, row: Pick<Row, "ownerId">) => !!row.ownerId && row.ownerId === actor.userId && can(actor, "proposals.write");
// The Admin changes company templates; a personal template only its owner.
const mayEdit = (actor: Actor, row: Pick<Row, "ownerId">) => (row.ownerId ? ownsTemplate(actor, row) : isAdmin(actor));

// A template the viewer may open: the Admin any, anyone else their own.
async function findVisible(db: DbLike, actor: Actor, id: string, lock = false) {
  const row = await findTemplate(db, id, lock);
  if (!isAdmin(actor) && !ownsTemplate(actor, row)) throw notFound("Template");
  return row;
}

async function findEditable(db: DbLike, actor: Actor, id: string, lock = false) {
  const row = await findVisible(db, actor, id, lock);
  if (!mayEdit(actor, row)) throw forbidden();
  return row;
}

// The style a personal copy follows: its source's live version's, while the
// source is a live company template; null otherwise (the copy keeps its own).
async function followedStyle(db: DbLike, row: Pick<Row, "sourceTemplateId">): Promise<TemplateStyle | null> {
  if (!row.sourceTemplateId) return null;
  const [source] = await db.select({ content: documentTemplateVersions.content })
    .from(documentTemplates)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, documentTemplates.liveVersionId))
    .where(and(eq(documentTemplates.id, row.sourceTemplateId), isNull(documentTemplates.archivedAt)));
  return source ? templateContentSchema.parse(source.content).style : null;
}

const nextNumber = async (db: DbLike, templateId: string) =>
  (await db.select({ last: sql<number>`coalesce(max(${documentTemplateVersions.number}), 0)::int` })
    .from(documentTemplateVersions).where(eq(documentTemplateVersions.templateId, templateId)))[0].last + 1;

// Names of the owners and style sources of some templates.
async function namesOf(db: DbLike, rows: Row[]) {
  const userIds = [...new Set(rows.flatMap((row) => (row.ownerId ? [row.ownerId] : [])))];
  const sourceIds = [...new Set(rows.flatMap((row) => (row.sourceTemplateId ? [row.sourceTemplateId] : [])))];
  const people = userIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [];
  const sources = sourceIds.length
    ? await db.select({ id: documentTemplates.id, name: documentTemplates.name }).from(documentTemplates).where(inArray(documentTemplates.id, sourceIds))
    : [];
  const person = new Map(people.map((one) => [one.id, one.name]));
  const source = new Map(sources.map((one) => [one.id, one.name]));
  return (row: Row) => ({
    owner: row.ownerId ? { id: row.ownerId, name: person.get(row.ownerId) ?? "" } : null,
    styleFrom: row.sourceTemplateId ? { id: row.sourceTemplateId, name: source.get(row.sourceTemplateId) ?? "" } : null,
  });
}

async function versionsOf(db: DbLike, templateIds: string[]) {
  if (!templateIds.length) return new Map<string, (TemplateVersion & { content: TemplateContent; templateId: string })[]>();
  const rows = await db
    .select({
      id: documentTemplateVersions.id,
      templateId: documentTemplateVersions.templateId,
      number: documentTemplateVersions.number,
      content: documentTemplateVersions.content,
      publishedAt: documentTemplateVersions.createdAt,
      publishedBy: users.name,
      usedBy: sql<number>`(select count(*)::int from ${proposalVersions} where ${proposalVersions.templateVersionId} = ${documentTemplateVersions.id})`,
    })
    .from(documentTemplateVersions)
    .leftJoin(users, eq(users.id, documentTemplateVersions.createdBy))
    .where(inArray(documentTemplateVersions.templateId, templateIds))
    .orderBy(desc(documentTemplateVersions.number));
  const found = new Map<string, (TemplateVersion & { content: TemplateContent; templateId: string })[]>();
  for (const row of rows)
    found.set(row.templateId, [...(found.get(row.templateId) ?? []), { ...row, publishedAt: row.publishedAt.toISOString(), publishedBy: row.publishedBy ?? null }]);
  return found;
}

async function present(db: DbLike, actor: Actor, row: Row, env: Partial<Bindings> = {}): Promise<DocumentTemplate> {
  const versions = (await versionsOf(db, [row.id])).get(row.id) ?? [];
  const live = versions.find((version) => version.id === row.liveVersionId) ?? null;
  const draft = templateContentSchema.parse(row.draft);
  return {
    id: row.id,
    name: row.name,
    documentType: row.documentType,
    isDefault: row.isDefault,
    ...(await namesOf(db, [row]))(row),
    canEdit: mayEdit(actor, row),
    draft,
    unpublished: !live || !sameContent(draft, templateContentSchema.parse(live.content)),
    liveVersion: live && { id: live.id, number: live.number, publishedAt: live.publishedAt, publishedBy: live.publishedBy, usedBy: live.usedBy },
    versions: versions.map(({ id, number, publishedAt, publishedBy, usedBy }) => ({ id, number, publishedAt, publishedBy, usedBy })),
    updatedAt: row.updatedAt.toISOString(),
    pictures: await pictureUrls(db, actor, env, [...[draft.style.logo, draft.style.watermark].flatMap((one) => (one ? [one.attachmentId] : [])), ...placedPictures(draft)]),
  };
}

// The Admin's list holds every template, everyone's personal ones included.
// Anyone else's holds their own personal templates and, to Make My Copy from,
// the published company proposal templates.
export async function listTemplates(db: Db, actor: Actor): Promise<TemplateSummary[]> {
  if (!isAdmin(actor) && !can(actor, "proposals.write")) throw forbidden();
  await ensureBaseTemplates(db);
  const copyable = and(isNull(documentTemplates.ownerId), eq(documentTemplates.documentType, "proposal"), isNotNull(documentTemplates.liveVersionId));
  const rows = await db.select().from(documentTemplates)
    .where(and(isNull(documentTemplates.archivedAt), isAdmin(actor) ? undefined : or(eq(documentTemplates.ownerId, actor.userId), copyable)))
    .orderBy(asc(documentTemplates.documentType), desc(documentTemplates.isDefault), asc(documentTemplates.name));
  const versions = await versionsOf(db, rows.map((row) => row.id));
  const names = await namesOf(db, rows);
  return rows.map((row) => {
    const live = versions.get(row.id)?.find((version) => version.id === row.liveVersionId);
    return {
      id: row.id,
      name: row.name,
      documentType: row.documentType,
      isDefault: row.isDefault,
      ...names(row),
      liveNumber: live?.number ?? null,
      unpublished: !live || !sameContent(templateContentSchema.parse(row.draft), templateContentSchema.parse(live.content)),
    };
  });
}

export async function getTemplate(db: Db, actor: Actor, id: string, env: Partial<Bindings> = {}) {
  await ensureBaseTemplates(db);
  return present(db, actor, await findVisible(db, actor, id), env);
}

// A company template (the Admin).
export async function createTemplate(db: Db, actor: Actor, input: z.output<typeof templateCreateSchema>, env: Partial<Bindings> = {}) {
  if (!isAdmin(actor)) throw forbidden();
  await ensureBaseTemplates(db);
  let content = baseContent(input.documentType);
  if (input.copyFrom) {
    const source = await findVisible(db, actor, input.copyFrom);
    if (source.documentType !== input.documentType)
      throw new ApiError(400, "VALIDATION_ERROR", "Copy a template of the same document type.");
    content = templateContentSchema.parse(source.draft);
  }
  const row = await db.transaction(async (tx) => {
    const [made] = await tx.insert(documentTemplates)
      .values({ name: input.name, documentType: input.documentType, isDefault: false, draft: content, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "document_template", entityId: made.id, action: "create", before: null, after: { name: made.name, documentType: made.documentType } });
    return made;
  });
  return present(db, actor, row, env);
}

// A personal template (anyone who writes proposals) with these blocks and the
// style of the company template it follows.
async function insertPersonal(tx: DbLike, actor: Actor, name: string, draft: TemplateContent, follows: string | null, madeFrom: Record<string, string>) {
  const [made] = await tx.insert(documentTemplates)
    .values({
      name, documentType: "proposal", isDefault: false, draft,
      ownerId: actor.userId, sourceTemplateId: follows, createdBy: actor.userId, updatedBy: actor.userId,
    })
    .returning();
  await writeAudit(tx, actor, {
    entityType: "document_template", entityId: made.id, action: "create", before: null,
    after: { name: made.name, documentType: made.documentType, owner: actor.userId, ...madeFrom },
  });
  return made;
}

// New Template in Settings › My Templates: the base default proposal's blocks,
// in the style of the company's default proposal template.
export async function createPersonalTemplate(db: Db, actor: Actor, input: z.output<typeof templateCopySchema>, env: Partial<Bindings> = {}) {
  if (!can(actor, "proposals.write")) throw forbidden();
  await ensureBaseTemplates(db);
  const row = await db.transaction(async (tx) => {
    const [standard] = await tx.select({ id: documentTemplates.id }).from(documentTemplates)
      .where(and(eq(documentTemplates.documentType, "proposal"), eq(documentTemplates.isDefault, true), isNull(documentTemplates.archivedAt)));
    const follows = standard?.id ?? null;
    const content = baseContent("proposal");
    const style = (await followedStyle(tx, { sourceTemplateId: follows })) ?? content.style;
    return insertPersonal(tx, actor, input.name, { ...content, style }, follows, {});
  });
  return present(db, actor, row, env);
}

// Make My Copy (anyone who writes proposals): a personal template with a
// published company proposal template's live blocks, wording and style, or a
// duplicate of one's own as it stands. BEO and invoice templates stay
// company-only.
export async function copyTemplate(db: Db, actor: Actor, id: string, input: z.output<typeof templateCopySchema>, env: Partial<Bindings> = {}) {
  if (!can(actor, "proposals.write")) throw forbidden();
  await ensureBaseTemplates(db);
  const row = await db.transaction(async (tx) => {
    const source = await findTemplate(tx, id);
    if (source.documentType !== "proposal")
      throw new ApiError(403, "FORBIDDEN", "Only proposal templates can be kept as your own; BEO and invoice templates are the company's.");
    if (source.ownerId) {
      if (!ownsTemplate(actor, source)) throw notFound("Template");
      return insertPersonal(tx, actor, input.name, templateContentSchema.parse(source.draft), source.sourceTemplateId, { copiedFrom: source.id });
    }
    if (!source.liveVersionId) throw notFound("Template");
    const [live] = await tx.select({ content: documentTemplateVersions.content }).from(documentTemplateVersions)
      .where(eq(documentTemplateVersions.id, source.liveVersionId));
    return insertPersonal(tx, actor, input.name, templateContentSchema.parse(live.content), source.id, { copiedFrom: source.id });
  });
  return present(db, actor, row, env);
}

export async function saveTemplateDraft(db: Db, actor: Actor, id: string, input: z.output<typeof templateDraftSchema>, env: Partial<Bindings> = {}) {
  const row = await db.transaction(async (tx) => {
    const before = await findEditable(tx, actor, id, true);
    if (input.updatedAt && new Date(input.updatedAt).getTime() !== before.updatedAt.getTime())
      throw new ApiError(409, "STALE_RECORD", "Someone else changed this template. Reload it and make your change again.");
    // A copy's style isn't its own: it stays the company template's.
    const style = before.sourceTemplateId ? (await followedStyle(tx, before)) ?? templateContentSchema.parse(before.draft).style : null;
    const draft = style ? { ...input.content, style } : input.content;
    const [after] = await tx.update(documentTemplates)
      .set({ name: input.name, draft, updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(eq(documentTemplates.id, id))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "document_template", entityId: id, action: "update",
      before: { name: before.name, draft: before.draft }, after: { name: after.name, draft: after.draft },
    });
    return after;
  });
  return present(db, actor, row, env);
}

// Publish: the draft becomes the next version and the live one. A
// company template's copies follow its new style in the same transaction.
export async function publishTemplate(db: Db, actor: Actor, id: string, env: Partial<Bindings> = {}) {
  const row = await db.transaction(async (tx) => {
    const before = await findEditable(tx, actor, id, true);
    const draft = templateContentSchema.parse(before.draft);
    const style = before.sourceTemplateId ? await followedStyle(tx, before) : null;
    const content = style ? { ...draft, style } : draft;
    const number = await nextNumber(tx, id);
    const [version] = await tx.insert(documentTemplateVersions)
      .values({ templateId: id, number, content, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    const [after] = await tx.update(documentTemplates)
      .set({ liveVersionId: version.id, ...(style && { draft: content }), updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(eq(documentTemplates.id, id)).returning();
    await writeAudit(tx, actor, {
      entityType: "document_template", entityId: id, action: "update",
      before: { liveVersion: number - 1 || null }, after: { liveVersion: version.number },
    });
    if (!before.ownerId) await restyleCopies(tx, actor, id, content.style, version.number);
    return after;
  });
  return present(db, actor, row, env);
}

// The company template's new style on each live copy: the copy's draft takes
// it, and a published copy gets a new version with its live blocks and
// wording unchanged. Proposal versions keep the template version they were
// made with, so nothing already sent changes.
async function restyleCopies(tx: DbLike, actor: Actor, sourceId: string, style: TemplateStyle, sourceVersion: number) {
  const copies = await tx.select().from(documentTemplates)
    .where(and(eq(documentTemplates.sourceTemplateId, sourceId), isNull(documentTemplates.archivedAt))).for("update");
  for (const copy of copies) {
    const draft = templateContentSchema.parse(copy.draft);
    let liveVersionId = copy.liveVersionId;
    let liveNumber: number | null = null;
    if (copy.liveVersionId) {
      const [live] = await tx.select({ content: documentTemplateVersions.content }).from(documentTemplateVersions)
        .where(eq(documentTemplateVersions.id, copy.liveVersionId));
      const liveContent = templateContentSchema.parse(live.content);
      // A publish that kept the style leaves the copy alone: no empty version.
      if (JSON.stringify(liveContent.style) === JSON.stringify(style) && JSON.stringify(draft.style) === JSON.stringify(style)) continue;
      const number = await nextNumber(tx, copy.id);
      const [version] = await tx.insert(documentTemplateVersions)
        .values({ templateId: copy.id, number, content: { ...liveContent, style }, createdBy: actor.userId, updatedBy: actor.userId })
        .returning();
      liveVersionId = version.id;
      liveNumber = number;
    }
    // updatedAt stays: a style-only change must not turn the owner's open
    // builder stale (their save keeps the source's style either way).
    await tx.update(documentTemplates)
      .set({ draft: { ...draft, style }, liveVersionId, updatedBy: actor.userId })
      .where(eq(documentTemplates.id, copy.id));
    if (liveNumber)
      await writeAudit(tx, actor, {
        entityType: "document_template", entityId: copy.id, action: "update",
        before: { liveVersion: liveNumber - 1 }, after: { liveVersion: liveNumber, styleFromVersion: sourceVersion },
      });
  }
}

// A type always has exactly one default.
export async function setDefaultTemplate(db: Db, actor: Actor, id: string, env: Partial<Bindings> = {}) {
  const row = await db.transaction(async (tx) => {
    // A personal template is never the default (409), whoever asks.
    const target = await findVisible(tx, actor, id, true);
    if (target.ownerId) throw new ApiError(409, "PERSONAL_TEMPLATE", "Only a company template can be the default.");
    if (!mayEdit(actor, target)) throw forbidden();
    if (!target.liveVersionId)
      throw new ApiError(409, "NOT_PUBLISHED", "Publish this template before making it the default.");
    if (target.isDefault) return target;
    await tx.update(documentTemplates).set({ isDefault: false, updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(and(eq(documentTemplates.documentType, target.documentType), eq(documentTemplates.isDefault, true), ne(documentTemplates.id, id)));
    const [after] = await tx.update(documentTemplates).set({ isDefault: true, updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(eq(documentTemplates.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "document_template", entityId: id, action: "update", before: { isDefault: false }, after: { isDefault: true } });
    return after;
  });
  return present(db, actor, row, env);
}

// Delete a personal template (its owner). Proposal versions made from it keep
// their template version.
export async function archiveTemplate(db: Db, actor: Actor, id: string) {
  await db.transaction(async (tx) => {
    const before = await findEditable(tx, actor, id, true);
    if (!before.ownerId) throw forbidden();
    await tx.update(documentTemplates).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(eq(documentTemplates.id, id));
    await writeAudit(tx, actor, { entityType: "document_template", entityId: id, action: "archive", before: { name: before.name }, after: { name: before.name } });
  });
}

// Make company template (the Admin): someone's personal template copied as a
// new, published company template whose style is its own from now on (copied
// from the source at this moment). The owner keeps theirs.
export async function promoteTemplate(db: Db, actor: Actor, id: string, env: Partial<Bindings> = {}) {
  if (!isAdmin(actor)) throw forbidden();
  const row = await db.transaction(async (tx) => {
    const source = await findTemplate(tx, id);
    if (!source.ownerId) throw new ApiError(409, "ALREADY_COMPANY", "This is already a company template.");
    const [live] = source.liveVersionId
      ? await tx.select({ content: documentTemplateVersions.content }).from(documentTemplateVersions).where(eq(documentTemplateVersions.id, source.liveVersionId))
      : [];
    const content = templateContentSchema.parse(live?.content ?? source.draft);
    const style = (await followedStyle(tx, source)) ?? content.style;
    const copied = { ...content, style };
    const [made] = await tx.insert(documentTemplates)
      .values({ name: source.name, documentType: source.documentType, isDefault: false, draft: copied, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    const [version] = await tx.insert(documentTemplateVersions)
      .values({ templateId: made.id, number: 1, content: copied, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    const [after] = await tx.update(documentTemplates).set({ liveVersionId: version.id }).where(eq(documentTemplates.id, made.id)).returning();
    await writeAudit(tx, actor, {
      entityType: "document_template", entityId: made.id, action: "create", before: null,
      after: { name: made.name, documentType: made.documentType, madeFrom: source.id, madeFromOwner: source.ownerId },
    });
    return after;
  });
  return present(db, actor, row, env);
}

// New from template's choices (anyone who writes proposals): the default
// proposal template, the other published company proposal templates, then the
// person's own published ones.
export async function proposalTemplateChoices(db: Db, actor: Actor): Promise<ProposalTemplateChoice[]> {
  await ensureBaseTemplates(db);
  const rows = await db.select().from(documentTemplates)
    .where(and(
      eq(documentTemplates.documentType, "proposal"), isNull(documentTemplates.archivedAt), isNotNull(documentTemplates.liveVersionId),
      or(isNull(documentTemplates.ownerId), eq(documentTemplates.ownerId, actor.userId)),
    ))
    .orderBy(desc(documentTemplates.isDefault), asc(documentTemplates.name));
  const group = (row: Row): ProposalTemplateChoice["group"] => (row.ownerId ? "mine" : row.isDefault ? "default" : "company");
  const order = { default: 0, company: 1, mine: 2 };
  return rows.map((row) => ({ id: row.id, name: row.name, group: group(row) })).sort((a, b) => order[a.group] - order[b.group]);
}

// The live version of a proposal template the person may start from: a
// company one or their own (404 otherwise).
export async function choosablePublishedTemplate(db: Db, actor: Actor, templateId: string): Promise<PublishedTemplate> {
  await ensureBaseTemplates(db);
  const [row] = await db
    .select({ template: documentTemplates, version: documentTemplateVersions })
    .from(documentTemplates)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, documentTemplates.liveVersionId))
    .where(and(
      eq(documentTemplates.id, templateId), eq(documentTemplates.documentType, "proposal"), isNull(documentTemplates.archivedAt),
      or(isNull(documentTemplates.ownerId), eq(documentTemplates.ownerId, actor.userId)),
    ));
  if (!row) throw notFound("Template");
  return published(row.template, row.version);
}

// Whose a template version is: null for a company template.
export async function templateVersionOwner(db: DbLike, versionId: string): Promise<string | null> {
  const [row] = await db.select({ ownerId: documentTemplates.ownerId }).from(documentTemplateVersions)
    .innerJoin(documentTemplates, eq(documentTemplates.id, documentTemplateVersions.templateId))
    .where(eq(documentTemplateVersions.id, versionId));
  return row?.ownerId ?? null;
}

// The default template's live version for a document type (New
// from template).
export async function defaultPublishedTemplate(db: Db, type: DocumentType): Promise<PublishedTemplate> {
  await ensureBaseTemplates(db);
  const [row] = await db
    .select({ template: documentTemplates, version: documentTemplateVersions })
    .from(documentTemplates)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, documentTemplates.liveVersionId))
    .where(and(eq(documentTemplates.documentType, type), eq(documentTemplates.isDefault, true), isNull(documentTemplates.archivedAt)))
    .limit(1);
  if (!row) throw new ApiError(409, "TEMPLATE_REQUIRED", "There is no default template yet. Ask the Admin to publish one in Company settings › Templates.");
  return published(row.template, row.version);
}

// Whether a default published template of the type exists (the base
// one is seeded on first use, as for defaultPublishedTemplate).
export async function hasDefaultTemplate(db: Db, type: DocumentType): Promise<boolean> {
  await ensureBaseTemplates(db);
  const [row] = await db.select({ id: documentTemplates.id }).from(documentTemplates)
    .where(and(eq(documentTemplates.documentType, type), eq(documentTemplates.isDefault, true),
      isNotNull(documentTemplates.liveVersionId), isNull(documentTemplates.archivedAt)))
    .limit(1);
  return Boolean(row);
}

export async function publishedTemplateVersion(db: DbLike, versionId: string): Promise<PublishedTemplate> {
  const [row] = await db
    .select({ template: documentTemplates, version: documentTemplateVersions })
    .from(documentTemplateVersions)
    .innerJoin(documentTemplates, eq(documentTemplates.id, documentTemplateVersions.templateId))
    .where(eq(documentTemplateVersions.id, versionId));
  if (!row) throw notFound("Template version");
  return published(row.template, row.version);
}

const published = (template: Row, version: typeof documentTemplateVersions.$inferSelect): PublishedTemplate => ({
  id: version.id,
  templateId: template.id,
  name: template.name,
  documentType: template.documentType,
  number: version.number,
  content: templateContentSchema.parse(version.content),
});

// How many versions a template has (tests and the builder's list).
export const templateVersionCount = async (db: DbLike, id: string) =>
  (await db.select({ n: count() }).from(documentTemplateVersions).where(eq(documentTemplateVersions.templateId, id)))[0].n;
