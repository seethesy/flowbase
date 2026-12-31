import { z } from "zod";
import { unavailableSchema, usualWeekSchema, DAY, type Span } from "./availability";
import { eventStatuses } from "./core-records";
import { shiftConflictSchema } from "./event-staff";
import { id, localDate, text, timestamp } from "./schema-primitives";

// Staffing › Schedule: shifts from event staff assignments
// (event_shifts and their event_staff_slots). My shifts are the signed-in
// person's; All shifts are every slot in a date range, open ones included.
export const shiftRowSchema = z.object({
  // The staffing slot: one position on one shift.
  id,
  shiftId: id,
  eventId: id,
  eventName: z.string(),
  eventStatus: z.enum(eventStatuses),
  // The shift's day in business time (America/New_York), YYYY-MM-DD.
  date: localDate,
  startsAt: timestamp,
  endsAt: timestamp,
  // The event's venue arrival (call) time, if set.
  arrivesAt: timestamp.nullable(),
  venue: z.string(),
  address: z.string(),
  position: z.string(),
  // Null: the slot is open.
  assigneeId: id.nullable(),
  assigneeName: z.string().nullable(),
  // The role's free-text time ("7AM–3PM"); empty uses the shift's times.
  time: z.string().default(""),
});
export type ShiftRow = z.infer<typeof shiftRowSchema>;

// ---------------------------------------------------------------------------
// The staffing sheet: one row per event with its phases, roles and
// notes. Roles are the event's roster slots (event_staff_slots), so the event's
// Staff section, My shifts and the Grid show the same assignments.

export const sheetRoleSchema = z.object({
  id,
  eventId: id,
  position: z.string(),
  // A user fills the role, or a free-text person ("Ian or John"), or no one.
  assigneeId: id.nullable(),
  personName: z.string(),
  // Shown in the person field: the user's name, else the typed name.
  name: z.string(),
  time: z.string(),
  // The position's side note, shown under the role; empty: none.
  note: z.string(),
  // The role's day (New York), from its shift.
  date: localDate,
  // The person's other shifts at the same time (not read for the week Grid).
  conflicts: z.array(shiftConflictSchema).optional(),
});
export type SheetRole = z.infer<typeof sheetRoleSchema>;

export const sheetEventSchema = z.object({
  id,
  title: z.string(),
  date: localDate,
  status: z.enum(eventStatuses),
  internal: z.boolean(),
  phases: z.array(z.string()),
  notes: z.string(),
  roles: z.array(sheetRoleSchema),
});
export type SheetEvent = z.infer<typeof sheetEventSchema>;

// positions: the staff_position labels they can work (the Availability view's
// Role filter).
// skills: their skill ids, for the person picker's Skill filter.
export const schedulePersonSchema = z.object({ id, name: z.string(), positions: z.array(z.string()).optional(), skills: z.array(id).optional() });
export type SchedulePerson = z.infer<typeof schedulePersonSchema>;

export const staffingSheetSchema = z.object({
  canEdit: z.boolean(),
  staff: z.array(schedulePersonSchema),
  events: z.array(sheetEventSchema),
  // everyone's Unavailable entries over the rows' dates and their
  // usual weeks, so the person field knows who can work.
  unavailable: z.array(unavailableSchema),
  usualWeeks: z.array(usualWeekSchema),
});
export type StaffingSheet = z.infer<typeof staffingSheetSchema>;

const phase = text(200).min(1, "Write the phase.");
export const sheetRoleCreateSchema = z.object({ position: text(100).min(1, "Choose a role.") });
// The event page's Staffing card adds a role to one of the event's days.
// Its add row can name the person and the role's note (
// its Notes box, shown under the role) in the same call.
export const eventRoleCreateSchema = sheetRoleCreateSchema.extend({
  shiftId: id.optional(),
  person: text(200).optional(),
  time: text(100).optional(),
  // The add row's Notes box is the role's note.
  note: text(500).optional(),
}).strict();
export type EventRoleCreate = z.input<typeof eventRoleCreateSchema>;
export const eventStaffingNotesSchema = z.object({ notes: text(5000) }).strict();
export const sheetRoleUpdateSchema = z.object({
  position: text(100).min(1, "Choose a role.").optional(),
  // The person field's text: a name that matches an active staff member exactly
  // links to them; anything else is kept as typed; empty is "No one yet".
  person: text(200).optional(),
  // Assign a user directly (the Grid); null opens the role.
  assigneeId: id.nullable().optional(),
  time: text(100).optional(),
  // The position's note; empty removes it.
  note: text(500).optional(),
}).strict();
export type SheetRoleUpdate = z.input<typeof sheetRoleUpdateSchema>;

// A row's roles saved with it. A new role's id is the screen's own: a refusal
// names the role by it (`roleId`), and the saved role gets another.
const MAX_ROLES = 200;
const sheetRoleAddSchema = sheetRoleUpdateSchema.extend({ id, position: text(100).min(1, "Choose a role.") });
export type SheetRoleAdd = z.input<typeof sheetRoleAddSchema>;
const sheetRoleChangesSchema = z.object({
  remove: z.array(id).max(MAX_ROLES).default([]),
  update: z.array(sheetRoleUpdateSchema.extend({ id })).max(MAX_ROLES).default([]),
  add: z.array(sheetRoleAddSchema).max(MAX_ROLES).default([]),
}).strict();
export type SheetRoleChanges = z.output<typeof sheetRoleChangesSchema>;

// A row as it was when someone opened it for editing. A save that brings one is
// refused when the row has changed since.
export const sheetRowBaseSchema = z.object({
  title: z.string(),
  date: localDate,
  internal: z.boolean(),
  phases: z.array(z.string()),
  notes: z.string(),
  roles: z.array(z.object({
    id, position: z.string(), assigneeId: id.nullable(), personName: z.string(), time: z.string(), note: z.string(),
  })),
});
export type SheetRowBase = z.infer<typeof sheetRowBaseSchema>;

// Exactly what a row holds, whatever order its roles are in.
export function sheetRowBase(event: SheetRowBase): SheetRowBase {
  return {
    title: event.title, date: event.date, internal: event.internal, phases: event.phases, notes: event.notes,
    roles: event.roles
      .map(({ id, position, assigneeId, personName, time, note }) => ({ id, position, assigneeId, personName, time, note }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}
export const sameSheetRow = (a: SheetRowBase, b: SheetRowBase) =>
  JSON.stringify(sheetRowBase(a)) === JSON.stringify(sheetRowBase(b));

export const sheetEventCreateSchema = z.object({
  title: text(200).min(1, "Name the event."),
  date: localDate,
  internal: z.boolean().default(false),
  phases: z.array(phase).max(30).default([]),
  notes: text(5000).default(""),
  roles: z.array(sheetRoleAddSchema).max(MAX_ROLES).default([]),
});
export type SheetEventCreate = z.input<typeof sheetEventCreateSchema>;
export const sheetEventUpdateSchema = z.object({
  title: text(200).min(1, "Name the event.").optional(),
  date: localDate.optional(),
  internal: z.boolean().optional(),
  phases: z.array(phase).max(30).optional(),
  notes: text(5000).optional(),
  roles: sheetRoleChangesSchema.optional(),
  base: sheetRowBaseSchema.optional(),
}).strict();
export type SheetEventUpdate = z.input<typeof sheetEventUpdateSchema>;

// Rows being edited, to ask who on them is already booked at that time. The
// answer has each role with a booking, by its id.
export const sheetBookingsInputSchema = z.object({
  rows: z.array(z.object({
    id,
    title: z.string().max(200),
    date: localDate,
    roles: z.array(z.object({ id, assigneeId: id, time: z.string().max(100) })).max(MAX_ROLES),
  })).max(200),
}).strict();
export type SheetBookingsInput = z.infer<typeof sheetBookingsInputSchema>;
export const sheetBookingsSchema = z.record(z.string(), z.array(shiftConflictSchema));
export type SheetBookings = z.infer<typeof sheetBookingsSchema>;

// The Grid: a week of the same roles, by person and day.
export const scheduleWeekSchema = z.object({
  canEdit: z.boolean(),
  from: localDate,
  days: z.array(localDate),
  staff: z.array(schedulePersonSchema),
  roles: z.array(sheetRoleSchema.extend({ eventTitle: z.string() })),
  unavailable: z.array(unavailableSchema),
  usualWeeks: z.array(usualWeekSchema),
});
export type ScheduleWeek = z.infer<typeof scheduleWeekSchema>;
export type WeekRole = ScheduleWeek["roles"][number];

// ---------------------------------------------------------------------------
// The staff_time_off table holds the Unavailable entries
// (shared/availability.ts). Time off requests are gone: every entry
// is kind "unavailable" and status "approved"; declined and withdrawn requests
// from before stay as they were and count for nothing.
export const timeOffKinds = ["unavailable", "request"] as const;
export const timeOffStatuses = ["pending", "approved", "declined", "withdrawn"] as const;
export const TIME_OFF_SUBJECT = "staff_time_off";

// ---------------------------------------------------------------------------
// Schedule notices (there is no Publish step). An assignment is
// live once saved; each person hears about their new, changed and removed
// shifts in one notice, once their roles have been quiet for 10 minutes.

export type ShiftDetail = { date: string; position: string; time: string; eventTitle: string };
export type RoleState = { userId: string; detail: ShiftDetail } | null;
export type ShiftChange = { kind: "new" | "changed" | "removed"; detail: ShiftDetail; before?: ShiftDetail };

// How long a person's roles must stay unchanged before they are told.
export const NOTICE_QUIET_MS = 10 * 60_000;

const sameDetail = (a: ShiftDetail, b: ShiftDetail) =>
  a.date === b.date && a.position === b.position && a.time === b.time && a.eventTitle === b.eventTitle;

// One role's change between what its person was last told and what it is now,
// per person. Free-text people have no user, so they never appear here.
export function roleChanges(told: RoleState, current: RoleState): [string, ShiftChange][] {
  if (told && current && told.userId === current.userId)
    return sameDetail(told.detail, current.detail) ? []
      : [[current.userId, { kind: "changed", detail: current.detail, before: told.detail }]];
  return [
    ...(told ? [[told.userId, { kind: "removed", detail: told.detail }] as [string, ShiftChange]] : []),
    ...(current ? [[current.userId, { kind: "new", detail: current.detail }] as [string, ShiftChange]] : []),
  ];
}

// Each person's new, changed and removed shifts across every role.
export function changesByPerson(roles: { told: RoleState; current: RoleState }[]) {
  const byPerson = new Map<string, ShiftChange[]>();
  for (const role of roles)
    for (const [userId, change] of roleChanges(role.told, role.current))
      byPerson.set(userId, [...(byPerson.get(userId) ?? []), change]);
  return byPerson;
}

// The people to tell now: everyone whose changed roles were all last touched
// at least `quietMs` ago. A role handed from one person to another tells both
// in the same sweep, so while either still has a recent change both wait.
// A change undone before then is no change, so it never reaches here.
export function peopleToNotify(
  roles: { told: RoleState; current: RoleState; changedAt: Date }[],
  now: Date,
  quietMs = NOTICE_QUIET_MS,
) {
  const changed = roles.map((role) => ({ ...role, people: roleChanges(role.told, role.current).map(([userId]) => userId) }))
    .filter((role) => role.people.length);
  const due = new Set(changed.flatMap((role) => role.people));
  for (const role of changed)
    if (now.getTime() - role.changedAt.getTime() < quietMs) for (const userId of role.people) due.delete(userId);
  // A role shared with someone who waits makes everyone on it wait.
  for (let settled = false; !settled;) {
    settled = true;
    for (const role of changed)
      if (role.people.some((userId) => !due.has(userId)) && role.people.some((userId) => due.has(userId))) {
        for (const userId of role.people) due.delete(userId);
        settled = false;
      }
  }
  return due;
}

const describe = (detail: ShiftDetail) => `${detail.eventTitle}, ${detail.date}, ${detail.position}${detail.time ? `, ${detail.time}` : ""}`;
// The notification's lines, e.g. "New: Fall gala, 2026-12-12, Server, 4PM–11PM".
export function changeLines(changes: ShiftChange[]) {
  const label = { new: "New", changed: "Changed", removed: "Removed" } as const;
  return changes.map((change) => `${label[change.kind]}: ${describe(change.detail)}`);
}

// ---------------------------------------------------------------------------
// Times and names typed on the sheet.

type ReadTime = { hour: number; minute: number; meridiem: "AM" | "PM" | null };
const TIME = /(\d{1,2})(?::([0-5]\d))?\s*([ap])?\.?\s?(m)?\.?/gi;
const DASH = /^\s*(?:[–—-]|to\b)/i;

// The times written in one phase: "7AM–10AM", "7–10am", "10:30 to 2". A bare
// number counts only beside a dash ("7–10AM"), so "Set up 2 tables" has none.
export function readTimes(textValue: string): ReadTime[] {
  const found: (ReadTime & { bare: boolean; start: number; end: number })[] = [];
  for (const match of textValue.matchAll(TIME)) {
    const [whole, h, m, ap, mm] = match;
    const start = match.index ?? 0;
    // "a" or "p" alone counts only before a non-letter ("7a", not "7 apples").
    const after = textValue.slice(start + whole.length);
    const meridiem = ap && (mm || !/^[a-z]/i.test(after)) ? (ap.toLowerCase() === "a" ? "AM" : "PM") : null;
    const hour = Number(h);
    if (hour > 23 || (meridiem && (hour < 1 || hour > 12))) continue;
    const length = meridiem ? whole.length : whole.replace(/\s*[ap]?\.?\s?m?\.?$/i, "").length;
    found.push({ hour, minute: m ? Number(m) : 0, meridiem, bare: !meridiem && !m, start, end: start + length });
  }
  return found.filter((time) => {
    if (!time.bare) return true;
    const before = textValue.slice(0, time.start);
    const after = textValue.slice(time.end);
    return DASH.test(after) || /(?:[–—-]|\bto)\s*$/i.test(before);
  }).map(({ hour, minute, meridiem }) => ({ hour, minute, meridiem }));
}

function withMeridiem(time: ReadTime, other: ReadTime | undefined, isStart: boolean): ReadTime {
  if (time.meridiem || time.hour > 12 || time.hour === 0) return time;
  if (!other?.meridiem) return time;
  // "11–2PM": the start before a PM end that is earlier on the clock is AM.
  if (isStart && other.meridiem === "PM" && time.hour !== 12 && other.hour !== 12 && time.hour > other.hour)
    return { ...time, meridiem: "AM" };
  return { ...time, meridiem: other.meridiem };
}

export function formatReadTime(time: ReadTime) {
  let { hour, meridiem } = time;
  if (!meridiem && hour > 12) { meridiem = "PM"; hour -= 12; }
  if (!meridiem && hour === 0) { meridiem = "AM"; hour = 12; }
  return `${hour}${time.minute ? `:${String(time.minute).padStart(2, "0")}` : ""}${meridiem ?? ""}`;
}

// A new role's time: the first time in the first phase through the last time in
// the last phase ("7AM–10AM Early load-in" … "2PM–3PM Breakdown" → "7AM–3PM").
// Empty when either has no time.
export function defaultRoleTime(phases: string[]): string {
  const lines = phases.map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return "";
  const first = readTimes(lines[0]);
  const last = readTimes(lines[lines.length - 1]);
  if (!first.length || !last.length) return "";
  const start = withMeridiem(first[0], first.find((time) => time.meridiem), true);
  const end = withMeridiem(last[last.length - 1], [...last].reverse().find((time) => time.meridiem), false);
  if (lines.length === 1 && first.length === 1) return formatReadTime(start);
  return `${formatReadTime(start)}–${formatReadTime(end)}`;
}

// Whether a role's Time text holds a clock time ("4PM–8PM", "3:30
// pm", "10a–2p"), or is a side note ("float", "lead server") that belongs in
// the role's note. Migration 0168 moves notes with the same rule in SQL.
export const hasClockTime = (text: string) => readTimes(text).length > 0;

// The stretch of the day a role's typed time covers ("3PM–12AM" → 15:00 to
// midnight; "7AM" → 7AM to midnight), for who can work it. Null when
// it has no time.
export function roleWindow(time: string): Span | null {
  const times = readTimes(time);
  if (!times.length) return null;
  const minutes = (value: ReadTime) => {
    const hour = value.meridiem ? (value.hour % 12) + (value.meridiem === "PM" ? 12 : 0) : value.hour;
    return hour * 60 + value.minute;
  };
  const start = minutes(withMeridiem(times[0], times.find((each) => each.meridiem), true));
  if (times.length === 1) return [start, DAY];
  const end = minutes(withMeridiem(times[times.length - 1], [...times].reverse().find((each) => each.meridiem), false));
  return [start, end > start ? end : DAY];
}

const clockOf = (value: ReadTime) => {
  const hour = value.meridiem ? (value.hour % 12) + (value.meridiem === "PM" ? 12 : 0) : value.hour;
  return `${String(hour).padStart(2, "0")}:${String(value.minute).padStart(2, "0")}`;
};

// A role's typed time as a start and an end ("5PM–11PM" → 17:00 and 23:00),
// for the event page's Shift boxes; "" where it has none ("7AM" has no end).
export function roleTimes(time: string): { start: string; end: string } {
  const times = readTimes(time);
  if (!times.length) return { start: "", end: "" };
  return {
    start: clockOf(withMeridiem(times[0], times.find((each) => each.meridiem), true)),
    end: times.length === 1 ? "" : clockOf(withMeridiem(times[times.length - 1], [...times].reverse().find((each) => each.meridiem), false)),
  };
}

// The start and end a role's typed time says were worked, past midnight too
// ("7PM–2" → 19:00 and 02:00). A side without AM or PM is the nearest such time
// to the other one: the first after the start, the last before the end. "" for a
// side it doesn't say, and for both when neither says AM or PM ("7–3").
export function clockSpan(time: string): { start: string; end: string } {
  const times = readTimes(time);
  if (!times.length) return { start: "", end: "" };
  const [first, last] = [times[0], times[times.length - 1]];
  const known = (value: ReadTime) => Boolean(value.meridiem) || value.hour > 12 || value.hour === 0;
  if (times.length === 1) return { start: known(first) ? clockOf(first) : "", end: "" };
  if (!known(first) && !known(last)) return { start: "", end: "" };
  const minutes = (value: ReadTime) => Number(clockOf(value).slice(0, 2)) * 60 + value.minute;
  const nearest = (value: ReadTime, away: (minute: number) => number): ReadTime =>
    (["AM", "PM"] as const).map((meridiem) => ({ ...value, meridiem }))
      .sort((a, b) => away(minutes(a)) - away(minutes(b)))[0];
  // How long after another time one comes, a whole day when they are the same.
  const after = (from: number, to: number) => ((to - from + DAY - 1) % DAY) + 1;
  const start = known(first) ? first : nearest(first, (minute) => after(minute, minutes(last)));
  const end = known(last) ? last : nearest(last, (minute) => after(minutes(start), minute));
  return clockOf(start) === clockOf(end) ? { start: clockOf(start), end: "" } : { start: clockOf(start), end: clockOf(end) };
}

// The other way round: a start and an end (HH:mm) as a role's time.
export function roleTimeText(start: string, end: string) {
  const read = (value: string) => formatReadTime({ hour: Number(value.slice(0, 2)) % 12 || 12, minute: Number(value.slice(3, 5)), meridiem: Number(value.slice(0, 2)) < 12 ? "AM" : "PM" });
  return `${read(start)}–${read(end)}`;
}

// The bookings a role's person has on other events at the same time.
export const otherBookings = (role: Pick<SheetRole, "eventId" | "conflicts">) =>
  (role.conflicts ?? []).filter((conflict) => conflict.eventId !== role.eventId);

// The names in a typed person: "Ian or John", "Seb?", "Ana / Bo".
export const typedNames = (value: string) =>
  value.split(/\s*(?:,|\/|&|\+|\bor\b|\band\b)\s*/i).map((name) => name.replace(/\?+/g, "").trim().toLowerCase()).filter(Boolean);

// Whether a role counts for a person in the Person filter: they fill it, or the
// typed person names them by full or first name ("Ian or John" counts for Ian).
export function roleIsFor(role: Pick<SheetRole, "assigneeId" | "personName">, person: SchedulePerson) {
  if (role.assigneeId) return role.assigneeId === person.id;
  const full = person.name.trim().toLowerCase();
  const first = full.split(/\s+/)[0];
  return typedNames(role.personName).some((name) => name === full || name === first);
}

// The staff member a typed person links to: an exact (case-insensitive) match
// of one active person's name.
export function matchPerson(value: string, staff: SchedulePerson[]) {
  const typed = value.trim().toLowerCase();
  if (!typed) return null;
  const matches = staff.filter((person) => person.name.trim().toLowerCase() === typed);
  return matches.length === 1 ? matches[0] : null;
}

// A collapsed staffing sheet row's one line: how many roles have someone
// (short while any role has no one; the open row counts the same way), then
// the event's phases, or none for an internal event, which says Internal
// instead.
export function collapsedRowSummary(event: Pick<SheetEvent, "phases" | "internal"> & { roles: Pick<SheetRole, "name">[] }) {
  const filled = event.roles.filter((role) => role.name).length;
  return {
    filled,
    total: event.roles.length,
    short: filled < event.roles.length,
    internal: event.internal,
    phases: event.internal ? [] : event.phases,
  };
}
