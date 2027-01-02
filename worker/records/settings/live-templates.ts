import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  BASE_BEO_NAME, BASE_PROPOSAL_NAME, baseContent, documentTypes, templateContentSchema, WEDDING_BEO_NAME, WEDDING_EVENT_TYPE, weddingBeoContent,
  type DocumentType, type PublishedTemplate, type TemplateContent,
} from "../../../shared/document-template";
import type { Db, DbLike } from "../../db/client";
import { documentTemplates, documentTemplateVersions, listValues } from "../../db/schema";
import { ApiError, notFound } from "../../hono";

// The published templates that documents are made from and drawn with, and the ones
// the app comes with. Company Settings › Company › Templates changes them (document-templates.ts).

type Row = typeof documentTemplates.$inferSelect;
const baseNames: Record<DocumentType, string> = { proposal: BASE_PROPOSAL_NAME, beo: BASE_BEO_NAME, invoice: "Base default invoice" };

// A published company template the app comes with.
async function insertTemplate(tx: DbLike, documentType: DocumentType, name: string, content: TemplateContent, more: { isDefault?: boolean; eventTypeIds?: string[] }) {
  const [template] = await tx.insert(documentTemplates).values({ name, documentType, draft: content, ...more }).returning();
  const [version] = await tx.insert(documentTemplateVersions).values({ templateId: template.id, number: 1, content }).returning();
  await tx.update(documentTemplates).set({ liveVersionId: version.id }).where(eq(documentTemplates.id, template.id));
}
const isEventType = (label: string) => and(eq(listValues.listKey, "event_type"), sql`lower(btrim(${listValues.label})) = ${label.trim().toLowerCase()}`);

// Seeds each document type's base default once (a type with no template), and with
// the BEO's the wedding one, which new BEOs of that event type start from.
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
      await insertTemplate(tx, type, baseNames[type], baseContent(type), { isDefault: true });
      if (type !== "beo") continue;
      const weddings = await tx.select({ id: listValues.id }).from(listValues).where(and(isEventType(WEDDING_EVENT_TYPE), isNull(listValues.archivedAt)));
      await insertTemplate(tx, type, WEDDING_BEO_NAME, weddingBeoContent(), { eventTypeIds: weddings.map((one) => one.id) });
    }
  });
}

// The default template's live version for a document type (New
// from template).
export async function defaultPublishedTemplate(db: Db, type: DocumentType): Promise<PublishedTemplate> {
  const template = await findDefaultTemplate(db, type);
  if (!template) throw new ApiError(409, "TEMPLATE_REQUIRED", "There is no default template yet. Ask the Admin to publish one in Company settings › Company › Templates.");
  return template;
}

// The same, or null when the type has none.
export async function findDefaultTemplate(db: Db, type: DocumentType): Promise<PublishedTemplate | null> {
  await ensureBaseTemplates(db);
  const [row] = await db
    .select({ template: documentTemplates, version: documentTemplateVersions })
    .from(documentTemplates)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, documentTemplates.liveVersionId))
    .where(and(eq(documentTemplates.documentType, type), eq(documentTemplates.isDefault, true), isNull(documentTemplates.archivedAt)))
    .limit(1);
  return row ? published(row.template, row.version) : null;
}

// A company template's live version; null when it isn't one of this type, or was
// never published.
export async function companyTemplate(db: DbLike, type: DocumentType, templateId: string): Promise<PublishedTemplate | null> {
  const [row] = await db
    .select({ template: documentTemplates, version: documentTemplateVersions })
    .from(documentTemplates)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, documentTemplates.liveVersionId))
    .where(and(eq(documentTemplates.id, templateId), eq(documentTemplates.documentType, type), isNull(documentTemplates.ownerId), isNull(documentTemplates.archivedAt)));
  return row ? published(row.template, row.version) : null;
}

// The published company templates of a type, the default first.
export async function companyTemplates(db: Db, type: DocumentType) {
  await ensureBaseTemplates(db);
  return db.select({ id: documentTemplates.id, name: documentTemplates.name }).from(documentTemplates)
    .where(and(eq(documentTemplates.documentType, type), isNull(documentTemplates.ownerId), isNotNull(documentTemplates.liveVersionId), isNull(documentTemplates.archivedAt)))
    .orderBy(desc(documentTemplates.isDefault), asc(documentTemplates.name));
}

// The template a new BEO starts from: the one its event's type has, else the
// default. An event keeps its type's name, so the type is found by it.
export async function newBeoTemplate(db: Db, eventType: string): Promise<PublishedTemplate | null> {
  await ensureBaseTemplates(db);
  if (!eventType.trim()) return findDefaultTemplate(db, "beo");
  const [row] = await db
    .select({ template: documentTemplates, version: documentTemplateVersions })
    .from(listValues)
    .innerJoin(documentTemplates, sql`${listValues.id} = any(${documentTemplates.eventTypeIds})`)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, documentTemplates.liveVersionId))
    .where(and(isEventType(eventType), eq(documentTemplates.documentType, "beo"), isNull(documentTemplates.archivedAt)))
    // A type that is no longer offered still has its template, unless another took its name.
    .orderBy(sql`${listValues.archivedAt} desc nulls first`).limit(1);
  return row ? published(row.template, row.version) : findDefaultTemplate(db, "beo");
}

// The template a BEO is drawn with: the version its own document was made with,
// else the live version of the one it started from, else the default's.
export async function templateOfBeo(db: DbLike, beo: { templateId: string | null }, versionId: string | null): Promise<PublishedTemplate> {
  if (versionId) return publishedTemplateVersion(db, versionId);
  return (beo.templateId ? await companyTemplate(db, "beo", beo.templateId) : null) ?? defaultPublishedTemplate(db as Db, "beo");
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

export const published = (template: Row, version: typeof documentTemplateVersions.$inferSelect): PublishedTemplate => ({
  id: version.id,
  templateId: template.id,
  name: template.name,
  documentType: template.documentType,
  number: version.number,
  content: templateContentSchema.parse(version.content),
});
