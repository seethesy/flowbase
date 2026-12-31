import type { BeoView } from "../../../shared/beo";
import { beoDocument, beoValues } from "../../../shared/beo-document";
import type { DocImage } from "../../../shared/doc-model";
import { plainBeoContent, type PublishedTemplate } from "../../../shared/document-template";
import type { EventTimeline } from "../../../shared/event-timeline";
import type { StructuredBeo } from "../../../shared/structured-beo";
import type { StructuredDocument } from "../../../shared/structured-document";
import { LOGO_PNG } from "../proposals/synthetic-proposal-template";
import { BEO_IDS } from "./beo-view";

// A BEO that was imported, or made from its event, as the server composes it for
// its page and the editor. Invented values only.
export const BEO_TEMPLATE: PublishedTemplate = {
  id: "5b5b0000-0000-4000-8000-000000000001", templateId: "5b5b0000-0000-4000-8000-000000000002",
  name: "Base default BEO", documentType: "beo", number: 1, content: plainBeoContent(),
};
export const PICTURE = { plan: "d0000000-0000-4000-8000-000000000001", dock: "d0000000-0000-4000-8000-000000000002" };
export const picture = (alt: string): DocImage => ({ kind: "image", data: LOGO_PNG, type: "png", width: 2, height: 1, alt });

export const timelineOf = (view: BeoView): EventTimeline["days"] => view.content.timeline.map((day) => ({
  date: day.date, isEventDay: day.isEventDay, shifts: [],
  entries: day.entries.map((entry, index) => ({
    id: `f0000000-0000-4000-8000-00000000000${index + 1}`, kind: "event" as const, date: day.date, startTime: entry.startTime, endTime: entry.endTime,
    startsAt: `${day.date}T21:00:00.000Z`, endsAt: `${day.date}T22:00:00.000Z`, activity: entry.activity,
    who: { type: "role" as const, label: entry.who }, where: entry.where, notes: "Ice first", fromProposal: false,
  })),
}));

export function olderBeo(view: BeoView, { stored = null, seesContacts = true, canEdit = true }: { stored?: StructuredDocument | null; seesContacts?: boolean; canEdit?: boolean } = {}): StructuredBeo {
  const { event, summary } = view.content;
  const values = beoValues({
    eventTitle: event.title, clientName: event.client, phone: event.pointOfContact?.phone ?? "", location: event.venue,
    guestCount: summary.guestCount === null ? "" : String(summary.guestCount), date: "Saturday, May 8, 2027", time: "5:00 PM – 10:00 PM",
  }, seesContacts);
  const areas = [...view.content.layout.areas, ...view.content.setupCleanup.areas];
  const document = beoDocument({
    template: BEO_TEMPLATE, stored, content: view.content, values, timeline: timelineOf(view),
    areaPhotos: areas.map((area) => (area.id === BEO_IDS.patio
      ? { id: PICTURE.plan, areaId: area.id, group: "annotated", attachmentId: PICTURE.plan, caption: "Patio plan" }
      : { id: PICTURE.dock, areaId: area.id, group: "reference", attachmentId: PICTURE.dock, caption: "Dock with ramp" })),
  });
  return {
    beoId: view.id!, revision: "first", proposalChanged: null, canEdit, recipeNotes: {},
    context: {
      proposalId: view.id!, proposalTitle: "", leadId: null, eventId: view.eventId, eventTitle: event.title, versionId: null, versionNumber: null,
      template: BEO_TEMPLATE, document, values, guestCount: summary.guestCount, company: "", salesperson: null, you: null, pictures: {},
    },
  };
}
