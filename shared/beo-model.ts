import {
  ANNOTATED_GROUP, areaPhotoGroups, beoDrinkCourses, beoDrinkItemLine, displayTimeRange, filledRentals, filledRunOfShow, inRunOrder, isDrinkCourse, NOT_DECIDED, rentalDecided, rentalProviderLabels, rentalProviders, staffLine, TIME_TO_BE_SET, type BeoArea, type BeoContact, type BeoContent,
} from "./beo";
import type { BeoSectionKey } from "./beo-document";
import { cell, paragraph, text, type DocBlock, type DocCell, type DocImage, type DocInline, type DocParagraph } from "./doc-model";
import { confirmedText, restrictionState, restrictionText, type GuestRestrictions } from "./guest-restrictions";
import { columnIcons, tagIcon, type TagTone } from "./restriction-icons";
import type { BeoAreaPhoto } from "./structured-document";
import { formatPhone } from "./phone";
import { piecesText, type LinePieces } from "./pieces";
import { formatBusinessDate, formatBusinessTime } from "./time";

// The parts of a BEO that show its event's records (shared/beo-document.ts),
// as blocks of the document model.

export type BeoDrawing = {
  // A sub-heading, and a table in the document's style.
  sub: (title: string) => DocBlock;
  // A row of kind "category" is one cell across it; `spans`: how many columns each cell takes.
  table: (head: string[], rows: { cells: string[]; kind?: "category"; key?: string; spans?: number[] }[], widths?: number[]) => DocBlock;
  photo: (photo: BeoAreaPhoto) => DocImage | undefined;
  // The width of the text, in points.
  width: number;
  // What the template's own fields already print, by field.
  fields: ReadonlyMap<string, string>;
};

const PX_PER_PT = 4 / 3;
const PHOTOS_PER_ROW = 3;
const t = (time: string | null | undefined) => (time ? formatBusinessTime(time) : "");
const bullet = (content: string | DocInline[]) => paragraph(content, { list: { type: "bullet", level: 0 } });
const lines = (value: string): DocParagraph[] => value.split(/\r?\n/).map((line) => paragraph(line));
const box = (ticked: boolean) => (ticked ? "[x]" : "[ ]");
type FoodAmount = { quantity: number | null; tbd: boolean; pieces?: LinePieces | null };
const quantity = (line: FoodAmount) => (line.pieces ? piecesText(line.pieces) : line.tbd || line.quantity === null ? "TBD" : String(line.quantity));

// "Synthetic crab cakes × 120 - no garlic, *GF, **nuts allergy": the marks as the team writes them.
export const beoFoodLine = (line: FoodAmount & { name: string; notes: string; dietaryTags: string[]; allergens: string[] }) => {
  const marks = [line.notes, ...line.dietaryTags.map((tag) => `*${tag}`), ...line.allergens.map((allergen) => `**${allergen} allergy`)].filter(Boolean).join(", ");
  return `${line.name} × ${quantity(line)}${marks ? ` - ${marks}` : ""}`;
};
export const beoContactLine = (contact: BeoContact) =>
  [`${contact.name} (${contact.role})`, formatPhone(contact.phone), contact.email].filter(Boolean).join(" · ");
export const beoContacts = (content: BeoContent) =>
  [...(content.event.pointOfContact ? [content.event.pointOfContact] : []), ...content.event.clientContacts, ...content.event.venueContacts]
    .filter((one, index, all) => all.findIndex((other) => other.name === one.name && other.role === one.role && other.phone === one.phone && other.email === one.email) === index);

// The Event summary beyond the template's own fields, as label and value; what
// the team still has to settle reads TBD.
export function beoDetails(content: BeoContent, fields: ReadonlyMap<string, string> = new Map()): { label: string; value: string }[] {
  const { event, summary } = content;
  const timed = fields.has("time") || (fields.has("startTime") && fields.has("endTime"));
  const rows: [string, string, boolean?][] = [
    ["Client name", event.client, fields.get("clientName") === event.client],
    ["Date", formatBusinessDate(summary.date), fields.has("date")],
    ["# of Guests", summary.guestCount === null ? "TBD" : String(summary.guestCount), fields.has("guestCount")],
    ["Venue", event.venue, fields.get("location") === event.venue],
    ["Address", event.address, fields.get("location") === event.address],
    ["Event type", [summary.eventType, summary.serviceType, summary.foodServiceStyle].filter(Boolean).join(" · ")],
    ["Set up", displayTimeRange(summary.setupStart, summary.setupEnd) || "TBD"],
    ["Event time", `${t(summary.startTime)}${summary.endTime ? `–${t(summary.endTime)}` : ""}`, timed],
    ["Breakdown", displayTimeRange(summary.breakdownStart, summary.breakdownEnd) || "TBD"],
    ["Crew arrives", t(summary.arrivalTime) || "TBD"],
    ["Servings", summary.servings === null ? "" : String(summary.servings)],
    ["Dress code", summary.dressCode],
    ["Salesperson", summary.salesperson ?? "", fields.has("salesperson")],
  ];
  return rows.flatMap(([label, value, printed]) => (printed || !value ? [] : [{ label, value }]));
}

// What a BEO in color has no row for in its Event Summary: how the crew comes and
// dresses, and whoever else may be called. The client is in the summary.
export function beoMoreDetails({ event, summary, setupCleanup }: BeoContent): { key: string; label: string; value: string }[] {
  const contacts = (kind: string, label: string, list: BeoContact[]) => list.filter((one) => one.name !== event.pointOfContact?.name)
    .map((contact, index) => ({ key: `${kind}-${index}`, label, value: beoContactLine(contact) }));
  return [
    { key: "crew", label: "Crew Arrives", value: summary.arrivalTime ? formatBusinessTime(summary.arrivalTime) : "" },
    { key: "servings", label: "Servings", value: summary.servings === null ? "" : summary.servings.toLocaleString("en-US") },
    { key: "dress", label: "Dress Code", value: summary.dressCode },
    // Without vehicles the notes are the summary's Transportation.
    { key: "transportation", label: "Transportation", value: summary.transportation.length ? setupCleanup.transportationNotes : "" },
    ...contacts("client", "Client Contact", event.clientContacts), ...contacts("venue", "Venue Contact", event.venueContacts),
  ].filter((row) => row.value.trim());
}

export function beoContentBlocks(key: BeoSectionKey, content: BeoContent, areaPhotos: readonly BeoAreaPhoto[], draw: BeoDrawing): DocBlock[] {
  switch (key) {
    case "summary": {
      const contacts = beoContacts(content);
      return [
        ...beoDetails(content, draw.fields).map(({ label, value }) => paragraph([text(`${label}: `, { bold: true }), text(value)], { list: { type: "arrow", level: 0 } })),
        ...(contacts.length ? [draw.sub("Contacts"), ...contacts.map((contact) => bullet(beoContactLine(contact)))] : []),
      ];
    }
    case "menu": {
      const courses = content.foodSetup.courses.filter((course) => !isDrinkCourse(course.course));
      return [
        ...(content.foodSetup.leavesKitchenTime ? [paragraph(`Food leaves the kitchen at ${t(content.foodSetup.leavesKitchenTime)}.`)] : []),
        ...foodCourses(courses, draw),
      ];
    }
    case "drinks":
      return content.drinks
        ? [
            ...content.drinks.packages.flatMap((pack) => [draw.sub(pack.name), ...pack.items.map((item) => bullet(beoDrinkItemLine(item)))]),
            ...(content.drinks.others.length ? [draw.sub("Other drinks"), ...content.drinks.others.map((item) => bullet(beoDrinkItemLine(item)))] : []),
          ]
        : foodCourses(beoDrinkCourses(content), draw);
    case "staff": return [
      paragraph([
        text("Captain: ", { bold: true }), text(content.staff.productionLead ?? "OPEN"),
        ...(content.staff.assistantLeads.length ? [text(" · Assistants: ", { bold: true }), text(content.staff.assistantLeads.join(", "))] : []),
      ]),
      ...content.staff.shifts.flatMap((shift) => [
        draw.sub(`${shift.kindLabel} · ${formatBusinessDate(shift.date)} ${displayTimeRange(shift.startTime, shift.endTime)}`),
        ...(shift.activities ? lines(shift.activities) : []),
        ...shift.slots.map((slot) => bullet(staffLine(slot))),
      ]),
    ];
    case "run_of_show": return [
      draw.table(["Time", "Cue", "Owner", "Notes"], runOfShowLines(content.runOfShow.rows).map((line) => (line.kind === "heading" ? { cells: [line.words], kind: "category", key: line.key } : { cells: line.cells, key: line.key })), [1, 3, 1.5, 2]),
    ];
    case "rental_division": return [
      draw.table(["Item", "Qty", ...rentalProviders.map((one) => rentalProviderLabels[one]), "Notes"], rentalDivisionLines(content.rentalDivision.rows).map((line) => (line.kind === "heading" ? { cells: [line.words], kind: "category", key: line.key }
        : line.marks ? { cells: [line.item, line.quantity, ...line.marks.map(box), line.notes], key: line.key }
          : { cells: [line.item, line.quantity, NOT_DECIDED, line.notes], spans: [1, 1, line.columns, 1], key: line.key })), [3, 1, 1.2, 1, 1, 2.4]),
    ];
    case "layout": return [
      ...content.layout.areas.flatMap((area) => areaBlocks(area, areaPhotos, [ANNOTATED_GROUP, ...areaPhotoGroups.layout.map((group) => group.group)], draw)),
      ...(content.layout.loadInNotes ? lines(`Load-in: ${content.layout.loadInNotes}`) : []),
      ...(content.layout.parkingNotes ? lines(`Parking: ${content.layout.parkingNotes}`) : []),
    ];
    case "setup": return [
      ...(content.setupCleanup.setupDetails ? lines(content.setupCleanup.setupDetails) : []),
      ...content.setupCleanup.areas.flatMap((area) => areaBlocks(area, areaPhotos, areaPhotoGroups.setup.map((group) => group.group), draw)),
    ];
    case "cleanup": return content.setupCleanup.cleanup.flatMap((group) => [
      draw.sub(group.section),
      ...group.items.map((item) => paragraph(`${box(item.checkedAt !== null)} ${item.label}`)),
    ]);
    case "pull_lists": return content.pullLists.flatMap((list) => [
      draw.sub(list.location),
      draw.table(["Left", "Arrived", "Qty", "Item", "Unload"], list.lines.map((line) => ({ cells: [box(line.left), box(false), quantity(line), line.name, line.unload] })), [1, 1, 1, 4, 2]),
    ]);
    case "notes": return content.notes.additionalNotes ? lines(content.notes.additionalNotes) : [];
    case "custom":
    case "details":
    case "locked":
    case "page_break":
    case "photos":
    case "restrictions":
    case "timeline":
    default: return [];
  }
}

// --- The rows of Run of the Show and Rental Division List -----------------------------

type HeadingLine = { kind: "heading"; key: string; words: string };
// In their order; the ones without a time after the others, under words that say so.
export function runOfShowLines(rows: BeoContent["runOfShow"]["rows"]): (HeadingLine | { kind: "line"; key: string; cells: [time: string, cue: string, owner: string, notes: string] })[] {
  const { timed, later } = inRunOrder(filledRunOfShow(rows));
  // A copy saved before lines had ids: by their place.
  const line = (row: (typeof rows)[number]) => ({ kind: "line" as const, key: `show:${row.id || rows.indexOf(row)}`, cells: [t(row.time), row.cue, row.owner, row.notes] as [string, string, string, string] });
  return [...timed.map(line), ...(later.length ? [{ kind: "heading" as const, key: "show:later", words: TIME_TO_BE_SET }, ...later.map(line)] : [])];
}
// `marks`: whether the company, the client and the venue bring it; null when nobody is set to.
export function rentalDivisionLines(rows: BeoContent["rentalDivision"]["rows"]): (HeadingLine | { kind: "line"; key: string; item: string; quantity: string; marks: boolean[] | null; columns: number; notes: string })[] {
  return filledRentals(rows).map((row) => (row.kind === "heading" ? { kind: "heading", key: `rental:${row.id}`, words: row.item }
    : { kind: "line", key: `rental:${row.id}`, item: row.item, quantity: row.quantity, marks: rentalDecided(row) ? rentalProviders.map((one) => row[one]) : null, columns: rentalProviders.length, notes: row.notes }));
}

const foodCourses = (courses: BeoContent["foodSetup"]["courses"], draw: BeoDrawing): DocBlock[] =>
  courses.flatMap((course) => [draw.sub(course.course), ...course.lines.map((line) => bullet(beoFoodLine(line)))]);

// The guest restrictions block, as GuestRestrictionsBlock shows it on screen: two
// columns of tags with the kitchen's line under both, or the state it is in. The
// outlines are as dark as the words, so it reads in black and white.
const toneColors: Record<TagTone, { color: string; fill: string }> = {
  allergy: { color: "7a4708", fill: "fdecc8" }, dietary: { color: "1f5a36", fill: "e0f3e5" },
};
const NOT_REVIEWED = "92400e";
const PANEL = "fffbeb";
const TAG_SIZE = 12;
export function restrictionBlocks(value: GuestRestrictions, size = TAG_SIZE): DocBlock[] {
  const state = restrictionState(value);
  const detail = value.detail ? [paragraph(value.detail)] : [];
  if (state === "restrictions") {
    const column = (tone: TagTone, title: string, labels: string[]) => cell([
      paragraph([{ kind: "tag", text: title.toUpperCase(), icon: columnIcons[tone], color: toneColors[tone].color, size: Math.min(10, size) }]),
      paragraph(labels.length
        ? labels.flatMap((label, index): DocInline[] => [...(index ? [text("  ")] : []), { kind: "tag", text: label, icon: tagIcon(tone, label), size, ...toneColors[tone], ...(tone === "allergy" && { warns: true }) }])
        : restrictionText.none),
    ]);
    return [{
      kind: "table", borders: false, frame: { color: toneColors.allergy.color, fill: PANEL },
      rows: [
        { cells: [column("allergy", restrictionText.allergies, value.allergies), column("dietary", restrictionText.dietary, value.dietary)] },
        ...(detail.length ? [{ cells: [cell(detail, { colSpan: 2 })] }] : []),
      ],
    }];
  }
  const none = state === "none_reported";
  const line = none ? value.noneReported && confirmedText(value.noneReported) : restrictionText.notReviewedDetail;
  return [{
    kind: "table", borders: false,
    frame: none ? toneColors.dietary : { color: NOT_REVIEWED, fill: PANEL, dashed: true },
    rows: [{ cells: [cell([
      paragraph([{ kind: "tag", text: none ? restrictionText.noneReported : restrictionText.notReviewed, icon: none ? "circle-check" : "info", color: none ? toneColors.dietary.color : NOT_REVIEWED, size }]),
      ...(line ? [paragraph(line)] : []),
      ...detail,
    ])] }],
  }];
}

// An area: its name, notes and pictures, three to a row.
function areaBlocks(area: BeoArea, photos: readonly BeoAreaPhoto[], groups: readonly string[], draw: BeoDrawing): DocBlock[] {
  const shown = groups.flatMap((group) => photos.filter((photo) => photo.areaId === area.id && photo.group === group))
    .flatMap((photo) => { const image = draw.photo(photo); return image ? [{ photo, image }] : []; });
  const perRow = Math.min(PHOTOS_PER_ROW, Math.max(1, shown.length));
  const widest = (draw.width / perRow - 8) * PX_PER_PT;
  const rows: { cells: DocCell[] }[] = [];
  for (let at = 0; at < shown.length; at += perRow) {
    const cells = shown.slice(at, at + perRow).map(({ photo, image }): DocCell => {
      const scale = Math.min(1, widest / image.width, 480 / image.height);
      return { blocks: [
        paragraph([{ ...image, width: Math.round(image.width * scale), height: Math.round(image.height * scale), alt: photo.caption || area.name }], { align: "center" }),
        ...(photo.caption ? [paragraph([text(photo.caption, { italic: true, size: 9 })], { align: "center" })] : []),
      ] };
    });
    while (cells.length < perRow) cells.push(cell(""));
    rows.push({ cells });
  }
  return [draw.sub(area.name), ...(area.notes ? lines(area.notes) : []), ...(rows.length ? [{ kind: "table", borders: false, rows } as const] : [])];
}
