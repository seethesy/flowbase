import { z } from "zod";
import { localTime } from "./core-records";
import { packageServingsSchema } from "./drinks";
import { guestRestrictionsSchema, restrictionsLine, restrictionState, restrictionText, type GuestRestrictions } from "./guest-restrictions";
import { linePiecesSchema, piecesText } from "./pieces";
import { pullListKeySchema } from "./pull-list";
import { id, text, timestamp } from "./schema-primitives";
import { cleanupSectionSchema } from "./settings";
import { formatBusinessTime } from "./time";

// The Banquet Event Order (F-15): the one document the whole
// team works from on an event. It is assembled live from the event's own records
// (details, kitchen menu, staff roster, timeline, pull list), so it never holds a
// second copy of them. The BEO row only stores the free-text parts nothing else
// owns yet and a snapshot to compare against. An event has one BEO, always
// current: whoever may edit it saves straight to it.
//
// A BEO never carries a price, cost or payment: no section has such a field,
// and the data object is what the tests check.

// The ten sections, in the order they print.
export const beoSections = [
  "header",
  "event",
  "summary",
  "food_setup",
  "staff",
  "timeline",
  "equipment",
  "layout",
  "setup_cleanup",
  "notes",
] as const;
export const beoSectionSchema = z.enum(beoSections);
export type BeoSection = z.infer<typeof beoSectionSchema>;
export const beoSectionLabels: Record<BeoSection, string> = {
  header: "Banquet event order",
  event: "Event, client and venue",
  summary: "Event summary",
  food_setup: "Food setup",
  staff: "Staff roster",
  timeline: "Timeline",
  equipment: "Kitchen and decor equipment",
  layout: "Venue layout",
  setup_cleanup: "Setup details and cleanup checklist",
  notes: "Additional notes",
};

// The text and times a BEO keeps for itself, written with the BEO editor's Save.
// The cleanup checklist, setup areas and layouts have their own routes below.
export const beoOwnTextSchema = z.object({
  // Room for a whole imported BEO's notes.
  setupDetails: text(20_000),
  transportationNotes: text(5000),
  additionalNotes: text(20_000),
  // The Set Up and Breakdown times around the event's own times.
  setupStart: localTime.nullable(),
  setupEnd: localTime.nullable(),
  breakdownStart: localTime.nullable(),
  breakdownEnd: localTime.nullable(),
});
export type BeoOwnText = z.infer<typeof beoOwnTextSchema>;

// --- Sections a BEO can have ---------------------------------------------

// Run of the Show and Rental Division List: on a BEO once its template or someone
// in the editor puts them there, written with the editor's Save. A section that is
// off keeps its rows until the BEO is saved.
export const beoOptionalSections = ["run_of_show", "rental_division"] as const;
export type BeoOptionalSection = (typeof beoOptionalSections)[number];
export const RUN_OF_SHOW_MAX = 200;
export const RENTAL_DIVISION_MAX = 500;

// A line of the Run of the Show: when, what happens, who owns it, and notes. One
// without a time prints after the others, under "Time to Be Set".
export const runOfShowRowSchema = z.object({
  // Empty on a copy saved before lines had them.
  id: z.string().max(100).default(""),
  time: localTime.nullable().default(null),
  cue: text(300).default(""),
  owner: text(200).default(""),
  notes: text(1000).default(""),
});
export type RunOfShowRow = z.infer<typeof runOfShowRowSchema>;
export const TIME_TO_BE_SET = "Time to Be Set";
export const inRunOrder = <Row extends Pick<RunOfShowRow, "time">>(rows: readonly Row[]) =>
  ({ timed: rows.filter((row) => row.time), later: rows.filter((row) => !row.time) });

// Who brings what: an item's line, or a heading over the lines after it.
export const rentalProviders = ["company", "client", "venue"] as const;
export type RentalProvider = (typeof rentalProviders)[number];
export const rentalProviderLabels: Record<RentalProvider, string> = { company: "Company", client: "Client", venue: "Venue" };
export const NOT_DECIDED = "Not Decided";
export const rentalLineSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.literal("line"),
  item: text(300).default(""),
  quantity: text(60).default(""),
  company: z.boolean().default(false),
  client: z.boolean().default(false),
  venue: z.boolean().default(false),
  notes: text(1000).default(""),
  // The pull list line it was filled from.
  pullLineId: id.nullable().default(null),
});
export type RentalLine = z.infer<typeof rentalLineSchema>;
export const rentalDivisionRowSchema = z.discriminatedUnion("kind", [
  rentalLineSchema,
  z.object({ id: z.string().min(1).max(100), kind: z.literal("heading"), item: text(300).default("") }),
]);
export type RentalDivisionRow = z.infer<typeof rentalDivisionRowSchema>;
export const rentalDecided = (line: Pick<RentalLine, RentalProvider>) => rentalProviders.some((one) => line[one]);
// Their rows with something typed in them: what is saved and printed.
export const filledRunOfShow = (rows: readonly RunOfShowRow[]) => rows.filter((row) => row.time || [row.cue, row.owner, row.notes].some((value) => value.trim()));
export const filledRentals = (rows: readonly RentalDivisionRow[]) =>
  rows.filter((row) => (row.kind === "heading" ? [row.item] : [row.item, row.quantity, row.notes]).some((value) => value.trim()));

// The list with the event's rentals added at its end, each once: a line that was
// added before is known by its pull list line, and one typed by hand by its name.
export function addFromPullList(rows: readonly RentalDivisionRow[], pullTables: BeoContent["pullTables"]): RentalDivisionRow[] {
  const name = (value: string) => value.trim().toLowerCase();
  const lines = rows.filter((row) => row.kind === "line");
  const added = new Set(lines.map((row) => row.pullLineId));
  const typed = new Set(lines.filter((row) => !row.pullLineId).map((row) => name(row.item)));
  const rentals = pullTables.filter(({ list }) => list === "rental").flatMap(({ sections }) => sections.flatMap((section) => section.lines));
  return [...rows, ...rentals.filter((line) => !added.has(line.id) && !typed.has(name(line.name))).map((line): RentalLine => ({
    id: crypto.randomUUID(), kind: "line", item: line.name.slice(0, 300), quantity: line.quantity === null ? "" : String(line.quantity),
    company: true, client: false, venue: false, notes: "", pullLineId: line.id,
  }))].slice(0, RENTAL_DIVISION_MAX);
}

// --- Setup and layout areas (147) -------------------------------------

// A setup area holds notes and reference/actual photos; a layout area holds notes,
// images and an optional annotation. Photos are attachments on the area
// (record type beo_area) in these groups.
export const beoAreaKinds = ["setup", "layout"] as const;
export const beoAreaKindSchema = z.enum(beoAreaKinds);
export type BeoAreaKind = z.infer<typeof beoAreaKindSchema>;
export const areaPhotoGroups = {
  setup: [
    { group: "reference", label: "Reference photos (how it should look)" },
    { group: "actual", label: "Actual photos (taken on the day)" },
  ],
  layout: [{ group: "image", label: "Floor plan, aerial photo or sketch" }],
} as const;
// The PNG an annotation renders; it is what the BEO and print show.
export const ANNOTATED_GROUP = "annotated";

export const beoAreaInputSchema = z
  .object({
    kind: beoAreaKindSchema,
    name: text(100).min(1, "Name the area."),
    notes: text(2000).default(""),
  })
  .strict();
export type BeoAreaInput = z.input<typeof beoAreaInputSchema>;
export const beoAreaUpdateSchema = z
  .object({ name: text(100).min(1, "Name the area."), notes: text(2000) })
  .partial()
  .strict();
export type BeoAreaUpdate = z.input<typeof beoAreaUpdateSchema>;

// The Excalidraw scene of an annotated layout image, or null to clear it. The
// browser sends the rendered PNG as an attachment separately.
export const MAX_SCENE_BYTES = 400_000;
export const beoSceneInputSchema = z
  .object({
    scene: z
      .record(z.string(), z.unknown())
      .nullable()
      .refine((scene) => !scene || JSON.stringify(scene).length <= MAX_SCENE_BYTES, "This annotation is too large."),
  })
  .strict();
export type BeoSceneInput = z.input<typeof beoSceneInputSchema>;
// GET /api/events/<id>/beo/areas/<areaId>/scene answers the same shape.
export const beoSceneSchema = beoSceneInputSchema;

// POST /api/events/<id>/beo/layout/copy: add the layout areas of the venue (its
// named areas) or of a past event at the same venue.
export const layoutCopyInputSchema = z
  .object({ from: z.enum(["venue", "event"]), eventId: id.optional() })
  .strict()
  .refine((value) => value.from === "venue" || value.eventId, "Choose the event to copy from.");
export type LayoutCopyInput = z.input<typeof layoutCopyInputSchema>;

const areaSchema = z.object({ id, name: z.string(), notes: z.string(), hasScene: z.boolean() });
export type BeoArea = z.infer<typeof areaSchema>;

// --- Cleanup checklist -----------------------------------------------

// PUT /api/events/<id>/beo/cleanup replaces the sections and items. Items that
// keep their section and label keep their check-off.
export const cleanupInputSchema = z.object({ sections: z.array(cleanupSectionSchema).max(20) }).strict();
export type CleanupInput = z.input<typeof cleanupInputSchema>;
// PATCH /api/events/<id>/beo/cleanup/<itemId>: check an item off or undo it.
export const checkItemInputSchema = z.object({ checked: z.boolean() }).strict();

// A contact on the BEO. The phone and email are filled for full-time staff and
// up and left empty for everyone else; `contactHidden` says so, so the
// screen can show names and roles only.
const contactSchema = z.object({
  name: z.string(),
  role: z.string(),
  phone: z.string(),
  email: z.string(),
});
export type BeoContact = z.infer<typeof contactSchema>;

const slotSchema = z.object({
  id: z.string().default(""),
  label: z.string(),
  department: z.string(),
  assignee: z.string().nullable(),
  // No one is assigned yet; the BEO marks it.
  open: z.boolean(),
});
const shiftSchema = z.object({
  kind: z.string(),
  kindLabel: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  activities: z.string(),
  slots: z.array(slotSchema),
});
const foodLineSchema = z.object({
  // Empty on a copy saved before lines had them.
  id: z.string().default(""),
  recipeId: z.string().nullable().default(null),
  name: z.string(),
  quantity: z.number().nullable(),
  // The quantity is not planned yet; the BEO shows "TBD".
  tbd: z.boolean(),
  // Shown in place of the quantity, on an item with pieces per guest.
  pieces: linePiecesSchema.nullish(),
  allergens: z.array(z.string()),
  dietaryTags: z.array(z.string()),
  notes: z.string(),
});
const equipmentLineSchema = z.object({
  name: z.string(),
  quantity: z.number().nullable(),
  tbd: z.boolean(),
  notes: z.string(),
});

export const beoContentSchema = z.object({
  header: z.object({
    title: z.string(),
    eventId: id,
    eventDate: z.string(),
  }),
  event: z.object({
    title: z.string(),
    client: z.string(),
    pointOfContact: contactSchema.nullable(),
    venue: z.string(),
    address: z.string(),
    venueContacts: z.array(contactSchema),
    clientContacts: z.array(contactSchema),
    contactHidden: z.boolean(),
  }),
  summary: z.object({
    date: z.string(),
    startTime: z.string(),
    endTime: z.string().nullable(),
    arrivalTime: z.string().nullable(),
    eventType: z.string(),
    serviceType: z.string(),
    foodServiceStyle: z.string(),
    guestCount: z.number().nullable(),
    servings: z.number().nullable(),
    dressCode: z.string(),
    salesperson: z.string().nullable(),
    // Defaults let a BEO saved offline before these fields existed still read.
    components: z.string().default(""),
    // The event's assigned trucks, by name.
    transportation: z.array(z.string()).default([]),
    setupStart: z.string().nullable().default(null),
    setupEnd: z.string().nullable().default(null),
    breakdownStart: z.string().nullable().default(null),
    breakdownEnd: z.string().nullable().default(null),
  }),
  foodSetup: z.object({
    leavesKitchenTime: z.string().nullable(),
    courses: z.array(z.object({ course: z.string(), lines: z.array(foodLineSchema) })),
    allergens: z.array(z.string()),
    dietaryTags: z.array(z.string()),
    tbdCount: z.number().int(),
  }),
  staff: z.object({
    productionLead: z.string().nullable(),
    // Their phone, for whoever may see contact details. The document doesn't print it.
    productionLeadPhone: z.string().optional(),
    assistantLeads: z.array(z.string()),
    shifts: z.array(shiftSchema),
    openSlots: z.number().int(),
  }),
  timeline: z.array(
    z.object({
      date: z.string(),
      isEventDay: z.boolean(),
      // The staff shifts of that day (the day-before setup team, hours and activities).
      shifts: z.array(
        z.object({
          kindLabel: z.string(),
          startTime: z.string(),
          endTime: z.string(),
          activities: z.string(),
          team: z.array(z.string()),
        }),
      ),
      entries: z.array(
        z.object({
          startTime: z.string(),
          endTime: z.string(),
          activity: z.string(),
          who: z.string(),
          where: z.string(),
        }),
      ),
    }),
  ),
  equipment: z.object({
    groups: z.array(
      z.object({ label: z.string(), lines: z.array(equipmentLineSchema) }),
    ),
    tbdCount: z.number().int(),
  }),
  // enabled: the section is on the BEO.
  runOfShow: z.object({ enabled: z.boolean(), rows: z.array(runOfShowRowSchema).max(RUN_OF_SHOW_MAX) }),
  rentalDivision: z.object({ enabled: z.boolean(), rows: z.array(rentalDivisionRowSchema).max(RENTAL_DIVISION_MAX) }).default({ enabled: false, rows: [] }),
  layout: z.object({
    areas: z.array(areaSchema),
    loadInNotes: z.string(),
    parkingNotes: z.string(),
  }),
  setupCleanup: z.object({
    transportationNotes: z.string(),
    setupDetails: z.string(),
    areas: z.array(areaSchema),
    cleanup: z.array(
      z.object({
        section: z.string(),
        items: z.array(
          z.object({
            id,
            label: z.string(),
            checkedAt: timestamp.nullable(),
            checkedBy: z.string().nullable(),
          }),
        ),
      }),
    ),
  }),
  notes: z.object({ additionalNotes: z.string() }),
  // The event's guest restrictions. Null on a copy saved before BEOs had them.
  guestRestrictions: guestRestrictionsSchema.nullable().default(null),
  // The Drinks tab in use (packages or event-only items), in place of
  // drink courses: each package with its items and quantities (a backup in use
  // names its primary), then event-only items. shown is false when Drinks is
  // hidden on the event: the BEO leaves the section out. Null when the card isn't
  // in use, so the Drinks section lists the drink courses as before.
  drinks: z.object({
    shown: z.boolean(),
    packages: z.array(z.object({
      id: z.string().default(""),
      name: z.string(),
      // What its servings are worked out from (packageServings in shared/drinks.ts).
      servings: packageServingsSchema.nullable().default(null),
      // Drink menu items and custom drink names have no quantity. `ref` says what an
      // item is, as a proposal's drinks do; `note` is its recipe's note for the team.
      items: z.array(z.object({
        ref: z.string().default(""), name: z.string(), note: z.string().default(""), quantity: z.number().nullable(), unit: z.string(), backupFor: z.string().nullable(),
      })),
    })),
    others: z.array(z.object({ id: z.string().default(""), name: z.string(), quantity: z.number(), unit: z.string() })),
  }).nullable().default(null),
  // The pull list by storage location, as the team's sample BEO
  // prints it (Left / Arrived / Qty / Item / Unload). Left is ticked once the
  // line is loaded; Arrived is ticked by hand on the printout.
  pullLists: z.array(z.object({
    location: z.string(),
    lines: z.array(z.object({
      name: z.string(),
      quantity: z.number().nullable(),
      tbd: z.boolean(),
      left: z.boolean(),
      unload: z.string(),
    })),
  })).default([]),
  // The same lines as the event's card has them: one entry for each of Rentals,
  // Bar and Misc with lines, and in it the lines without a section, then each
  // section with lines. pulled is ticked from Pulled on, loaded from Loaded on.
  pullTables: z.array(z.object({
    list: pullListKeySchema,
    sections: z.array(z.object({
      id: id.nullable(),
      name: z.string().nullable(),
      lines: z.array(z.object({
        id,
        name: z.string(),
        quantity: z.number().nullable(),
        tbd: z.boolean(),
        unload: z.string(),
        pulled: z.boolean(),
        loaded: z.boolean(),
      })),
    })),
  })).default([]),
});
export type BeoContent = z.infer<typeof beoContentSchema>;

// --- How its lines read ---------------------------------------------

// A kitchen menu course that is drinks rather than food prints under Drinks.
export const isDrinkCourse = (course: string) =>
  /\b(drinks?|bar|beverages?|cocktails|mocktails?|wines?|beers?|alcohol|sodas?)\b/i.test(course);
// The drink courses the Drinks section lists: none once the Drinks tab is in use.
export const beoDrinkCourses = (content: Pick<BeoContent, "drinks" | "foodSetup">) =>
  content.drinks ? [] : content.foodSetup.courses.filter((course) => isDrinkCourse(course.course));
// One line of the Drinks tab on the BEO: "Synthetic cava × 7 bottle (backup for Synthetic prosecco)".
export const beoDrinkItemLine = (item: { name: string; quantity: number | null; unit: string; backupFor?: string | null }) =>
  item.quantity === null ? item.name
    : `${item.name} × ${item.quantity}${item.unit && item.unit !== "each" ? ` ${item.unit}` : ""}${item.backupFor ? ` (backup for ${item.backupFor})` : ""}`;
// "2:00pm-3:00pm" style range; empty when either end is missing.
export const timeRange = (start: string | null, end: string | null) => (start && end ? `${start}–${end}` : "");
export const displayTimeRange = (start: string | null, end: string | null) =>
  start && end ? `${formatBusinessTime(start)}–${formatBusinessTime(end)}` : "";
// Each staff slot's line on the BEO: "Server 1 - Donald".
export const staffLine = (slot: { label: string; assignee: string | null }) => `${slot.label} - ${slot.assignee ?? "OPEN"}`;

// --- Fields ---------------------------------------------------------------------

// What change tracking compares and the change log records: one named field per
// thing someone may edit. Values are plain text, so the log reads the same
// wherever it is shown, and contact phones and emails are left out of it.
export type BeoField = { key: string; label: string; section: BeoSection; value: string };

const qty = (quantity: number | null) => (quantity === null ? "TBD" : String(quantity));
const list = (values: string[]) => values.join("; ");

export function beoFields(content: BeoContent): BeoField[] {
  const { event, summary, foodSetup, staff, equipment, layout, setupCleanup, notes, runOfShow, rentalDivision } = content;
  const field = (key: string, label: string, section: BeoSection, value: string): BeoField => ({
    key,
    label,
    section,
    value,
  });
  return [
    field("event_title", "Event title", "event", event.title),
    field("client", "Client", "event", event.client),
    field(
      "point_of_contact",
      "Point of contact",
      "event",
      event.pointOfContact ? `${event.pointOfContact.name} (${event.pointOfContact.role})` : "",
    ),
    field("client_contacts", "Client contacts", "event", list(event.clientContacts.map((c) => `${c.name} (${c.role})`))),
    field("venue_contacts", "Venue contacts", "event", list(event.venueContacts.map((c) => `${c.name} (${c.role})`))),
    field("date_time", "Date and time", "summary", `${summary.date} ${summary.startTime}–${summary.endTime ?? "?"}`),
    field("arrival_time", "Venue arrival time", "summary", summary.arrivalTime ?? ""),
    field("location", "Location", "event", [event.venue, event.address].filter(Boolean).join(", ")),
    field("guest_count", "Guest count", "summary", summary.guestCount === null ? "" : String(summary.guestCount)),
    field("servings", "Servings", "summary", summary.servings === null ? "" : String(summary.servings)),
    field("event_type", "Event type", "summary", summary.eventType),
    field("service_type", "Service type", "summary", summary.serviceType),
    field("food_service_style", "Food service style", "summary", summary.foodServiceStyle),
    field("dress_code", "Dress code", "summary", summary.dressCode),
    // Empty until filled, so BEOs from before them show no change.
    field("components", "Components", "summary", summary.components ?? ""),
    field("setup_time", "Set up time", "summary", timeRange(summary.setupStart ?? null, summary.setupEnd ?? null)),
    field("breakdown_time", "Breakdown time", "summary", timeRange(summary.breakdownStart ?? null, summary.breakdownEnd ?? null)),
    field(
      "menu",
      "Menu",
      "food_setup",
      list(foodSetup.courses.flatMap((c) => c.lines.map((l) => `${c.course}: ${l.name} × ${l.pieces ? piecesText(l.pieces) : qty(l.quantity)}`))),
    ),
    field("leaves_kitchen", "Food leaves the kitchen", "food_setup", foodSetup.leavesKitchenTime ?? ""),
    // Empty while the Drinks tab isn't in use, so earlier BEOs show no change.
    field("drinks", "Drinks", "food_setup", list([
      ...(content.drinks?.packages ?? []).flatMap((p) => p.items.map((item) => `${p.name}: ${beoDrinkItemLine(item)}`)),
      ...(content.drinks?.others ?? []).map((item) => `Other drinks: ${beoDrinkItemLine(item)}`),
    ])),
    field(
      "staff_leads",
      "Production leads",
      "staff",
      list([staff.productionLead ?? "", ...staff.assistantLeads].filter(Boolean)),
    ),
    field(
      "staff_roster",
      "Staff roster",
      "staff",
      list(
        staff.shifts.flatMap((s) =>
          s.slots.map((l) => `${s.kindLabel} ${s.date} ${s.startTime}–${s.endTime} ${l.label}: ${l.assignee ?? "OPEN"}`),
        ),
      ),
    ),
    field(
      "timeline",
      "Timeline",
      "timeline",
      list(
        content.timeline.flatMap((d) =>
          d.entries.map((e) => `${d.date} ${e.startTime}–${e.endTime} ${e.activity}${e.who ? ` (${e.who})` : ""}${e.where ? ` @ ${e.where}` : ""}`),
        ),
      ),
    ),
    field(
      "equipment",
      "Equipment",
      "equipment",
      list(equipment.groups.flatMap((g) => g.lines.map((l) => `${g.label}: ${l.name} × ${qty(l.quantity)}`))),
    ),
    field(
      "run_of_show",
      "Run of the Show",
      "timeline",
      runOfShow.enabled ? list(runOfShow.rows.map((r) => `${r.time ? `${r.time} ` : ""}${r.cue}${r.owner ? ` (${r.owner})` : ""}${r.notes ? ` – ${r.notes}` : ""}`)) : "",
    ),
    // Empty while it isn't on the BEO, so BEOs from before it show no change.
    field("rental_division", "Rental Division List", "equipment", rentalDivision.enabled ? list(rentalDivision.rows.map(rentalDivisionText)) : ""),
    field("areas", "Layout areas", "layout", list(layout.areas.map((a) => (a.notes ? `${a.name}: ${a.notes}` : a.name)))),
    field("load_in_notes", "Load-in notes", "layout", layout.loadInNotes),
    field("parking_notes", "Parking notes", "layout", layout.parkingNotes),
    field("transportation_notes", "Transportation notes", "setup_cleanup", setupCleanup.transportationNotes),
    field("setup_details", "Setup details", "setup_cleanup", setupCleanup.setupDetails),
    field(
      "setup_areas",
      "Setup areas",
      "setup_cleanup",
      list(setupCleanup.areas.map((a) => (a.notes ? `${a.name}: ${a.notes}` : a.name))),
    ),
    // Checking an item off during breakdown is not a change to the BEO, so only
    // the sections and labels are compared.
    field(
      "cleanup_checklist",
      "Cleanup checklist",
      "setup_cleanup",
      list(setupCleanup.cleanup.map((s) => `${s.section}: ${s.items.map((i) => i.label).join(", ")}`)),
    ),
    // Empty until someone enters or confirms them, so a BEO from before them
    // shows no change.
    field("guest_restrictions", restrictionText.title, "event", restrictionsField(content.guestRestrictions)),
    field("additional_notes", "Additional notes", "notes", notes.additionalNotes),
  ];
}

// "Charger plates × 120 (Client, Venue) – gold rim"; a heading is its words.
const rentalDivisionText = (row: RentalDivisionRow) => (row.kind === "heading" ? `${row.item}:`
  : `${row.item}${row.quantity ? ` × ${row.quantity}` : ""} (${rentalProviders.filter((one) => row[one]).map((one) => rentalProviderLabels[one]).join(", ") || NOT_DECIDED})${row.notes ? ` – ${row.notes}` : ""}`);

// "Allergies: Peanuts · Dietary: Vegan · Fryer is shared"; empty while nobody has reviewed them.
const restrictionsField = (value: GuestRestrictions | null | undefined) =>
  value ? [restrictionState(value) === "not_reviewed" ? "" : restrictionsLine(value), value.detail].filter(Boolean).join(" · ") : "";

export type BeoFieldChange = { key: string; label: string; section: BeoSection; from: string; to: string };

// The fields whose value differs between two snapshots ({ key: value }).
export function diffBeoFields(
  before: Record<string, string>,
  after: BeoField[],
): BeoFieldChange[] {
  return after
    .filter((field) => (before[field.key] ?? "") !== field.value)
    .map((field) => ({
      key: field.key,
      label: field.label,
      section: field.section,
      from: before[field.key] ?? "",
      to: field.value,
    }));
}

export const snapshotOfFields = (fields: BeoField[]): Record<string, string> =>
  Object.fromEntries(fields.map((field) => [field.key, field.value]));

// --- API shapes -----------------------------------------------------------------

export const beoChangeSchema = z.object({
  id,
  fieldKey: z.string(),
  fieldLabel: z.string(),
  section: beoSectionSchema,
  from: z.string(),
  to: z.string(),
  changedBy: z.object({ id, name: z.string() }).nullable(),
  changedAt: timestamp,
});
export type BeoChange = z.infer<typeof beoChangeSchema>;

export const beoViewSchema = z.object({
  eventId: id,
  // False until the BEO is generated; the content is then a live preview.
  exists: z.boolean(),
  id: id.nullable(),
  content: beoContentSchema,
  changes: z.array(beoChangeSchema),
  canEdit: z.boolean(),
  // Anyone who can open the event checks cleanup items off during breakdown.
  canCheckOff: z.boolean(),
  // The proposal and version it was generated from, for readers who
  // may see proposals. Older cached copies have none.
  source: z.object({ proposalId: id, title: z.string(), version: z.number().int().nullable() }).nullable().default(null),
});
export type BeoView = z.infer<typeof beoViewSchema>;
