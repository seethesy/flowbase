import { z } from "zod";
import { localDate, text } from "./schema-primitives";
import { localTime } from "./core-records";
import { pipelineStatusSchema } from "./pipeline";

// Bulk file imports: which event a proposal or BEO file belongs to,
// read from its file name and, failing that, from its text. Runs in the browser;
// nothing is stored until the import is confirmed.

export type MatchableEvent = { id: string; title: string; date: string };
export type FileHint = { base: string; title: string; month: number | null; day: number | null; year: number | null };
export type EventMatch = { eventId: string | null; how: "name" | "text" | null };

// The team names files "<Client>_ <Event> <M.D>", e.g. "Luana_ Holiday Party
// 12.5.docx" for "Luana: Holiday Party" on December 5. "_ " stands for ": "
// (a colon can't be in a file name); a trailing month.day (or month/day, with
// an optional year) is the event date.
export function fileBaseName(name: string) {
  return name.replace(/\.[^./\\]+$/, "").trim();
}

export function parseFileName(name: string): FileHint {
  const base = fileBaseName(name);
  let rest = base;
  let month: number | null = null;
  let day: number | null = null;
  let year: number | null = null;
  const date = rest.match(/(?:^|[\s_-])(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?\s*$/);
  if (date) {
    const [m, d] = [Number(date[1]), Number(date[2])];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      month = m;
      day = d;
      if (date[3]) year = date[3].length === 2 ? 2000 + Number(date[3]) : Number(date[3]);
      rest = rest.slice(0, date.index).trim();
    }
  }
  const title = rest
    .replace(/_\s+/g, ": ")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s:-]+$/, "")
    .trim();
  return { base, title, month, day, year };
}

const normal = (value: string) =>
  value.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").trim();
const words = (value: string) => new Set(normal(value).split(" ").filter(Boolean));
function overlap(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / new Set([...a, ...b]).size;
}
const onDay = (event: MatchableEvent, hint: Pick<FileHint, "month" | "day" | "year">) => {
  const [y, m, d] = event.date.split("-").map(Number);
  return m === hint.month && d === hint.day && (hint.year === null || y === hint.year);
};
const only = (events: MatchableEvent[]) => (events.length === 1 ? events[0].id : null);

// From the name: the event with the same title on the named day; with no day in
// the name, the only event with that title. Failing an exact title, the closest
// title (at least half its words shared) on that day. Two equally good
// candidates match nothing: the reviewer picks.
export function matchByName(events: MatchableEvent[], hint: FileHint): string | null {
  if (!hint.title) return null;
  const title = normal(hint.title);
  const dated = hint.month !== null ? events.filter((event) => onDay(event, hint)) : events;
  const exact = dated.filter((event) => normal(event.title) === title);
  if (exact.length) return only(exact);
  if (hint.month === null) return null;
  const wanted = words(hint.title);
  const scored = dated.map((event) => ({ event, score: overlap(wanted, words(event.title)) }))
    .filter((entry) => entry.score >= 0.5)
    .sort((a, b) => b.score - a.score);
  if (!scored.length || (scored[1] && scored[1].score === scored[0].score)) return null;
  return scored[0].event.id;
}

const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// Whether the text mentions the event's day: 12/5, 12.5, 12-5 (with or without
// a year), "December 5" or "Dec 5th".
function mentionsDay(text: string, date: string) {
  const [, m, d] = date.split("-").map(Number);
  const lower = text.toLowerCase();
  const numeric = new RegExp(`(^|[^0-9])0?${m}[./-]0?${d}([^0-9]|$)`);
  const name = monthNames[m - 1];
  const named = new RegExp(`\\b(${name}|${name.slice(0, 3)})\\.?\\s+0?${d}(st|nd|rd|th)?\\b`);
  return numeric.test(lower) || named.test(lower);
}

// From the text: the event whose title appears in it; when several do, the
// one whose day the text also mentions.
export function matchByText(events: MatchableEvent[], text: string): string | null {
  const body = ` ${normal(text)} `;
  const named = events.filter((event) => {
    const title = normal(event.title);
    return title.length >= 3 && body.includes(` ${title} `);
  });
  if (named.length <= 1) return only(named);
  return only(named.filter((event) => mentionsDay(text, event.date)));
}

export function matchEvent(events: MatchableEvent[], hint: FileHint, text = ""): EventMatch {
  const byName = matchByName(events, hint);
  if (byName) return { eventId: byName, how: "name" };
  const byText = text ? matchByText(events, text) : null;
  return byText ? { eventId: byText, how: "text" } : { eventId: null, how: null };
}

// Files with the same base name are one proposal version: the .docx with its
// optional PDF.
export function pairFiles<F extends { name: string }>(files: F[]): { base: string; files: F[] }[] {
  const groups = new Map<string, F[]>();
  for (const file of files) {
    const key = fileBaseName(file.name).toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  return [...groups.values()].map((group) => ({ base: fileBaseName(group[0].name), files: group }));
}

// The summary after Confirm, one row per file, downloadable as CSV.
export type ImportOutcome = "created_lead" | "created" | "version_added" | "replaced" | "skipped" | "failed";
export const importOutcomeLabels: Record<ImportOutcome, string> = {
  // The file's event wasn't in Flowbase, so the import made it.
  created_lead: "Created lead",
  created: "Created",
  version_added: "Version added",
  replaced: "Replaced",
  skipped: "Skipped",
  failed: "Failed",
};
export type FileOutcome = { file: string; event: string; outcome: ImportOutcome; detail: string };

const cell = (value: string) => (/[",\n\r]/.test(value) || /^[=+\-@]/.test(value) ? `"${(/^[=+\-@]/.test(value) ? "'" : "") + value.replace(/"/g, '""')}"` : value);
export function outcomesCsv(rows: FileOutcome[]) {
  return [["File", "Event", "Outcome", "Detail"], ...rows.map((row) => [row.file, row.event, importOutcomeLabels[row.outcome], row.detail])]
    .map((line) => line.map(cell).join(","))
    .join("\r\n");
}

// The client read from a file: linked to the one client whose contact
// has this email or phone (as lead intake does), else made from it.
export const importClientSchema = z.object({
  name: text(200).default(""),
  phone: text(50).default(""),
  email: text(200).default(""),
}).strict();
export type ImportClient = z.input<typeof importClientSchema>;

// "Create new lead" for a proposal file whose event isn't in Flowbase.
// Title and date are required; a file with no start time keeps noon with a note.
export const importLeadInputSchema = z.object({
  title: text(200).min(1, "The new lead needs a title."),
  date: localDate,
  startTime: localTime.nullable().default(null),
  endTime: localTime.nullable().default(null),
  guestCount: z.number().int().min(0).max(100_000).nullable().default(null),
  address: text(500).default(""),
  eventType: text(100).default(""),
  // The record's status: the proposal's stage (Closed for a signed file).
  status: pipelineStatusSchema,
  client: importClientSchema.default({ name: "", phone: "", email: "" }),
}).strict();
export type ImportLeadInput = z.input<typeof importLeadInputSchema>;
export const importLeadResultSchema = z.object({ eventId: z.string().uuid(), clientId: z.string().uuid().nullable(), linked: z.boolean() });

// The new-lead fields of a review row, and what a row needs before Confirm.
export type NewLeadDraft = {
  title: string; client: string; phone: string; email: string; date: string;
  startTime: string; endTime: string; guests: string; address: string; eventType: string;
};
export function newLeadProblem(draft: NewLeadDraft): string {
  const missing = [!draft.title.trim() && "a title", !/^\d{4}-\d{2}-\d{2}$/.test(draft.date) && "a date"].filter(Boolean);
  return missing.length ? `The new lead needs ${missing.join(" and ")}.` : "";
}
