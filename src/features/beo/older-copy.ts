import { beoContentSchema, displayTimeRange } from "../../../shared/beo";
import { beoDocument } from "../../../shared/beo-document";
import { baseBeoContent, type PublishedTemplate } from "../../../shared/document-template";
import type { DocImage } from "../../../shared/doc-model";
import type { RenderInput } from "../../../shared/proposal-model";
import type { BeoAreaPhoto } from "../../../shared/structured-document";
import { formatBusinessDate } from "../../../shared/time";
import type { SavedBeo } from "../../offline/copies";
import { cachedAreaPhotos } from "../../offline/db";
import { imageFromBlob } from "../documents/export/images";

// A copy saved on this device before people chose which BEOs to keep: the BEO's
// content and its areas' photos, drawn with the company's base BEO template. It
// becomes a full copy the next time Flowbase opens online. One built from a
// proposal was kept as its PDF alone, so it has no pages here.
const UNKNOWN = "00000000-0000-4000-8000-000000000000";
const template: PublishedTemplate = { id: UNKNOWN, templateId: UNKNOWN, name: "BEO", documentType: "beo", number: 1, content: baseBeoContent() };

export async function olderCopyInput({ event, beo }: SavedBeo): Promise<RenderInput | null> {
  const parsed = beoContentSchema.safeParse(beo.content);
  if ((beo as { structured?: boolean }).structured || !parsed.success) return null;
  const content = parsed.data;
  const areaPhotos: BeoAreaPhoto[] = [];
  const photos = new Map<string, DocImage>();
  for (const area of [...content.layout.areas, ...content.setupCleanup.areas])
    for (const { file, blob } of await cachedAreaPhotos(area.id)) {
      areaPhotos.push({ id: file.id, areaId: area.id, group: file.group ?? "", attachmentId: file.id, caption: file.caption });
      const image = blob && await imageFromBlob(blob);
      if (image) photos.set(file.id, image);
    }
  const document = beoDocument({ template, stored: null, content, areaPhotos, values: { eventTitle: content.event.title }, timeline: [] });
  document.beo!.timeline = content.timeline.flatMap((day) => day.entries.map((entry, index) => ({
    id: `${day.date}:${index}`,
    time: [day.isEventDay ? "" : formatBusinessDate(day.date), displayTimeRange(entry.startTime, entry.endTime)].filter(Boolean).join(", "),
    what: entry.activity,
    who: [entry.who, entry.where].filter(Boolean).join(" · "),
  })));
  return { template, document, values: document.values, title: event.title, guestCount: content.summary.guestCount, images: { photos } };
}
