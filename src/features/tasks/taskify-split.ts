import { MAX_TASKS_PER_REQUEST } from "../../../shared/tasks";
import { addLocalDays, businessToday, parseTimeText } from "../../../shared/time";

// Taskify's rules: text (selected on the page, or what was said) becomes
// task rows. Fixed rules only, no AI model: the text never leaves the app.
//
// - One task per line, list item or bullet; a selection that is one
//   paragraph is split at sentence ends. Bullets, numbers and checkbox marks
//   are taken off, blank lines dropped, spaces trimmed.
// - A line longer than LONG_LINE characters keeps its first sentence as the
//   title and puts the rest in the notes.
// - A line that holds only a date, a time or both is not a task: it is the
//   due date of the task beside it. When the first line is a date line each
//   date line belongs to the task below it, otherwise to the task above; one
//   with no task on that side is ignored. A date with no year is the next
//   such date, a date with no time is due at the end of that day, and today,
//   tomorrow and weekdays are New York days.
// - Speech: a new task also starts at "next", "also" and "then" when they
//   begin a phrase, and a phrase that is only a date or time belongs to the
//   task before it.
// - At most MAX_TASKS_PER_REQUEST rows; `leftOut` counts the rest.

export type TaskifyDue = { date: string; time: string | null };
export type TaskifyRow = { title: string; notes: string; due: TaskifyDue | null };
export type TaskifySplit = { rows: TaskifyRow[]; leftOut: number };

export const LONG_LINE = 120;
export const TASKIFY_MAX_ROWS = MAX_TASKS_PER_REQUEST;

// A date line's parts: a date, a time, or both (a time alone is today's).
type DueParts = { date: string | null; time: string | null };

// Leading bullets, list numbers and checkbox marks: "- ", "• ", "1. ",
// "2) ", "[ ] ", "[x] ", "☐ ", "- [ ] ".
const LIST_MARK = /^(?:[-*+•‣◦▪●○·–—]\s*|\d{1,3}[.)]\s+)?(?:\[[ xX✓✔]?\]\s*|[☐☑☒✓✔]\s*)?/;
export const cleanLine = (line: string) => line.replace(/\s+/g, " ").trim().replace(LIST_MARK, "").trim();

// The lines of a selection that hold something.
export const selectedLines = (text: string) => text.split(/\r?\n/).map(cleanLine).filter(Boolean);

// Sentence ends: ".", "!" or "?" before a space, except after a short
// abbreviation ("Dr.", "St.", "e.g.") and "a.m."/"p.m." before a lowercase word.
const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "vs", "etc", "e.g", "i.e", "approx", "jr", "sr", "no", "ave", "rd", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun"]);
export function sentences(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  const end = /[.!?]+["')\]]*\s+/g;
  for (let match = end.exec(text); match; match = end.exec(text)) {
    const before = text.slice(start, match.index + match[0].trimEnd().length);
    const word = /([A-Za-z.]+)\.["')\]]*$/.exec(before)?.[1]?.toLowerCase() ?? "";
    const next = text.slice(end.lastIndex);
    if (ABBREVIATIONS.has(word)) continue;
    if ((word === "a.m" || word === "p.m") && /^[a-z]/.test(next)) continue;
    parts.push(before.trim());
    start = end.lastIndex;
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// A title without its sentence's last full stop, comma or semicolon.
const tidy = (text: string) => text.replace(/[\s.,;:]+$/, "").trim();

// Speech: phrases begun by "next", "also" or "then" (at a sentence start, or
// after a comma or "and") are tasks of their own, without the word.
const STARTER = /^(?:and\s+)?(?:next|also|then)\b[\s,:-]*/i;
const MID_STARTER = /(?:[,;]\s*(?:and\s+)?|\s+and\s+)(?=(?:next|also|then)\b)/i;
function spokenPhrases(sentence: string): string[] {
  const phrases: string[] = [];
  for (const part of sentence.split(new RegExp(MID_STARTER, "gi"))) {
    const stripped = part.replace(STARTER, "");
    const phrase = stripped.trim() ? stripped : part;
    if (!phrase.trim()) continue;
    // "Call the florist, Friday at two": the date at the end is the due.
    const comma = phrase.lastIndexOf(",");
    if (comma > 0 && dateLine(phrase.slice(comma + 1), new Date(0))) {
      phrases.push(phrase.slice(0, comma), phrase.slice(comma + 1));
      continue;
    }
    phrases.push(phrase);
  }
  return phrases.map((phrase) => capitalize(tidy(phrase.trim()))).filter(Boolean);
}

// ---- Dates and times ----

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const MINUTE_WORDS: Record<string, number> = {
  "o'clock": 0, oclock: 0, "oh five": 5, ten: 10, fifteen: 15, twenty: 20, "twenty five": 25, thirty: 30,
  "thirty five": 35, forty: 40, "forty five": 45, fifty: 50, "fifty five": 55,
};
const month = Object.keys(MONTHS).join("|");
const weekday = Object.keys(WEEKDAYS).join("|");
const hourWord = Object.keys(NUMBER_WORDS).join("|");
const minuteWord = Object.keys(MINUTE_WORDS).sort((a, b) => b.length - a.length).join("|");

const RELATIVE = /^(today|tonight|tomorrow|tmrw|tmr)\b/;
const WEEKDAY = new RegExp(`^(?:(next|this)\\s+)?(${weekday})\\b\\.?`);
const MONTH_DAY = new RegExp(`^(${month})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s*,?\\s*(\\d{4})\\b)?`);
const DAY_MONTH = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${month})\\b\\.?(?:\\s*,?\\s*(\\d{4})\\b)?`);
const NUMERIC = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})\b/;
const DIGIT_TIME = /^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|am|pm)?(?![\w:/])/;
const WORD_TIME = new RegExp(`^(${hourWord})(?:\\s+(${minuteWord}))?(?:\\s*(a\\.?m\\.?|p\\.?m\\.?|am|pm|in the morning|in the afternoon|in the evening|at night|tonight))?\\b`);
const PERIOD = /^(?:a\.?m\.?|p\.?m\.?|am|pm|in the morning|in the afternoon|in the evening|at night|tonight)$/;

// "2027-01-04" for a calendar date, or null when it doesn't exist.
function isoDate(year: number, monthNumber: number, day: number): string | null {
  const at = new Date(Date.UTC(year, monthNumber - 1, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== monthNumber - 1 || at.getUTCDate() !== day) return null;
  return at.toISOString().slice(0, 10);
}
// A month and day with no year: the next such date (today counts).
function nextMonthDay(monthNumber: number, day: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  const date = isoDate(year, monthNumber, day);
  if (date && date >= today) return date;
  return isoDate(year + 1, monthNumber, day);
}
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

// A date at the start of `text`: its value and the text after it.
function readDate(text: string, today: string): { date: string; rest: string } | null {
  const take = (match: RegExpExecArray, date: string | null) => (date ? { date, rest: text.slice(match[0].length) } : null);
  let match = RELATIVE.exec(text);
  if (match) return take(match, match[1] === "today" || match[1] === "tonight" ? today : addLocalDays(today, 1));
  match = WEEKDAY.exec(text);
  if (match) {
    // "Friday, Dec 28": the date says which Friday.
    const after = text.slice(match[0].length).replace(/^\s*,?\s*/, "");
    const dated = !match[1] ? readDate(after, today) : null;
    if (dated && !RELATIVE.test(after) && !WEEKDAY.test(after)) return dated;
    const ahead = (WEEKDAYS[match[2]] - weekdayOf(today) + 7) % 7;
    return take(match, addLocalDays(today, match[1] === "next" && ahead === 0 ? 7 : ahead));
  }
  match = MONTH_DAY.exec(text);
  if (match) {
    const [monthNumber, day] = [MONTHS[match[1]], Number(match[2])];
    return take(match, match[3] ? isoDate(Number(match[3]), monthNumber, day) : nextMonthDay(monthNumber, day, today));
  }
  match = DAY_MONTH.exec(text);
  if (match) {
    const [monthNumber, day] = [MONTHS[match[2]], Number(match[1])];
    return take(match, match[3] ? isoDate(Number(match[3]), monthNumber, day) : nextMonthDay(monthNumber, day, today));
  }
  match = NUMERIC.exec(text);
  if (match) {
    const [monthNumber, day] = [Number(match[1]), Number(match[2])];
    const year = match[3] ? Number(match[3].length === 2 ? `20${match[3]}` : match[3]) : null;
    return take(match, year ? isoDate(year, monthNumber, day) : nextMonthDay(monthNumber, day, today));
  }
  match = ISO.exec(text);
  if (match) return take(match, isoDate(Number(match[1]), Number(match[2]), Number(match[3])));
  return null;
}

const periodOf = (text: string | undefined) => {
  if (!text) return "";
  return /^(?:a|in the morning)/.test(text) ? "am" : "pm";
};
// A time at the start of `text` that takes all of it: "2 PM", "9:00 AM",
// "14:00", "noon", "two", "two thirty", "nine in the morning". A bare number
// or number word ("2", "two") counts only when `loose` (after "at" or a date).
function readTime(text: string, loose: boolean): string | null {
  const value = text.trim();
  if (!value) return null;
  if (/^(?:noon|midday)$/.test(value)) return "12:00";
  if (value === "midnight") return "00:00";
  let match = DIGIT_TIME.exec(value);
  if (match && match[0].trim().length === value.length) {
    if (!match[2] && !match[3] && !loose) return null;
    return parseTimeText(`${match[1]}${match[2] ? `:${match[2]}` : ""}${match[3] ? match[3].replace(/\./g, "") : ""}`);
  }
  match = WORD_TIME.exec(value);
  if (match && match[0].length === value.length) {
    if (!match[2] && !match[3] && !loose) return null;
    const minutes = match[2] ? MINUTE_WORDS[match[2]] : 0;
    return parseTimeText(`${NUMBER_WORDS[match[1]]}:${String(minutes).padStart(2, "0")}${periodOf(match[3])}`);
  }
  return null;
}

// Joining words between a date and a time, and before either.
const LEAD_IN = /^(?:(?:due|by|on|at|for|@)\s+)+/;
const JOIN = /^\s*(?:,|-|–|@)?\s*(?:(?:at|by|around|@)\s+)?/;

// A line that is only a date, a time or both, as its parts; null for
// anything else. `now` sets today (New York).
export function dateLine(line: string, now: Date): DueParts | null {
  const text = line.toLowerCase().replace(/[.!?;,\s]+$/, "").replace(/\s+/g, " ").trim().replace(/^(?:due|by|on)\s*:\s*/, "");
  if (!text) return null;
  const today = businessToday(now);
  const atLead = /^(?:at|@)\s+/.test(text);
  const body = text.replace(LEAD_IN, "");
  // A date, then maybe a time.
  const dated = readDate(body, today);
  if (dated) {
    const rest = dated.rest.replace(JOIN, "").trim();
    if (!rest) return { date: dated.date, time: null };
    const time = readTime(rest, true);
    return time ? { date: dated.date, time } : null;
  }
  // A time, then maybe a date: "2 PM Friday", "two on Friday".
  for (let cut = body.length; cut > 0; cut--) {
    if (cut < body.length && body[cut] !== " ") continue;
    const head = body.slice(0, cut).trim();
    const tail = body.slice(cut).trim().replace(/^(?:on|,)\s*/, "");
    if (PERIOD.test(tail)) continue;
    const time = readTime(head, atLead || Boolean(tail));
    if (!time) continue;
    if (!tail) return { date: null, time };
    const after = readDate(tail, today);
    if (after && !after.rest.trim()) return { date: after.date, time };
  }
  return null;
}

// The date line's parts merged into a due: the date from the latest line
// with a date, the time from the latest with a time.
const merge = (was: DueParts | null, next: DueParts): DueParts =>
  ({ date: next.date ?? was?.date ?? null, time: next.time ?? was?.time ?? null });
const dueOf = (parts: DueParts | null, today: string): TaskifyDue | null =>
  (parts ? { date: parts.date ?? today, time: parts.time } : null);

// A long line: its first sentence as the title, the rest as notes.
function titled(text: string): { title: string; notes: string } {
  if (text.length <= LONG_LINE) return { title: tidy(text) || text, notes: "" };
  const [first, ...rest] = sentences(text);
  if (first.length <= LONG_LINE && rest.length) return { title: tidy(first), notes: rest.join(" ") };
  // One long sentence: cut at the last space before the limit.
  const cut = text.lastIndexOf(" ", LONG_LINE);
  const at = cut > 0 ? cut : LONG_LINE;
  return { title: tidy(text.slice(0, at)), notes: text.slice(at).trim() };
}

// The text as task rows, in order, at most TASKIFY_MAX_ROWS.
export function taskifyText(text: string, { now = new Date(), speech = false }: { now?: Date; speech?: boolean } = {}): TaskifySplit {
  const today = businessToday(now);
  const lines = selectedLines(text);
  const items = speech
    ? lines.flatMap(sentences).flatMap(spokenPhrases)
    : lines.length === 1 ? sentences(lines[0]) : lines;
  const kinds = items.map((item) => ({ item, due: dateLine(item, now) }));
  // Speech: a date phrase goes with the task before it. Text: with the task
  // below when the first line is a date line, else with the one above.
  const below = !speech && Boolean(kinds[0]?.due);
  const rows: { title: string; notes: string; due: DueParts | null }[] = [];
  let pending: DueParts | null = null;
  for (const { item, due } of kinds) {
    if (due) {
      if (below) pending = merge(pending, due);
      else if (rows.length) rows[rows.length - 1].due = merge(rows[rows.length - 1].due, due);
      continue;
    }
    const { title, notes } = titled(item);
    if (!title) continue;
    rows.push({ title, notes, due: below ? pending : null });
    pending = null;
  }
  return {
    rows: rows.slice(0, TASKIFY_MAX_ROWS).map((row) => ({ title: row.title, notes: row.notes, due: dueOf(row.due, today) })),
    leftOut: Math.max(0, rows.length - TASKIFY_MAX_ROWS),
  };
}
