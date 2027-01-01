import { z } from "zod";
import { id, localDate, text } from "./schema-primitives";
import { localTime } from "./core-records";
import { RUN_OF_SHOW_MAX, runOfShowRowSchema } from "./beo";
import { proposalDate, proposalTime } from "./beo-from-proposal";
import { importClientSchema } from "./import-file-match";

// Import a BEO written in the company's Word BEO template. The file is
// read in the browser into blocks (paragraphs, list items, table rows), and
// extractBeo sorts them into the template's sections. Everything stays on the BEO. The schedule becomes the run of show;
// the summary, menu, drinks and staff go to the BEO's notes; the setup and decor
// list to its setup details; anything else, recognized as a further section or
// not, is kept in the notes too, so nothing is lost.

export type BeoImportBlock = { id: string; kind: "heading" | "paragraph" | "table"; text: string; rows?: string[][] };

export const beoImportSummaryKeys = [
  "title", "client", "date", "address", "guests", "eventType", "components", "transportation",
] as const;
export type BeoImportSummaryKey = (typeof beoImportSummaryKeys)[number];
export const beoImportSummaryLabels: Record<BeoImportSummaryKey, string> = {
  title: "Event title",
  client: "Client",
  date: "Date",
  address: "Address",
  guests: "# of guests",
  eventType: "Event type",
  components: "Components",
  transportation: "Transportation",
};

export type BeoImportScheduleRow = { time: string; cue: string; notes: string; source: string };
export type BeoImportSection = { heading: string; lines: string[] };
// A contact named on the BEO (MAIN POC, Day-of Contact, Planner…).
// Kept for the BEO's notes; never the event's client.
export type BeoImportContact = { role: string; name: string; phone: string; email: string };
export type BeoImportDraft = {
  summary: Partial<Record<BeoImportSummaryKey, string>>;
  // "Set up 2:00pm–3:00pm" and the like, from Duration (and Arrival).
  durations: string[];
  contacts: BeoImportContact[];
  menu: string[];
  drinks: string[];
  staff: string[];
  schedule: BeoImportScheduleRow[];
  // Lines in the schedule section without a readable time.
  scheduleNotes: string[];
  setup: string[];
  // PREP / PREP LIST / KITCHEN PREP lines.
  prep: string[];
  // Further sections of the file (Layout, Inventory lists…), kept as text.
  other: BeoImportSection[];
  // Text that fits no section.
  unrecognized: string[];
};

type Section = "summary" | "duration" | "menu" | "drinks" | "staff" | "schedule" | "setup" | "prep" | "other" | "none";

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
// A section heading, in capitals or not, with or without a colon.
// "Menu for 65 guests" also gives the guest count.
const heading = (value: string): { section: Section; title: string; guests?: string } | null => {
  const title = clean(value).replace(/:$/, "").trim();
  const plain = title.replace(/[^a-z ]/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
  if (/^event summary$/.test(plain)) return { section: "summary", title };
  const menuFor = /^menu for (\d{1,6}) guests?$/i.exec(title);
  if (menuFor) return { section: "menu", title, guests: menuFor[1] };
  if (/^food set ?up$/.test(plain)) return { section: "setup", title };
  if (/^(?:menu|food|buffet|plated|stations)$/.test(plain)) return { section: "menu", title };
  if (/^(?:drinks?|bar menu|beverages?|bar|bar set ?up|alcohol|alcohol package|non alcoholic(?: drinks)?)$/.test(plain)) return { section: "drinks", title };
  if (/^(?:staff(?:ing)?|team)$/.test(plain)) return { section: "staff", title };
  if (/^schedule\b/.test(plain) || /^(?:timeline|run of show)$/.test(plain)) return { section: "schedule", title };
  if (/^(?:prep|prep list|kitchen prep)$/.test(plain)) return { section: "prep", title };
  if (/^setup decor list$|^set up decor list$|^setup and decor$|^decor list$/.test(plain)) return { section: "setup", title };
  // Further template sections: kept whole.
  if (/^(layout|inventory\b.*|bar pull list|pull list|photos?\b.*)$/.test(plain)) return { section: "other", title };
  return null;
};

const summaryLabels: [RegExp, BeoImportSummaryKey][] = [
  [/^(?:event|event name|event title)$/i, "title"],
  [/^client(?:'s|’s)?(?: name)?$/i, "client"],
  [/^(?:event )?date$|^date of event$/i, "date"],
  [/^(?:event )?(?:address|location)$|^venue$/i, "address"],
  [/^(?:# of guests|guests|guest count|number of guests)$/i, "guests"],
  [/^event type$|^type of (?:event|service)$|^service style$/i, "eventType"],
  [/^components$/i, "components"],
  [/^transportation$/i, "transportation"],
];
const contactLabels = /^(?:main poc|poc|contact|day[- ]of contact|planner|venue contact)$/i;
const arrivalLabels = /^arriv(?:al|e)$/i;

const emailPattern = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const phonePattern = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
// "Pat Example 555-010-0123 pat@example.test" as a contact under its label.
export function contactFrom(role: string, value: string): BeoImportContact {
  const email = value.match(emailPattern)?.[0] ?? "";
  const phone = value.match(phonePattern)?.[0] ?? "";
  const name = clean(value.replace(email, " ").replace(phone, " ").replace(/[|,;·–—-]+\s*$/, "").replace(/\s[|,;·–—-]\s/g, " "));
  return { role: clean(role), name, phone: clean(phone), email };
}
export const contactLine = (contact: BeoImportContact) =>
  `${contact.role}: ${[contact.name, contact.phone, contact.email].filter(Boolean).join(" · ")}`;
// A review line ("MAIN POC: Pat · 555…") back as a contact.
export function contactOfLine(line: string): BeoImportContact | null {
  const pair = /^([^:]{1,40}):\s*(.+)$/.exec(clean(line));
  return pair ? contactFrom(pair[1], pair[2].replace(/·/g, " ")) : null;
}

// "9:30AM", "12PM", "4PM-4:30PM", "4:30-5:30PM": the start time, 24-hour.
const clock = String.raw`\d{1,2}(?::[0-5]\d)?\s*(?:[ap]\.?m\.?)?`;
const timeRange = new RegExp(String.raw`^(${clock})(?:\s*(?:-|–|—|to)\s*(${clock}))?\s*[-–—:]?\s*(.*)$`, "i");
function startTime(start: string, end: string | undefined): string | null {
  const direct = proposalTime(start);
  if (direct && /[ap]/i.test(start)) return direct;
  // "4:30-5:30PM": the start shares the end's am/pm.
  const meridiem = end?.match(/([ap])\.?m/i)?.[1];
  return proposalTime(meridiem ? `${start}${meridiem}m` : start) ?? direct;
}
function scheduleLine(value: string): BeoImportScheduleRow | null {
  const match = timeRange.exec(clean(value));
  if (!match) return null;
  const time = startTime(match[1].trim(), match[2]?.trim());
  if (!time) return null;
  const cue = clean(match[3]).replace(/^[;:,-]\s*/, "").replace(/[;:,]$/, "");
  if (!cue) return null;
  return { time, cue, notes: match[2] ? `Until ${clean(match[2])}` : "", source: clean(value) };
}

// A labelled value: "Label: value" text, or a table row whose first cell is the
// label (with or without a colon) and whose next filled cell is the value.
function labelled(block: BeoImportBlock, value: string): [string, string] | null {
  const cells = (block.rows?.[0] ?? []).map(clean).filter(Boolean);
  if (block.kind === "table" && cells.length >= 2 && cells[0].length <= 40) return [cells[0].replace(/:$/, "").trim(), cells.slice(1).join(" ")];
  const pair = /^([^:]{1,40}):\s*(.*)$/.exec(value);
  return pair ? [pair[1].trim(), clean(pair[2])] : null;
}

export function extractBeo(blocks: BeoImportBlock[]): BeoImportDraft {
  const draft: BeoImportDraft = {
    summary: {}, durations: [], contacts: [], menu: [], drinks: [], staff: [], schedule: [], scheduleNotes: [],
    setup: [], prep: [], other: [], unrecognized: [],
  };
  let section: Section = "none";
  let first = true;
  let menuGuests: string | undefined;
  for (const block of blocks) {
    const cells = (block.rows?.[0] ?? []).map(clean).filter(Boolean);
    const value = clean(block.text);
    if (!value) continue;
    // The first line is the title: "BEO <event title>".
    if (first) {
      first = false;
      // A bare "BANQUET EVENT ORDER" / "BEO" title line names no event.
      if (/^(?:banquet event order|b\.?e\.?o\.?)$/i.test(value)) continue;
      const title = /^b\.?e\.?o\.?\s*[-–—:]?\s*(.+)$/i.exec(value);
      if (title) {
        draft.summary.title = title[1].trim();
        continue;
      }
    }
    // A heading, also as a one-cell table row.
    if (block.kind !== "table" || cells.length === 1) {
      const next = heading(cells.length === 1 ? cells[0] : value);
      if (next) {
        section = next.section;
        if (next.guests) menuGuests = next.guests;
        if (section === "other") draft.other.push({ heading: next.title, lines: [] });
        continue;
      }
    }
    // Contacts and summary labels are read wherever they sit: a
    // summary table, label lines before any heading, a POC line in the timeline.
    const pair = labelled(block, value);
    if (pair && section !== "other" && section !== "menu" && section !== "drinks") {
      const [label, text] = pair;
      if (contactLabels.test(label)) {
        if (text) draft.contacts.push(contactFrom(label, text));
        continue;
      }
      if (arrivalLabels.test(label)) {
        if (text) draft.durations.push(`Arrival ${text}`);
        continue;
      }
      if (/^duration$/i.test(label)) {
        section = "duration";
        if (text) draft.durations.push(text);
        continue;
      }
      const key = summaryLabels.find(([pattern]) => pattern.test(label))?.[1];
      if (key && (section === "none" || section === "summary" || section === "duration")) {
        section = "summary";
        if (text && !draft.summary[key]) draft.summary[key] = text;
        continue;
      }
    }
    if (section === "schedule" && block.kind === "table") {
      const [time = "", what = "", details = ""] = (block.rows?.[0] ?? []).map(clean);
      // The TIME / EVENT / DETAILS header row.
      if (/^time$/i.test(time) && /^event$/i.test(what)) continue;
      const row = scheduleLine(`${time} ${what}`);
      if (row) draft.schedule.push({ ...row, notes: [row.notes, details].filter(Boolean).join(" · ") });
      else draft.scheduleNotes.push(value);
      continue;
    }
    switch (section) {
      case "duration":
        draft.durations.push(value);
        break;
      case "menu":
        draft.menu.push(value);
        break;
      case "drinks":
        draft.drinks.push(value);
        break;
      case "staff":
        draft.staff.push(value);
        break;
      case "schedule": {
        const row = scheduleLine(value);
        if (row) draft.schedule.push(row);
        else draft.scheduleNotes.push(value);
        break;
      }
      case "setup":
        draft.setup.push(value);
        break;
      case "prep":
        draft.prep.push(value);
        break;
      case "other":
        draft.other.at(-1)!.lines.push(value);
        break;
      case "none":
      case "summary":
      default:
        draft.unrecognized.push(value);
    }
  }
  // "Menu for 65 guests" when the summary gives no count.
  if (!draft.summary.guests && menuGuests) draft.summary.guests = menuGuests;
  return draft;
}

// The event fields an import that creates the event reads from the summary.
export function eventFromSummary(draft: Pick<BeoImportDraft, "summary" | "schedule">) {
  const guests = draft.summary.guests?.match(/\d{1,6}/)?.[0];
  return {
    title: draft.summary.title ?? "",
    date: proposalDate(draft.summary.date ?? "") ?? "",
    startTime: "",
    guestCount: guests ? Number(guests) : null,
    address: draft.summary.address ?? "",
    eventType: draft.summary.eventType ?? "",
  };
}

const lines = (title: string, values: string[]) => (values.length ? [`${title}\n${values.join("\n")}`] : []);
// The BEO notes the import writes: the summary, contacts, menu, drinks, staff,
// schedule notes, prep, further sections and anything unrecognized, each
// under its heading. Everyone who opens the BEO reads its notes, so a contact is
// a name and a role there; the phone and email stay in the imported file.
export function importedNotes(draft: BeoImportDraft) {
  const summary = beoImportSummaryKeys
    .filter((key) => draft.summary[key])
    .map((key) => `${beoImportSummaryLabels[key]}: ${draft.summary[key]}`)
    .concat(draft.durations.map((line) => `Duration: ${line}`));
  return [
    ...lines("Event summary", summary),
    ...lines("Contacts", draft.contacts.map((contact) => contactLine({ ...contact, phone: "", email: "" }))),
    ...lines("Menu", draft.menu),
    ...lines("Drinks", draft.drinks),
    ...lines("Staff", draft.staff),
    ...lines("Schedule notes", draft.scheduleNotes),
    ...lines("Prep", draft.prep),
    // A further section keeps its heading even when it has no text of its own.
    ...draft.other.map((section) => [section.heading, ...section.lines].join("\n")),
    ...lines("Not recognized", draft.unrecognized),
  ].join("\n\n");
}

// POST /api/beos/import: the reviewed values (nothing is saved before this).
// Either an existing event, or a new one from the summary.
export const beoImportNewEventSchema = z.object({
  title: text(200).min(1, "The event needs a title."),
  date: localDate,
  startTime: localTime,
  guestCount: z.number().int().min(0).max(100_000).nullable().default(null),
  address: text(500).default(""),
  eventType: text(100).default(""),
  // The bulk import creates a Confirmed event, as Import BEO does, with
  // its end time and the client read from the file.
  status: z.literal("preparation").default("preparation"),
  endTime: localTime.nullable().default(null),
  client: importClientSchema.optional(),
});
export const beoImportInputSchema = z
  .object({
    eventId: id.optional(),
    newEvent: beoImportNewEventSchema.optional(),
    runOfShow: z.array(runOfShowRowSchema.omit({ id: true }).extend({ time: localTime, cue: text(300).min(1, "Describe the cue.") })).max(RUN_OF_SHOW_MAX).default([]),
    setupDetails: text(20_000).default(""),
    additionalNotes: text(20_000).default(""),
    fileName: text(200).min(1),
    // The event already has a BEO: it moves to Deleted records and the
    // imported one takes its place. Without this the import is refused.
    replace: z.boolean().default(false),
  })
  .strict()
  .refine((input) => Boolean(input.eventId) !== Boolean(input.newEvent), "Choose an event, or create one from the file.");
export type BeoImportInput = z.input<typeof beoImportInputSchema>;
// `replaced` is the BEO that moved to Deleted records, if there was one.
export const beoImportResultSchema = z.object({ eventId: id, beoId: id, replaced: z.object({ id, name: z.string() }).nullable() });
export type BeoImportResult = z.infer<typeof beoImportResultSchema>;

// Word files and PDFs (text PDFs only).
export const beoImportTypes = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
} as const;
export function beoImportKind(file: { name: string; type: string }): "docx" | "pdf" | null {
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (extension === "docx" || file.type === beoImportTypes.docx) return "docx";
  if (extension === "pdf" || file.type === beoImportTypes.pdf) return "pdf";
  return null;
}

// A PDF page's text runs (pdfjs-dist getTextContent items) as lines: runs on the
// same baseline make one line (and the bulk import).
type PdfTextItem = { str: string; transform: number[]; hasEOL?: boolean } | { type: string };
export function pdfTextLines(items: readonly PdfTextItem[]): string[] {
  const lines: string[] = [];
  let line = "";
  let y: number | null = null;
  const flush = () => {
    if (line.trim()) lines.push(line.trim());
    line = "";
  };
  for (const item of items) {
    if (!("str" in item)) continue;
    const top = Math.round(item.transform[5]);
    if (y !== null && Math.abs(top - y) > 2) flush();
    y = top;
    line += (line && !line.endsWith(" ") && !item.str.startsWith(" ") ? " " : "") + item.str;
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}
