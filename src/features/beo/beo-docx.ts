import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import {
  ANNOTATED_GROUP,
  areaPhotoGroups,
  beoPartLabels,
  beoDrinkCourses,
  beoDrinkItemLine,
  shownBeoParts,
  beoStatusLabels,
  displayTimeRange,
  isDrinkCourse,
  staffLine,
  type BeoPart,
  type BeoView,
} from "../../../shared/beo";
import { heading, paragraph, table, text, type DocBlock, type DocImage, type DocModel, type DocParagraph } from "../documents/export/doc-model";
import { box, contactLine, marks, qty } from "./beo-print-text";

// The BEO as a Word document, from the same data and in the same parts
// and order as the print view: summary, menu, drinks, staff, schedule,
// layout, setup/decor, pull lists, photos and notes.

// Photos by area id, then attachment group.
export type BeoPhotos = Record<string, Record<string, DocImage[]>>;
export type BeoCompany = { name: string; salesContact?: string; website?: string; logo?: DocImage | null };

const t = (time: string | null | undefined) => (time ? formatBusinessTime(time) : "");
const list = (items: string[], empty?: string): DocParagraph[] =>
  items.length ? items.map((item) => paragraph(item, { list: { type: "bullet", level: 0 } })) : empty ? [paragraph(empty)] : [];
const numbered = (items: string[]): DocParagraph[] => items.map((item) => paragraph(item, { list: { type: "number", level: 0 } }));
const images = (found: DocImage[]) => found.map((image) => paragraph([image]));
const photosOf = (photos: BeoPhotos, areaId: string, groups: readonly string[]) =>
  groups.flatMap((group) => photos[areaId]?.[group] ?? []);

export function beoDocModel(view: BeoView, options: { printedAt: string; company: BeoCompany; photos?: BeoPhotos }): DocModel {
  const { content, status } = view;
  const photos = options.photos ?? {};
  const hidden = content.event.contactHidden;
  const summary = content.summary;
  const courses = content.foodSetup.courses.filter((course) => !isDrinkCourse(course.course));
  const drinks = beoDrinkCourses(content);
  const transportation = (summary.transportation ?? []).join(" & ") || content.setupCleanup.transportationNotes;
  const courseBlocks = (found: typeof courses, empty: string): DocBlock[] =>
    found.length
      ? found.flatMap((course) => [
          heading(course.course, 3),
          ...numbered(course.lines.map((line) =>
            `${line.name}${!line.tbd && line.quantity !== null ? ` × ${line.quantity}` : ""}${marks(line) ? ` - ${marks(line)}` : ""}`)),
        ])
      : [paragraph(empty)];
  const entries = content.timeline.flatMap((day) => day.entries.map((entry) => ({ ...entry, date: day.date, isEventDay: day.isEventDay })));
  const contacts = [
    ...(content.event.pointOfContact ? [content.event.pointOfContact] : []),
    ...content.event.clientContacts,
    ...content.event.venueContacts,
  ];

  const sections: Record<Exclude<BeoPart, "header">, DocBlock[]> = {
    summary: [
      table([
        ["Client Name", content.event.client || "—"],
        ["Date", formatBusinessDate(summary.date)],
        ["Address", [content.event.venue, content.event.address].filter(Boolean).join(" · ") || "—"],
        ["# of Guests", String(summary.guestCount ?? "TBD")],
        ["Event Type", [summary.eventType, summary.serviceType, summary.foodServiceStyle].filter(Boolean).join(" · ") || "—"],
        ["Components", summary.components || "—"],
        ["Transportation", transportation || "—"],
        ["Crew arrives", t(summary.arrivalTime) || "TBD"],
        ["Dress code", summary.dressCode || "—"],
      ].map(([label, value]) => [{ blocks: [paragraph([text(label, { bold: true })])] }, value]), { borders: false }),
      heading("Duration", 3),
      paragraph([text(displayTimeRange(summary.setupStart ?? null, summary.setupEnd ?? null) || "TBD", { bold: true }), text(" Set Up")]),
      paragraph([text(`${t(summary.startTime)}${summary.endTime ? `–${t(summary.endTime)}` : ""}`, { bold: true }), text(" Event")]),
      paragraph([text(displayTimeRange(summary.breakdownStart ?? null, summary.breakdownEnd ?? null) || "TBD", { bold: true }), text(" Breakdown")]),
      ...(contacts.length
        ? [
            heading("Contacts", 3),
            ...list(contacts.map((contact) => contactLine(contact, hidden))),
            ...(hidden ? [paragraph("Your role can't see phone numbers and emails.")] : []),
          ]
        : []),
    ],
    menu: [
      ...(content.foodSetup.leavesKitchenTime ? [paragraph(`Food leaves the kitchen at ${t(content.foodSetup.leavesKitchenTime)}.`)] : []),
      ...courseBlocks(courses, "No dishes yet."),
    ],
    // The Drinks card's packages and their items, once it is in use.
    drinks: content.drinks
      ? [
          ...content.drinks.packages.flatMap((pack) => [heading(pack.name, 3), ...numbered(pack.items.map(beoDrinkItemLine))]),
          ...(content.drinks.others.length ? [heading("Other drinks", 3), ...numbered(content.drinks.others.map(beoDrinkItemLine))] : []),
        ]
      : courseBlocks(drinks, "No drinks yet."),
    staff: [
      paragraph(`Captain: ${content.staff.productionLead ?? "OPEN"}${content.staff.assistantLeads.length ? ` · Assistants: ${content.staff.assistantLeads.join(", ")}` : ""}`),
      ...content.staff.shifts.flatMap((shift) => [
        heading(`${shift.kindLabel} · ${formatBusinessDate(shift.date)} ${t(shift.startTime)}–${t(shift.endTime)}`, 3),
        ...(shift.activities ? [paragraph(shift.activities)] : []),
        ...shift.slots.map((slot) => paragraph(staffLine(slot))),
      ]),
    ],
    schedule: [
      heading("Schedule (list)", 3),
      ...content.timeline.flatMap((day) => [
        ...day.shifts.map((shift) => paragraph(`${!day.isEventDay ? `${formatBusinessDate(day.date)} ` : ""}${t(shift.startTime)}–${t(shift.endTime)} ${shift.kindLabel}${shift.activities ? `: ${shift.activities}` : ""}`)),
        ...day.entries.map((entry) => paragraph(`${!day.isEventDay ? `${formatBusinessDate(day.date)} ` : ""}${t(entry.startTime)}${entry.endTime ? `–${t(entry.endTime)}` : ""} ${entry.activity}`)),
      ]),
      heading("Schedule (table)", 3),
      table([
        ["TIME", "EVENT", "DETAILS"],
        ...entries.map((entry) => [
          `${!entry.isEventDay ? `${formatBusinessDate(entry.date)} ` : ""}${t(entry.startTime)}${entry.endTime ? `–${t(entry.endTime)}` : ""}`,
          entry.activity,
          [entry.who, entry.where].filter(Boolean).join(" · "),
        ]),
      ], { header: true }),
      ...(content.runOfShow.enabled && content.runOfShow.rows.length
        ? [heading("Run of show", 3), table([["Time", "Cue", "Owner", "Notes"], ...content.runOfShow.rows.map((row) => [t(row.time), row.cue, row.owner, row.notes])], { header: true })]
        : []),
    ],
    layout: [
      ...content.layout.areas.flatMap((area) => [
        heading(area.name, 3),
        ...(area.notes ? [paragraph(area.notes)] : []),
        ...images(photosOf(photos, area.id, [ANNOTATED_GROUP])),
      ]),
      ...(content.layout.loadInNotes ? [paragraph(`Load-in: ${content.layout.loadInNotes}`)] : []),
      ...(content.layout.parkingNotes ? [paragraph(`Parking: ${content.layout.parkingNotes}`)] : []),
    ],
    setup_decor: [
      ...(content.setupCleanup.setupDetails ? [paragraph(content.setupCleanup.setupDetails)] : []),
      ...(content.setupCleanup.areas.length
        ? [table([
            ["Item", "Photo"],
            ...content.setupCleanup.areas.map((area) => [
              { blocks: [paragraph([text(area.name, { bold: true })]), ...(area.notes ? [paragraph(area.notes)] : [])] },
              { blocks: images(photosOf(photos, area.id, areaPhotoGroups.setup.map((group) => group.group))) },
            ]),
          ], { header: true })]
        : []),
      ...content.setupCleanup.cleanup.flatMap((group) => [heading(group.section, 3), ...group.items.map((item) => paragraph(`☐ ${item.label}`))]),
    ],
    pull_lists: (content.pullLists ?? []).length
      ? (content.pullLists ?? []).flatMap((pull) => [
          heading(`Inventory - ${pull.location}`, 3),
          table([
            ["Left", "Arrived", "Qty", "Item", "Unload"],
            ...pull.lines.map((line) => [box(line.left), box(false), String(qty(line.quantity, line.tbd)), line.name, line.unload]),
          ], { header: true }),
        ])
      : [paragraph("No pull list yet.")],
    photos: content.layout.areas.length
      ? content.layout.areas.flatMap((area) => [heading(area.name, 3), ...images(photosOf(photos, area.id, areaPhotoGroups.layout.map((group) => group.group)))])
      : [paragraph("No photos yet.")],
    notes: [paragraph(content.notes.additionalNotes || "None.")],
  };

  const company = options.company;
  return {
    header: [
      paragraph([...(company.logo ? [company.logo, text("  ")] : []), text(company.name, { bold: true })]),
      ...[company.salesContact, company.website].filter((line): line is string => !!line).map((line) => paragraph(line)),
    ],
    // The company header on page 1 only, as in the print view.
    headerFirstPageOnly: true,
    footer: [paragraph(`BEO status: ${status ? beoStatusLabels[status] : "Not generated (preview)"} · Printed at ${options.printedAt}`, { align: "center" })],
    body: [
      heading(`BEO ${content.event.title}`, 1),
      ...(content.header.eventDate ? [paragraph(formatBusinessDate(content.header.eventDate))] : []),
      ...shownBeoParts(content).filter((part): part is Exclude<BeoPart, "header"> => part !== "header").flatMap((part) => [
        heading(beoPartLabels[part].toUpperCase(), 2),
        ...sections[part],
      ]),
    ],
  };
}
