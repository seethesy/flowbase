import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { BeoContent } from "../../../shared/beo";
import { beoDocument, beoValues } from "../../../shared/beo-document";
import type { PublishedTemplate } from "../../../shared/document-template";
import { structuredDocumentSchema, type BeoAreaPhoto, type StructuredDocument } from "../../../shared/structured-document";
import type { Db, DbLike } from "../../db/client";
import { attachments, type beos } from "../../db/schema";
import { can, projectBeo } from "../../policy";
import { defaultPublishedTemplate, publishedTemplateVersion } from "../settings/document-templates";
import { eventDocumentValuesFor } from "../sales/proposal-drafts";
import { removedTabsOf } from "../events/event-tabs";
import { timelinesOf } from "../events/event-timeline";
import { assembleBeo } from "./beo";

type BeoRow = typeof beos.$inferSelect;

export const storedBeoDocument = (beo: Pick<BeoRow, "document">): StructuredDocument | null =>
  beo.document ? structuredDocumentSchema.parse(beo.document) : null;

export type ComposedBeo = {
  template: PublishedTemplate;
  document: StructuredDocument;
  values: Record<string, string>;
  // The event's records behind it, in full: never answered to anyone as they are.
  content: BeoContent;
};

// A BEO's document as this reader may see it (shared/beo-document.ts). Nothing
// is written. The caller has checked that the reader may open the event.
export async function composeBeo(
  db: DbLike,
  actor: Actor,
  beo: BeoRow,
  { seesContacts = can(actor, "contacts.read") }: { seesContacts?: boolean } = {},
): Promise<ComposedBeo> {
  // Read as an Admin; what this reader sees is decided by projectBeo.
  const all: Actor = { ...actor, role: "admin" };
  const stored = storedBeoDocument(beo);
  const template = stored ? await publishedTemplateVersion(db, stored.templateVersionId) : await defaultPublishedTemplate(db as Db, "beo");
  const content = await assembleBeo(db, actor, beo.eventId, beo);
  const values = beoValues(((await eventDocumentValuesFor(db, [beo.eventId])).get(beo.eventId) ?? {}) as Record<string, string>, seesContacts);
  const days = (await timelinesOf(db, all, [beo.eventId])).get(beo.eventId)?.days ?? [];
  const areaPhotos = await areaPhotosOf(db, [...content.layout.areas, ...content.setupCleanup.areas].map((area) => area.id));
  const removed = await removedTabsOf(db, beo.eventId);
  const leftOut = [...(removed.has("food") ? ["menu" as const] : []), ...(removed.has("drinks") ? ["drinks" as const] : [])];
  const document = beoDocument({ template, stored, content: projectBeo(actor, content, { seesContacts }), areaPhotos, values, timeline: days, leftOut });
  return { template, document, values, content };
}

// The pictures of the BEO's areas, in the order they show.
async function areaPhotosOf(db: DbLike, areaIds: string[]): Promise<BeoAreaPhoto[]> {
  if (!areaIds.length) return [];
  const rows = await db.select().from(attachments)
    .where(and(eq(attachments.recordType, "beo_area"), inArray(attachments.recordId, areaIds), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
    .orderBy(asc(attachments.sortOrder), asc(attachments.createdAt), asc(attachments.id));
  return rows.filter((row) => row.variants.some((variant) => variant.contentType.startsWith("image/")))
    .map((row) => ({ id: row.id, areaId: row.recordId, group: row.group ?? "", attachmentId: row.id, caption: row.caption }));
}
