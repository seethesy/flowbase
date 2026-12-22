import { beoDrinkCourses, displayTimeRange, isDrinkCourse, type BeoContent, type BeoOwnText } from "./beo";
import type { PublishedTemplate, TemplateBlock } from "./document-template";
import { timelineWhoLabel, type EventTimeline } from "./event-timeline";
import { beoPartsSchema, structuredDocumentSchema, type BeoAreaPhoto, type BeoTimelineRow, type StructuredDocument } from "./structured-document";
import { formatBusinessDate, formatBusinessTime } from "./time";

// Every BEO as one structured document: what the BEO page, the editor, the PDF,
// the printout, the Word file and the offline copy are all drawn from. A BEO
// keeps its own text, custom sections and photos; what it takes from the event
// (details, menu, staff, timeline, pull lists) is filled in each time it is
// read, so it is always the event's. Nothing here writes: a BEO that was never
// opened in the editor reads the same as it will once its first edit is saved.

export type BeoDocumentInput = {
  // The template version the BEO was made with, or the default BEO template.
  template: Pick<PublishedTemplate, "id" | "templateId" | "number">;
  // The BEO's own saved document; null until it is first saved in the editor.
  stored: StructuredDocument | null;
  // The event's records and the BEO's own parts, as this reader may see them.
  content: BeoContent;
  areaPhotos: BeoAreaPhoto[];
  // The event's values for the template's fields.
  values: Record<string, string>;
  timeline: EventTimeline["days"];
};

export function beoDocument({ template, stored, content, areaPhotos, values, timeline }: BeoDocumentInput): StructuredDocument {
  if (stored?.beo && !stored.beo.fromEvent) {
    // Built from a proposal: its timeline is the event's once the event has one.
    const rows = beoTimelineRows(timeline);
    return { ...stored, values, beo: { ...stored.beo, ...(rows.length && { timeline: rows }), content: null, areaPhotos: [] } };
  }
  const base = stored ?? structuredDocumentSchema.parse({
    documentType: "beo", templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number,
  });
  return {
    ...base,
    values,
    beo: {
      ...(base.beo ?? beoPartsSchema.parse({})),
      fromEvent: true,
      content,
      areaPhotos,
      timeline: beoTimelineRows(timeline, true),
      components: content.summary.components,
      transportation: transportationOf(content),
    },
  };
}

// What a BEO's row keeps of its document: its own parts. What is filled in when
// it is read isn't kept, and neither is a price or a contact's phone or email.
export function ownBeoDocument(document: StructuredDocument): StructuredDocument {
  const beo = document.beo ?? beoPartsSchema.parse({});
  const own = beo.fromEvent
    ? { ...beo, timeline: [], components: "", transportation: "", content: null, areaPhotos: [] }
    : { ...beo, content: null, areaPhotos: [] };
  // Menu, Drinks, Staff and Setup are the event's unless a proposal gave them.
  const fromEvent = beo.fromEvent && !beo.builtFrom;
  return {
    ...document,
    documentType: "beo",
    values: beoValues(document.values, false),
    catering: fromEvent ? { perGuestCents: null, menuItems: [], customItems: [] }
      : { ...document.catering, perGuestCents: null, customItems: document.catering.customItems.map((item) => ({ ...item, priceCents: 0 })) },
    drinks: fromEvent ? [] : document.drinks.map((pack) => ({ ...pack, priceCents: 0, pricing: null })),
    eventDrinks: null,
    staffing: fromEvent ? [] : document.staffing.map((line) => ({ ...line, hourlyRateCents: 0 })),
    rentals: fromEvent ? [] : document.rentals.map((line) => ({ ...line, unitPriceCents: 0 })),
    schedule: [], fees: [], adjustments: null, team: [],
    beo: own,
  };
}

// The event's values as a BEO shows them: never the budget, and the client's
// phone and email only to a reader who may see contact details.
export const beoValues = (values: Record<string, string>, seesContacts: boolean): Record<string, string> => ({
  ...values, budget: "", ...(!seesContacts && { phone: "", email: "" }),
});

// A BEO's timeline is the event's: its rows in date and start order, with the
// date for a day other than the event's. In full, a row also says when it ends
// and where it is.
type TimelineDayLike = Pick<EventTimeline["days"][number], "date" | "isEventDay"> & {
  entries: Pick<EventTimeline["days"][number]["entries"][number], "id" | "startTime" | "endTime" | "activity" | "who" | "where" | "notes">[];
};
export function beoTimelineRows(days: readonly TimelineDayLike[], full = false): BeoTimelineRow[] {
  return days.flatMap((day) => day.entries.map((entry) => ({
    id: entry.id,
    time: [day.isEventDay ? "" : formatBusinessDate(day.date), full ? displayTimeRange(entry.startTime, entry.endTime) : formatBusinessTime(entry.startTime)].filter(Boolean).join(", "),
    what: entry.activity,
    who: [timelineWhoLabel(entry.who), full ? entry.where : "", entry.notes].filter(Boolean).join(" · "),
  })));
}

// --- Its sections -----------------------------------------------------------------

export const beoSectionKeys = [
  "locked", "summary", "menu", "drinks", "staff", "timeline", "run_of_show", "layout", "setup", "cleanup", "pull_lists", "photos", "custom", "notes", "page_break",
] as const;
export type BeoSectionKey = (typeof beoSectionKeys)[number];
export type BeoSectionEntry = { key: BeoSectionKey; block: TemplateBlock | null };

const pricedKeys = { catering_quote: "menu", drinks: "drinks", staffing: "staff", rentals: "setup", fees: null } as const;
function keyOfBlock(block: TemplateBlock): BeoSectionKey | null {
  switch (block.kind) {
    case "locked": case "custom": case "photos": case "page_break": return block.kind;
    case "fields": return block.fields.length ? "summary" : "timeline";
    case "priced": return pricedKeys[block.section];
    default: return null;
  }
}

// Whether a section has nothing in it.
export function beoSectionEmpty(key: BeoSectionKey, document: StructuredDocument): boolean {
  const beo = document.beo ?? beoPartsSchema.parse({});
  const content = beo.content;
  const event = content && !beo.builtFrom ? content : null;
  switch (key) {
    case "menu": return event
      ? !event.foodSetup.leavesKitchenTime && event.foodSetup.courses.every((course) => isDrinkCourse(course.course))
      : !document.catering.menuItems.length && !document.catering.customItems.length;
    case "drinks": return event
      ? !(event.drinks ? event.drinks.packages.length + event.drinks.others.length : beoDrinkCourses(event).length)
      : !document.drinks.length;
    case "staff": return event ? !event.staff.productionLead && !event.staff.assistantLeads.length && !event.staff.shifts.length : !document.staffing.length;
    case "timeline": return !beo.timeline.length;
    case "run_of_show": return !content?.runOfShow.enabled || !content.runOfShow.rows.length;
    case "layout": return !content || (!content.layout.areas.length && !content.layout.loadInNotes && !content.layout.parkingNotes);
    case "setup": return !(content && (content.setupCleanup.setupDetails || content.setupCleanup.areas.length)) && !document.rentals.some((line) => line.quantity > 0);
    case "cleanup": return !content?.setupCleanup.cleanup.length;
    case "pull_lists": return !content?.pullLists.length;
    case "photos": return !document.photos.length;
    case "custom": return !document.customSections.length;
    case "notes": return !content?.notes.additionalNotes;
    case "locked": case "summary": case "page_break": return false;
  }
}

// The BEO's sections in the order they print, the one list every output is drawn
// from: the template's blocks, and for a BEO that shows its event's records the
// parts no template block stands for, each after the section it belongs with. A
// section with something in it that the template leaves out still prints.
export function beoSectionList(blocks: readonly TemplateBlock[], document: StructuredDocument): BeoSectionEntry[] {
  const content = document.beo?.content ?? null;
  const list = blocks.flatMap((block): BeoSectionEntry[] => {
    const key = keyOfBlock(block);
    return key ? [{ key, block }] : [];
  });
  if (!content) return list;
  // A template's fields can carry the timeline under them.
  const scheduled = blocks.some((block) => block.kind === "fields" && block.schedule);
  const has = (key: BeoSectionKey) => list.some((entry) => entry.key === key) || (key === "timeline" && scheduled);
  const addAfter = (key: BeoSectionKey, ...after: BeoSectionKey[]) => {
    if (has(key)) return;
    const at = after.map((one) => list.map((entry) => entry.key).lastIndexOf(one)).find((index) => index >= 0);
    list.splice(at === undefined ? list.length : at + 1, 0, { key, block: null });
  };
  if (!has("summary")) list.splice(list.map((entry) => entry.key).lastIndexOf("locked") + 1, 0, { key: "summary", block: null });
  for (const key of ["menu", "drinks", "staff", "timeline"] as const) if (!beoSectionEmpty(key, document)) addAfter(key);
  addAfter("run_of_show", "timeline", "staff");
  addAfter("layout", "run_of_show");
  addAfter("setup", "layout");
  addAfter("cleanup", "setup");
  addAfter("pull_lists", "cleanup");
  for (const key of ["photos", "custom"] as const) if (!beoSectionEmpty(key, document)) addAfter(key);
  addAfter("notes");
  // Drinks hidden on the event stay off its BEO, and so does a run of show that is off.
  return list.filter((entry) => !(entry.key === "drinks" && !document.beo?.builtFrom && content.drinks && !content.drinks.shown)
    && !(entry.key === "run_of_show" && !content.runOfShow.enabled));
}

// The editor's cards, in its own order: the sections above, and those that are
// always there to be filled in. Locked text and page breaks aren't among them.
const editorOrder = [
  "summary", "menu", "drinks", "staff", "setup", "cleanup", "timeline", "run_of_show", "layout", "pull_lists", "photos", "custom", "notes",
] as const satisfies readonly BeoSectionKey[];
export type BeoEditorKey = (typeof editorOrder)[number];
export type BeoEditorSection = { key: BeoEditorKey; blocks: TemplateBlock[] };
export function beoEditorSections(blocks: readonly TemplateBlock[], document: StructuredDocument): BeoEditorSection[] {
  const list = beoSectionList(blocks, document);
  const always: BeoEditorKey[] = ["summary", "timeline", "custom", ...(document.beo?.content ? ["run_of_show" as const] : [])];
  return editorOrder.flatMap((key) => {
    const entries = list.filter((entry) => entry.key === key);
    return entries.length || always.includes(key) ? [{ key, blocks: entries.flatMap((entry) => (entry.block ? [entry.block] : [])) }] : [];
  });
}

// --- In the editor --------------------------------------------------------------

// What a BEO that shows its event's records keeps as text of its own: typed in
// the editor and written with its Save.
export const beoOwnText = (content: BeoContent): BeoOwnText => ({
  setupDetails: content.setupCleanup.setupDetails,
  transportationNotes: content.setupCleanup.transportationNotes,
  additionalNotes: content.notes.additionalNotes,
  setupStart: content.summary.setupStart,
  setupEnd: content.summary.setupEnd,
  breakdownStart: content.summary.breakdownStart,
  breakdownEnd: content.summary.breakdownEnd,
});

export function withOwnText(document: StructuredDocument, change: Partial<BeoOwnText>): StructuredDocument {
  const beo = document.beo;
  if (!beo?.content) return document;
  const own = { ...beoOwnText(beo.content), ...change };
  const content: BeoContent = {
    ...beo.content,
    summary: { ...beo.content.summary, setupStart: own.setupStart, setupEnd: own.setupEnd, breakdownStart: own.breakdownStart, breakdownEnd: own.breakdownEnd },
    setupCleanup: { ...beo.content.setupCleanup, setupDetails: own.setupDetails, transportationNotes: own.transportationNotes },
    notes: { additionalNotes: own.additionalNotes },
  };
  return { ...document, beo: { ...beo, content, transportation: transportationOf(content) } };
}

const transportationOf = (content: BeoContent) => content.summary.transportation.join(" & ") || content.setupCleanup.transportationNotes;

// The event's records changed while the BEO is open with unsaved work: they are
// taken from the latest read, and what was typed here stays.
export function withEventRecords(document: StructuredDocument, latest: StructuredDocument): StructuredDocument {
  if (!document.beo || !latest.beo) return document;
  const { timeline, content, areaPhotos } = latest.beo;
  const next = { ...document, values: latest.values, beo: { ...document.beo, timeline, content, areaPhotos } };
  return document.beo.content && content ? withOwnText(next, beoOwnText(document.beo.content)) : next;
}
