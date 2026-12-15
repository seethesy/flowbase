import { z } from "zod";
import { id, localDate, text } from "./schema-primitives";

// Staff availability: each person's usual week and their
// Unavailable entries. There is no separate time off and no approval: an entry
// counts as soon as it is saved. Admin and Sales Manager set and change anyone's;
// everyone else only their own. Dates are New York days; times are HH:mm
// New York wall time.

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
// Minutes in a day: a span ending at midnight ends at DAY.
export const DAY = 24 * 60;

export const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");

// One weekday of the usual week: available all day, between two times, or not.
export const usualDayModes = ["all", "hours", "off"] as const;
export const usualDaySchema = z.object({
  mode: z.enum(usualDayModes),
  from: clockTime.nullable().default(null),
  to: clockTime.nullable().default(null),
}).refine((day) => day.mode !== "hours" || (day.from !== null && day.to !== null && day.from !== day.to),
  { message: "Enter both times.", path: ["from"] });
export type UsualDay = z.infer<typeof usualDaySchema>;
// Monday first.
export const usualWeekDaysSchema = z.array(usualDaySchema).length(7);
export const usualWeekInputSchema = z.object({ days: usualWeekDaysSchema }).strict();
export type UsualWeekInput = z.input<typeof usualWeekInputSchema>;
export const ALL_WEEK: UsualDay[] = WEEKDAYS.map(() => ({ mode: "all", from: null, to: null }));

export const usualWeekSchema = z.object({
  userId: id,
  days: usualWeekDaysSchema,
  enteredBy: z.string(),
  // Set once someone saves it again.
  changedBy: z.string().nullable(),
});
export type UsualWeek = z.infer<typeof usualWeekSchema>;

// An Unavailable entry: a date range, all day (no times) or part of each day.
// A part-day entry may have only an end ("until 4PM") or only a start ("from 5PM").
export const unavailableSchema = z.object({
  id,
  userId: id,
  userName: z.string(),
  from: localDate,
  to: localDate,
  startTime: clockTime.nullable(),
  endTime: clockTime.nullable(),
  note: z.string(),
  enteredBy: z.string(),
  changedBy: z.string().nullable(),
});
export type Unavailable = z.infer<typeof unavailableSchema>;

const entryFields = {
  from: localDate,
  to: localDate,
  startTime: clockTime.nullable().default(null),
  endTime: clockTime.nullable().default(null),
  note: text(500).default(""),
};
type EntryFields = { from: string; to: string; startTime: string | null; endTime: string | null };
const checkEntry = <S extends z.ZodType<EntryFields>>(schema: S) => schema
  .refine((input) => input.to >= input.from, { message: "End on or after the first day.", path: ["to"] })
  .refine((input) => !input.startTime || !input.endTime || input.startTime < input.endTime,
    { message: "End after the start time.", path: ["endTime"] });
// userId: whose entry (Admin and Sales Manager only); left out, the caller's own.
export const unavailableInputSchema = checkEntry(z.object({ userId: id.optional(), ...entryFields }).strict());
export type UnavailableInput = z.input<typeof unavailableInputSchema>;
export const unavailableUpdateSchema = checkEntry(z.object(entryFields).strict());
export type UnavailableUpdate = z.input<typeof unavailableUpdateSchema>;

export const availabilityPersonSchema = z.object({ id, name: z.string(), hasAccount: z.boolean() });
export type AvailabilityPerson = z.infer<typeof availabilityPersonSchema>;

// GET /api/schedule/availability[?user=]: one person's usual week and upcoming
// entries. `people` is the Who picker (Admin and Sales Manager; empty otherwise).
export const personAvailabilitySchema = z.object({
  person: availabilityPersonSchema,
  week: usualWeekSchema.nullable(),
  entries: z.array(unavailableSchema),
  people: z.array(availabilityPersonSchema),
});
export type PersonAvailability = z.infer<typeof personAvailabilitySchema>;

// ---------------------------------------------------------------------------
// Who is free when. A span is [start, end) in minutes since midnight.

export type Span = [number, number];

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toSpan = (from: string | null, to: string | null): Span => {
  const start = from ? minutesOf(from) : 0;
  const end = to ? minutesOf(to) : DAY;
  // A span past midnight ("5PM–1AM") counts until midnight on its day.
  return [start, end > start ? end : DAY];
};

// Monday 0 … Sunday 6.
export const weekdayOf = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;

function merge(spans: Span[]): Span[] {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Span[] = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

const complement = (blocked: Span[]): Span[] => {
  const free: Span[] = [];
  let at = 0;
  for (const [a, b] of blocked) { if (a > at) free.push([at, a]); at = Math.max(at, b); }
  if (at < DAY) free.push([at, DAY]);
  return free;
};

export type DayState = {
  state: "available" | "part" | "off";
  blocked: Span[];
  free: Span[];
  // Why the person can't work (some of) the day: the entries' notes, or "Usual week".
  reasons: string[];
};

type EntryLike = Pick<Unavailable, "userId" | "from" | "to" | "startTime" | "endTime" | "note">;
type WeekLike = Pick<UsualWeek, "userId" | "days">;

// One person's day: their usual week (someone who never filled it in is
// available every day) and every Unavailable entry covering the date.
export function dayState(entries: EntryLike[], weeks: WeekLike[], userId: string, date: string): DayState {
  const blocked: Span[] = [];
  const reasons: string[] = [];
  const usual = weeks.find((week) => week.userId === userId)?.days[weekdayOf(date)];
  if (usual?.mode === "off") { blocked.push([0, DAY]); reasons.push("Usual week"); }
  if (usual?.mode === "hours" && usual.from && usual.to) {
    const [start, end] = toSpan(usual.from, usual.to);
    blocked.push([0, start], [end, DAY]);
    reasons.push("Usual week");
  }
  for (const entry of entries)
    if (entry.userId === userId && entry.from <= date && date <= entry.to) {
      blocked.push(toSpan(entry.startTime, entry.endTime));
      reasons.push(entry.note || "Unavailable");
    }
  const merged = merge(blocked);
  const free = complement(merged);
  return {
    state: !merged.length ? "available" : free.length ? "part" : "off",
    blocked: merged,
    free,
    reasons: [...new Set(reasons)],
  };
}

// The person for a stretch of the day (a role's time): available when nothing
// blocks it, off when all of it is blocked, otherwise part of it. No time: the day.
export function stateDuring(day: DayState, window: Span | null): DayState["state"] {
  if (!window) return day.state;
  const [start, end] = window;
  const overlaps = day.blocked.filter(([a, b]) => a < end && b > start);
  if (!overlaps.length) return "available";
  const covered = overlaps.reduce((sum, [a, b]) => sum + Math.min(b, end) - Math.max(a, start), 0);
  return covered >= end - start ? "off" : "part";
}

export const isOffAllDay = (entries: EntryLike[], weeks: WeekLike[], userId: string, date: string) =>
  dayState(entries, weeks, userId, date).state === "off";

// ---------------------------------------------------------------------------
// Labels.

// "16:00" → "4PM", "16:30" → "4:30PM", minutes 0 or DAY → "12AM".
export function shortTime(value: string | number) {
  const minutes = typeof value === "number" ? value % DAY : minutesOf(value);
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""}${hour < 12 ? "AM" : "PM"}`;
}

// An entry's hours: "All day", "8AM–4PM", "Until 4PM" or "From 5PM".
export function entryHours(entry: Pick<Unavailable, "startTime" | "endTime">) {
  if (!entry.startTime && !entry.endTime) return "All day";
  if (!entry.startTime) return `Until ${shortTime(entry.endTime!)}`;
  if (!entry.endTime) return `From ${shortTime(entry.startTime)}`;
  return `${shortTime(entry.startTime)}–${shortTime(entry.endTime)}`;
}

// When a part-day person is free: "from 4PM", "until 3PM", "5PM–11PM", joined.
export function freeLabel(free: Span[]) {
  return free.map(([a, b]) => a === 0 ? `until ${shortTime(b)}` : b === DAY ? `from ${shortTime(a)}` : `${shortTime(a)}–${shortTime(b)}`).join(", ");
}

export function usualDayLabel(day: UsualDay | undefined) {
  if (!day || day.mode === "all") return "All day";
  if (day.mode === "off") return "—";
  return `${shortTime(day.from!)}–${shortTime(day.to!)}`;
}

// ---------------------------------------------------------------------------
// Who can work a role: the sheet's person field, the Grid's picker
// and the role's "unavailable" badge.

export type AvailabilityData = { unavailable: EntryLike[]; usualWeeks: WeekLike[] };
export type WorkState = DayState["state"];
const groupOrder: WorkState[] = ["available", "part", "off"];

// The person for a role on a date (window: the role's time; null: the day),
// with a short hint: the hours they're free, or why they can't work.
export function workState(data: AvailabilityData, userId: string, date: string, window: Span | null) {
  const day = dayState(data.unavailable, data.usualWeeks, userId, date);
  const state = stateDuring(day, window);
  const hint = state === "available" ? "" : state === "part" || day.state === "part" ? `Free ${freeLabel(day.free)}` : day.reasons.join(", ");
  // A part-day person's free hours, shown small in their bubble.
  const free = state === "part" ? freeLabel(day.free) : "";
  return { state, hint, free };
}

// People grouped Available, Part of the day, Unavailable, by name within each.
export function groupPeople<P extends { id: string; name: string }>(people: P[], data: AvailabilityData, date: string, window: Span | null) {
  return people.map((person) => ({ ...person, ...workState(data, person.id, date, window) }))
    .sort((a, b) => groupOrder.indexOf(a.state) - groupOrder.indexOf(b.state) || a.name.localeCompare(b.name));
}
