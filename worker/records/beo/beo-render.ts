import { and, eq, inArray, isNull } from "drizzle-orm";
import type { DocImage } from "../../../shared/doc-model";
import { renderPdf } from "../../../shared/doc-pdf";
import { generatedFileName } from "../../../shared/file-names";
import { imageSize } from "../../../shared/image-size";
import { buildProposalModel, type RenderInput } from "../../../shared/proposal-model";
import { placedPictures } from "../../../shared/rich-text";
import type { Actor } from "../../../shared/access";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, events, type beos } from "../../db/schema";
import { pdfFonts } from "../sales/invoice-documents";
import { profileOf } from "../sales/proposal-structured";
import { loadCrmName } from "../settings/crm-name";
import { getCachedSettings } from "../settings/settings";
import { composeBeo } from "./beo-document";

// Assembly reads as an Admin; the document is composed without contact details.
const reader: Actor = { userId: "00000000-0000-0000-0000-000000000000", role: "admin" };

// What the PDF kept in Documents is drawn from: the BEO as everyone who may open
// the event sees it, with no phone or email of a client or guest and no price.
export async function savedBeoInput(db: DbLike, env: Partial<Bindings>, beo: typeof beos.$inferSelect): Promise<RenderInput | null> {
  const [event] = await db.select({ title: events.title, guestCount: events.guestCount, assignedSalespersonId: events.assignedSalespersonId }).from(events)
    .where(and(eq(events.id, beo.eventId), isNull(events.archivedAt)));
  if (!event) return null;
  const { template, document, values } = await composeBeo(db, reader, beo, { seesContacts: false });
  const { logo, watermark } = template.content.style;
  const areaPhotos = document.beo?.areaPhotos ?? [];
  const pictures = await storedPictures(db, env, [
    ...[logo, watermark].flatMap((one) => (one ? [one.attachmentId] : [])),
    ...document.photos.map((photo) => photo.attachmentId),
    ...areaPhotos.map((photo) => photo.attachmentId),
    ...placedPictures(template.content, document),
  ]);
  const [salesperson] = event.assignedSalespersonId ? await profileOf(db, event.assignedSalespersonId) : [];
  return {
    template, document, values, title: event.title, guestCount: event.guestCount, salesperson: salesperson ?? null, company: (await getCachedSettings(db)).company.name,
    images: {
      logo: (logo && pictures.get(logo.attachmentId)) || null,
      watermark: (watermark && pictures.get(watermark.attachmentId)) || null,
      photos: new Map([...document.photos, ...areaPhotos].flatMap((photo) => {
        const image = pictures.get(photo.attachmentId);
        return image ? [[photo.id, image] as const] : [];
      })),
      inserts: pictures,
    },
  };
}

export async function renderSavedBeo(db: Db, env: Partial<Bindings>, beo: typeof beos.$inferSelect) {
  const input = await savedBeoInput(db, env, beo);
  if (!input) return null;
  const { bytes } = await renderPdf(buildProposalModel(input), pdfFonts, await loadCrmName(db), input.title);
  return { bytes, name: `BEO - ${input.title}`.slice(0, 200), fileName: generatedFileName(input.title, "BEO", "application/pdf") };
}

// Stored pictures by attachment id, as the PDF takes them (PNG or JPEG).
export async function storedPictures(db: DbLike, env: Partial<Bindings>, ids: string[]): Promise<Map<string, DocImage>> {
  const found = new Map<string, DocImage>();
  const files = env.FILES;
  if (!ids.length || !files?.get) return found;
  const rows = await db.select({ id: attachments.id, variants: attachments.variants }).from(attachments)
    .where(and(inArray(attachments.id, [...new Set(ids)]), eq(attachments.status, "ready"), isNull(attachments.archivedAt)));
  for (const row of rows) {
    const variant = row.variants.find((one) => one.name === "display") ?? row.variants.find((one) => one.name === "original");
    const object = variant?.contentType.startsWith("image/") ? await files.get(variant.key) : null;
    if (!object) continue;
    const data = new Uint8Array(await object.arrayBuffer());
    const size = imageSize(data);
    if (size) found.set(row.id, { kind: "image", data, ...size });
  }
  return found;
}
