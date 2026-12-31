import {
  ANNOTATED_GROUP, areaPhotoGroups, beoDrinkCourses, beoOptionalSections, displayTimeRange, filledRentals, filledRunOfShow, isDrinkCourse, type BeoAreaKind, type BeoContent, type BeoOptionalSection, type BeoOwnText,
} from "./beo";
import { beoContacts, beoDetails, beoMoreDetails } from "./beo-model";
import { blockTitle, fillTokens, tokensIn, type BlockOf, type PublishedTemplate, type RichDoc, type RichNode, type TemplateBlock } from "./document-template";
import { timelineWhoLabel, type EventTimeline } from "./event-timeline";
import { beoLineKey, drinkLineKeys } from "./structured-beo";
import { beoPartsSchema, structuredDocumentSchema, type BeoAreaPhoto, type BeoParts, type BeoTimelineRow, type CustomSection, type StructuredDocument } from "./structured-document";
import { attachedPictures } from "./rich-text";
import { tiptapToModel } from "./tiptap-doc";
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
  // The sections whose tab the event has had removed.
  leftOut?: BeoParts["leftOut"];
};

// A BEO built from a proposal has the proposal's schedule as its timeline until
// the event has a timeline of its own.
export function beoDocument({ template, stored, content, areaPhotos, values, timeline, leftOut = [] }: BeoDocumentInput): StructuredDocument {
  if (stored?.beo && !stored.beo.fromEvent) {
    const rows = beoTimelineRows(timeline);
    return { ...stored, values, beo: { ...stored.beo, ...(rows.length && { timeline: rows }), content: null, facts: content, areaPhotos: [], leftOut, restrictions: content.guestRestrictions } };
  }
  const base = stored ?? structuredDocumentSchema.parse({
    documentType: "beo", templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number,
  });
  const rows = beoTimelineRows(timeline, true);
  return {
    ...base,
    values,
    beo: {
      ...(base.beo ?? beoPartsSchema.parse({})),
      fromEvent: true,
      content,
      facts: null,
      areaPhotos,
      restrictions: content.guestRestrictions,
      timeline: rows.length ? rows : base.beo?.timeline ?? [],
      components: content.summary.components,
      transportation: transportationOf(content),
      leftOut,
    },
  };
}

// What a BEO's row keeps of its document: its own parts. What is filled in when
// it is read isn't kept, and neither is a price or a contact's phone or email.
export function ownBeoDocument(document: StructuredDocument): StructuredDocument {
  const beo = document.beo ?? beoPartsSchema.parse({});
  const own = beo.fromEvent
    ? { ...beo, timeline: beo.builtFrom ? beo.timeline : [], components: "", transportation: "", content: null, facts: null, areaPhotos: [], leftOut: [], restrictions: null }
    : { ...beo, content: null, facts: null, areaPhotos: [], leftOut: [], restrictions: null };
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
  "locked", "restrictions", "summary", "menu", "drinks", "staff", "timeline", "run_of_show", "layout", "setup", "cleanup", "pull_lists", "rental_division", "photos", "custom", "details", "notes", "page_break",
] as const;
export type BeoSectionKey = (typeof beoSectionKeys)[number];
// `details`: the section also has what the event and the BEO hold for it. Of the
// template's blocks of fields only the first one does; another has its fields alone.
export type BeoSectionEntry = { key: BeoSectionKey; block: TemplateBlock | null; details?: boolean };
// What the document's layout calls a section: its block's id, or what it is.
export const beoSectionId = ({ key, block }: Pick<BeoSectionEntry, "key" | "block">) => block?.id ?? key;
// A BEO in color (the template has colors) reads the guest restrictions at the top of
// its Food, and always has its Event Summary and its Drinks, with or without any.
export type BeoLookOption = { inColor?: boolean };

const pricedKeys = { catering_quote: "menu", drinks: "drinks", staffing: "staff", rentals: "setup", fees: null } as const;
function keyOfBlock(block: TemplateBlock): BeoSectionKey | null {
  switch (block.kind) {
    case "locked": case "custom": case "photos": case "page_break": return block.kind;
    case "fields": return block.fields.length ? "summary" : "timeline";
    case "priced": return pricedKeys[block.section];
    case "event": return block.part;
    case "breakdown":
    case "team":
    default: return null;
  }
}

// --- Sections a BEO can have ------------------------------------------------------

// What a BEO has for its Run of the Show and its Rental Division List, whether it
// shows its event's records as its own or not.
export type BeoOptional = Pick<BeoContent, "runOfShow" | "rentalDivision">;
export const optionalField = { run_of_show: "runOfShow", rental_division: "rentalDivision" } as const satisfies Record<BeoOptionalSection, keyof BeoOptional>;
export const isOptionalSection = (key: string): key is BeoOptionalSection => (beoOptionalSections as readonly string[]).includes(key);
export const beoOptional = (document: StructuredDocument): BeoOptional | null => document.beo?.content ?? document.beo?.facts ?? null;
export const beoSectionOn = (document: StructuredDocument, key: BeoOptionalSection) => Boolean(beoOptional(document)?.[optionalField[key]].enabled);
export function withBeoOptional(document: StructuredDocument, change: Partial<BeoOptional>): StructuredDocument {
  const beo = document.beo;
  if (!beo) return document;
  if (beo.content) return { ...document, beo: { ...beo, content: { ...beo.content, ...change } } };
  return beo.facts ? { ...document, beo: { ...beo, facts: { ...beo.facts, ...change } } } : document;
}
// The section put on the BEO, or taken off it with its rows kept until the save.
export const withBeoSection = (document: StructuredDocument, key: BeoOptionalSection, enabled: boolean): StructuredDocument => {
  const optional = beoOptional(document);
  return optional ? withBeoOptional(document, { [optionalField[key]]: { ...optional[optionalField[key]], enabled } }) : document;
};

// What a BEO made from a template starts with: the sections among the template's
// blocks, and the lines the template gives its Run of the Show.
export function startingOptional(blocks: readonly TemplateBlock[]): BeoOptional {
  const of = (part: BeoOptionalSection) => blocks.find((block): block is BlockOf<"event"> => block.kind === "event" && block.part === part);
  return {
    runOfShow: { enabled: Boolean(of("run_of_show")), rows: (of("run_of_show")?.rows ?? []).map((row) => ({ ...row, id: crypto.randomUUID() })) },
    rentalDivision: { enabled: Boolean(of("rental_division")), rows: [] },
  };
}

// Its tab was removed from the event. A copy kept on a device from before BEOs
// said so has no list.
const tabRemoved = (key: BeoSectionKey, document: StructuredDocument) =>
  ((document.beo?.leftOut ?? []) as readonly BeoSectionKey[]).includes(key);

// The BEO's sections in the order they print, the empty ones too: the template's
// blocks, and for a BEO that shows its event's records the parts no template
// block stands for, each after the section it belongs with. A section with
// something in it that the template leaves out still has its place.
export function beoSectionList(blocks: readonly TemplateBlock[], document: StructuredDocument, { inColor = false }: BeoLookOption = {}): BeoSectionEntry[] {
  const content = document.beo?.content ?? null;
  // A section the BEO doesn't have stays off, whatever its template holds.
  const kept = ({ key }: BeoSectionEntry) => ((inColor && key === "drinks") || !tabRemoved(key, document)) && (!isOptionalSection(key) || beoSectionOn(document, key));
  const main = blocks.find((block) => keyOfBlock(block) === "summary");
  const list = blocks.flatMap((block): BeoSectionEntry[] => {
    const key = keyOfBlock(block);
    return key ? [{ key, block, ...(block === main && { details: true }) }] : [];
  });
  // A template's fields can carry the timeline under them.
  const scheduled = blocks.some((block) => block.kind === "fields" && block.schedule);
  const has = (key: BeoSectionKey) => list.some((entry) => entry.key === key) || (key === "timeline" && scheduled);
  const addAfter = (key: BeoSectionKey, ...after: BeoSectionKey[]) => {
    if (has(key)) return;
    // A template with these as blocks of its own has the others after them.
    const at = blocks.some((block) => block.kind === "event") ? undefined : after.map((one) => list.map((entry) => entry.key).lastIndexOf(one)).find((index) => index >= 0);
    list.splice(at === undefined ? list.length : at + 1, 0, { key, block: null });
  };
  const addFilled = (...keys: BeoSectionKey[]) => { for (const key of keys) if (!beoSectionEmpty(key, document)) addAfter(key); };
  // The event's guest restrictions come first, under the header's own text.
  if (!beoSectionEmpty("restrictions", document)) {
    const at = list.findIndex((entry) => entry.key !== "locked");
    list.splice(at < 0 ? list.length : at, 0, { key: "restrictions", block: null });
  }
  if (!content) {
    addFilled("timeline", "custom");
    addAfter("run_of_show", "timeline", "staff");
    addAfter("rental_division", "setup", "staff");
    return list.filter(kept);
  }
  if (!has("summary")) list.splice(list.map((entry) => entry.key === "locked" || entry.key === "restrictions").lastIndexOf(true) + 1, 0, { key: "summary", block: null, details: true });
  addFilled("menu", "drinks", "staff", "timeline");
  addAfter("run_of_show", "timeline", "staff");
  addAfter("layout", "run_of_show");
  addAfter("setup", "layout");
  addAfter("cleanup", "setup");
  addAfter("pull_lists", "cleanup");
  addAfter("rental_division", "pull_lists");
  addFilled("photos", "custom");
  // What a BEO in color has no row for in its Event Summary; another has it there.
  if (inColor) addFilled("details");
  addAfter("notes");
  // Food or Drinks removed from the event stay off its BEO.
  return list.filter((entry) => kept(entry) && !(entry.key === "drinks" && !inColor && !document.beo?.builtFrom && content.drinks && !content.drinks.shown));
}

// --- What prints --------------------------------------------------------------------

// A section with nothing in it is left out of everything a BEO is read from: its
// page, the PDF, the printout, the Word file and the offline copy. Each reader's
// own document is asked, so what is hidden from someone reads as empty to them.
// The header, with the event's name and when it is, always prints.

type Values = Partial<Record<string, string>>;

// What people and the app write where there is nothing yet; it isn't content.
const placeholders = new Set(["", "not set", "none", "tbd", "n/a", "-", "–", "—"]);
export const hasContent = (...values: (string | null | undefined)[]) => values.some((value) =>
  (value ?? "").split(/\r?\n/).some((line) => !placeholders.has(line.trim().replace(/\s*\.$/, "").toLowerCase())));

// Under the event's name in the header: its date and time. No date yet, nothing.
export function beoWhen(document: StructuredDocument, values: Values = document.values): string {
  const summary = document.beo?.content?.summary;
  const time = summary && (displayTimeRange(summary.startTime, summary.endTime) || formatBusinessTime(summary.startTime));
  return [values.date ?? (summary ? formatBusinessDate(summary.date) : ""), values.time ?? time ?? ""].map((one) => one.trim()).filter(Boolean).join(" · ");
}
const inHeader = new Set(["eventTitle", "date", "time", "startTime", "endTime", "duration"]);
const headerDetails = new Set(["Date", "Event time"]);

// The Event summary beside what the header says already.
function summaryEmpty(document: StructuredDocument, fields: readonly string[], values: Values) {
  const { content = null, transportation = "", components = "" } = document.beo ?? {};
  if (hasContent(transportation, components, ...fields.filter((key) => !inHeader.has(key)).map((key) => values[key]))) return false;
  return !content || !(beoDetails(content).some((row) => !headerDetails.has(row.label) && hasContent(row.value))
    || beoContacts(content).some((one) => hasContent(one.name, one.phone, one.email)));
}

// The lines of a rich text with its fields filled in: a heading, or text of its own.
function richLines(content: RichDoc, values: Values) {
  return tiptapToModel(content).flatMap((block) => (block.kind === "paragraph" ? [block]
    : block.kind === "table" ? block.rows.flatMap((row) => row.cells.flatMap((one) => one.blocks)) : [])).map((line) => {
    const read = (fill: Values | null) => line.content.map((part) => (part.kind === "text" ? (fill ? fillTokens(part.text, fill) : part.text) : part.kind === "lineBreak" ? "\n" : "")).join("");
    const picture = line.content.some((part) => part.kind === "image");
    return { heading: Boolean(line.heading), typed: picture || Boolean(read(null).trim()), filled: picture || hasContent(read(values)) };
  });
}
// Locked text is its lines; the heading over lines that came to nothing isn't. A
// text the template has as a heading alone is that heading.
function lockedEmpty(block: BlockOf<"locked">, values: Values) {
  const lines = richLines(block.content, values);
  const body = lines.filter((line) => !line.heading && line.typed);
  return !attachedPictures(block.content).length && !(body.length ? body : lines).some((line) => line.filled);
}
// A custom section is its text; its title alone is a heading over nothing.
export const beoCustomEmpty = (section: Pick<CustomSection, "content">, values: Values = {}) =>
  !attachedPictures(section.content).length && !richLines(section.content, values).some((line) => line.filled);

// The menu groups' kitchen notes that print, by group: under the group's dishes,
// or the whole menu's (its group is "") when no dish has one.
export function beoKitchenNotes({ catering, beo }: StructuredDocument): { group: string; note: string }[] {
  const groups = catering.menuItems.length ? [...new Set(catering.menuItems.map((item) => item.group))] : [""];
  return groups.flatMap((group) => {
    const note = beo?.kitchenNotes[group]?.trim();
    return hasContent(note) ? [{ group, note: note! }] : [];
  });
}

// Whether a section has nothing in it. An area is its notes and pictures, and a
// checklist or pull list its lines: a name alone is a heading over nothing.
export function beoSectionEmpty(key: BeoSectionKey, document: StructuredDocument, values: Values = document.values): boolean {
  const beo = document.beo ?? beoPartsSchema.parse({});
  const content = beo.content;
  const event = content && !beo.builtFrom ? content : null;
  const note = (line: string) => beo.lineNotes[line];
  const courses = (list: BeoContent["foodSetup"]["courses"]) => list.some((course) => course.lines.some((line) => hasContent(line.name, line.notes)));
  const areas = (kind: BeoAreaKind, list: BeoContent["layout"]["areas"]) => {
    const groups: string[] = [ANNOTATED_GROUP, ...areaPhotoGroups[kind].map((one) => one.group)];
    return list.some((area) => hasContent(area.notes) || beo.areaPhotos.some((photo) => photo.areaId === area.id && groups.includes(photo.group)));
  };
  if (tabRemoved(key, document)) return true;
  switch (key) {
    // Not reviewed is something the kitchen has to read, so they always print.
    case "restrictions": return !beo.restrictions;
    case "summary": return summaryEmpty(document, [], values);
    case "menu": return event
      ? !event.foodSetup.leavesKitchenTime && !courses(event.foodSetup.courses.filter((course) => !isDrinkCourse(course.course)))
      : !document.catering.menuItems.some((item) => item.name.trim() && hasContent(item.name, note(beoLineKey.menu(item))))
        && !document.catering.customItems.some((item) => item.name.trim() && hasContent(item.name, item.details, note(beoLineKey.custom(item))))
        && !beoKitchenNotes(document).length;
    case "drinks": return event
      ? !(event.drinks
        ? hasContent(...event.drinks.packages.flatMap((pack) => [pack.name, ...pack.items.map((item) => item.name)]), ...event.drinks.others.map((item) => item.name))
        : courses(beoDrinkCourses(event)))
      : !document.drinks.some((pack) => hasContent(pack.name, ...pack.lines) || drinkLineKeys(pack).some((line) => hasContent(note(line))));
    case "staff": return event
      ? !hasContent(event.staff.productionLead, ...event.staff.assistantLeads) && !event.staff.shifts.length
      : !document.staffing.some((line) => hasContent(line.position, note(beoLineKey.staff(line))));
    case "timeline": return !beo.timeline.some((row) => hasContent(row.time, row.what, row.who));
    case "run_of_show": return !beoSectionOn(document, key) || !filledRunOfShow(beoOptional(document)!.runOfShow.rows).length;
    // Headings with no line under them are nothing yet.
    case "rental_division": return !beoSectionOn(document, key) || !filledRentals(beoOptional(document)!.rentalDivision.rows).some((row) => row.kind === "line");
    case "layout": return !content || (!areas("layout", content.layout.areas) && !hasContent(content.layout.loadInNotes, content.layout.parkingNotes));
    case "setup": return !(content && (hasContent(content.setupCleanup.setupDetails) || areas("setup", content.setupCleanup.areas)))
      && !document.rentals.some((line) => line.quantity > 0 && hasContent(line.item, line.details, note(beoLineKey.setup(line))));
    case "cleanup": return !content?.setupCleanup.cleanup.some((group) => group.items.some((item) => hasContent(item.label)));
    case "pull_lists": return !content?.pullLists.some((list) => list.lines.some((line) => hasContent(line.name)))
      && !content?.pullTables.some((table) => table.sections.some((part) => part.lines.some((line) => hasContent(line.name))));
    case "photos": return !document.photos.length;
    case "custom": return document.customSections.every((section) => beoCustomEmpty(section, values));
    case "notes": return !hasContent(content?.notes.additionalNotes);
    case "details": return !content || !hasContent(...beoMoreDetails(content).map((row) => row.value));
    case "locked": case "page_break": return false;
  }
}

// Whether one place in the list prints. The page header (locked text at the top
// of page 1) always does.
export function beoSectionPrints({ key, block, details }: BeoSectionEntry, document: StructuredDocument, values: Values = document.values, { inColor = false }: BeoLookOption = {}): boolean {
  if (inColor && (key === "drinks" || (key === "summary" && details))) return true;
  if (inColor && key === "menu" && !tabRemoved(key, document)) return foodPrints(document, values);
  if (block?.kind === "locked") return block.repeat || !lockedEmpty(block, values);
  if (block?.kind !== "fields") return !beoSectionEmpty(key, document, values);
  if (block.schedule && !beoSectionEmpty("timeline", document, values)) return true;
  return details ? !summaryEmpty(document, block.fields, values) : hasContent(...block.fields.map((field) => values[field]));
}

// Food in color: its dishes, and the guest restrictions over them. The time it is
// ready by is in the Event Summary.
const foodPrints = (document: StructuredDocument, values: Values) => {
  const event = document.beo?.content && !document.beo.builtFrom ? document.beo.content : null;
  return event ? event.foodSetup.courses.some((course) => !isDrinkCourse(course.course) && course.lines.some((line) => hasContent(line.name, line.notes)))
    : !beoSectionEmpty("menu", document, values);
};
// Whether the restrictions are in the Food section, not in one of their own.
export const restrictionsInFood = (blocks: readonly TemplateBlock[], document: StructuredDocument, values: Values = document.values) =>
  !tabRemoved("menu", document) && foodPrints(document, values) && beoSectionList(blocks, document, { inColor: true }).some((entry) => entry.key === "menu");
// A text whose fields all came to nothing: a booking manager nobody is yet.
export const onlyLabels = (content: RichDoc, values: Values) => {
  const texts = (node: Pick<RichNode, "text" | "content">): string[] => [node.text ?? "", ...(node.content ?? []).flatMap(texts)];
  const all = texts(content).flatMap(tokensIn);
  return all.length > 0 && !all.some((token) => fillTokens(`{${token}}`, values).trim());
};

// The sections that print, in their order: what every output is drawn from. A
// page break goes with the sections before it when none of them prints, so
// leaving them out leaves no empty page.
export function beoPrintedSections(blocks: readonly TemplateBlock[], document: StructuredDocument, values: Values = document.values): BeoSectionEntry[] {
  const printed: BeoSectionEntry[] = [];
  // Since the last page break: whether something printed, and whether something was left out.
  let some = false;
  let without = false;
  for (const entry of beoSectionList(blocks, document)) {
    if (entry.key === "page_break") {
      if (without && !some) continue;
      printed.push(entry);
      some = without = false;
    } else if (beoSectionPrints(entry, document, values)) {
      printed.push(entry);
      some ||= !(entry.block?.kind === "locked" && entry.block.repeat);
    } else without = true;
  }
  while (printed.at(-1)?.key === "page_break") printed.pop();
  return printed;
}

// --- In the editor's order ------------------------------------------------------------

// The editor's cards, in its own order: every section above, empty or not, and
// those that are always there to be filled in. Locked text and page breaks aren't
// among them. `prints` says whether the card is on the BEO as it stands, and
// `leftOut` names the template's blocks on a card that prints without them.
const editorOrder = [
  "restrictions", "summary", "menu", "drinks", "staff", "setup", "cleanup", "timeline", "run_of_show", "layout", "pull_lists", "rental_division", "photos", "custom", "notes",
] as const satisfies readonly BeoSectionKey[];
export type BeoEditorKey = (typeof editorOrder)[number];
export type BeoEditorSection = { key: BeoEditorKey; blocks: TemplateBlock[]; prints: boolean; leftOut: string[] };
export function beoEditorSections(blocks: readonly TemplateBlock[], document: StructuredDocument, values: Values = document.values, look: BeoLookOption = {}): BeoEditorSection[] {
  const list = beoSectionList(blocks, document, look);
  const always: BeoEditorKey[] = ["summary", "timeline", "custom"];
  return editorOrder.flatMap((key) => {
    const entries = list.filter((entry) => entry.key === key);
    if (!entries.length && !always.includes(key)) return [];
    // The timeline can be under the template's fields.
    const prints = key === "timeline" ? !beoSectionEmpty(key, document, values) : entries.some((entry) => beoSectionPrints(entry, document, values, look));
    return [{
      key, prints,
      blocks: entries.flatMap((entry) => (entry.block ? [entry.block] : [])),
      leftOut: prints ? entries.flatMap((entry) => (entry.block && !beoSectionPrints(entry, document, values, look) ? [blockTitle(entry.block)] : [])) : [],
    }];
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
  const { timeline, content, facts, areaPhotos, leftOut, restrictions } = latest.beo;
  const next = { ...document, values: latest.values, beo: { ...document.beo, timeline, content, facts, areaPhotos, leftOut, restrictions } };
  const own = document.beo.content && content ? withOwnText(next, beoOwnText(document.beo.content)) : next;
  const optional = beoOptional(document);
  return optional ? withBeoOptional(own, { runOfShow: optional.runOfShow, rentalDivision: optional.rentalDivision }) : own;
}
