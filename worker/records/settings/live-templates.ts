import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { BASE_BEO_NAME, BASE_PROPOSAL_NAME, baseContent, documentTypes, templateContentSchema, type DocumentType, type PublishedTemplate } from "../../../shared/document-template";
import type { Db, DbLike } from "../../db/client";
import { documentTemplates, documentTemplateVersions } from "../../db/schema";
import { ApiError, notFound } from "../../hono";

// The published templates that documents are made from and drawn with, and the ones
// the app comes with. Company Settings › Templates changes them (document-templates.ts).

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

// The default template's live version for a document type (New
// from template).
export async function defaultPublishedTemplate(db: Db, type: DocumentType): Promise<PublishedTemplate> {
  const template = await findDefaultTemplate(db, type);
  if (!template) throw new ApiError(409, "TEMPLATE_REQUIRED", "There is no default template yet. Ask the Admin to publish one in Company settings › Templates.");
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
