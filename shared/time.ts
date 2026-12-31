// Times are stored in UTC and shown in America/New_York (design principle 8).
export const BUSINESS_TIME_ZONE = "America/New_York";

// Stored HH:mm values are already New York wall time. Instants must first be
// converted to that zone; neither display depends on the viewer's device.
export function formatBusinessTime(value: string | null | undefined): string {
  if (!value) return "";
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return value;
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}

export function formatBusinessInstant(value: string | Date | null | undefined): string {
  if (!value) return "";
  const instant = value instanceof Date ? value : new Date(value);
  return Number.isNaN(instant.getTime()) ? "" : formatBusinessTime(utcToBusinessTime(instant).time);
}

export function formatBusinessDateTime(value: string | Date | null | undefined): string {
  if (!value) return "";
  const instant = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(instant.getTime())) return "";
  return `${formatBusinessDate(instant)}, ${formatBusinessInstant(instant)}`;
}

// Every date the app shows reads "Dec 11, 2026". A date-only value
// ("2026-12-11") is a calendar date and never shifts with a time zone; an instant
// shows its New York date. Anything else (already formatted text, a typed note)
// comes back unchanged, so formatting twice is harmless.
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function calendarDate(value: string | Date): { year: number; month: number; day: number } | null {
  const text = value instanceof Date ? null : value.trim();
  const match = text === null ? null : DATE_ONLY.exec(text);
  if (match) {
    const [year, month, day] = match.slice(1).map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    return check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? { year, month, day } : null;
  }
  if (text !== null && !/^\d{4}-\d{2}-\d{2}T/.test(text)) return null;
  const instant = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(instant.getTime())) return null;
  const [year, month, day] = wallClock(instant).date.split("-").map(Number);
  return { year, month, day };
}

export function formatBusinessDate(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = calendarDate(value);
  if (!date) return value instanceof Date ? "" : value;
  return `${MONTHS[date.month - 1]} ${date.day}, ${date.year}`;
}

// A date in a sentence, its month in full: "December 11, 2026".
export function formatBusinessLongDate(value: string): string {
  const date = calendarDate(value);
  return date ? `${MONTH_NAMES[date.month - 1]} ${date.day}, ${date.year}` : value;
}

// A stored date or time that reached the screen as plain text (a
// table cell) in the shared format: "2026-12-08" reads "Dec 8, 2026", an
// instant "Dec 8, 2026, 6:00 PM" and "23:00" "11:00 PM". Other text is unchanged.
export const STORED_DATE_OR_TIME = /^(\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}.*)?|\d{2}:\d{2}(:\d{2})?)$/;
export function formatStoredValue(text: string): string {
  const value = text.trim();
  if (!STORED_DATE_OR_TIME.test(value)) return text;
  if (DATE_ONLY.test(value)) return formatBusinessDate(value);
  if (value.includes("T")) return formatBusinessDateTime(value) || text;
  return formatBusinessTime(value.slice(0, 5));
}

// A short weekday before the date ("Fri, Dec 11, 2026"), where a schedule needs it.
export function formatBusinessWeekdayDate(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = calendarDate(value);
  if (!date) return value instanceof Date ? "" : value;
  const weekday = WEEKDAYS[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()];
  return `${weekday}, ${formatBusinessDate(`${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`)}`;
}

// A text with clock times, written so that no line of it breaks inside one: the
// space before AM or PM and the one before a dash hold, so "6:00 PM – 10:00 PM"
// stays whole or breaks after its dash.
export function wholeTimes(text: string): string {
  return text.replace(/(\d)\s(?=[ap]\.?m\b)/gi, "$1\u00a0").replace(/\s(?=[–—-]\s)/g, "\u00a0");
}

// A month heading ("December 2026") for "YYYY-MM" or a date in that month.
export function formatBusinessMonth(value: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  const month = match ? Number(match[2]) : 0;
  return match && month >= 1 && month <= 12 ? `${MONTH_NAMES[month - 1]} ${match[1]}` : value;
}

// A date written out for a client document ("December 11, 2026"), such as the
// event date filled into a proposal draft.
export function formatLongDate(value: string): string {
  const date = calendarDate(value);
  return date ? `${MONTH_NAMES[date.month - 1]} ${date.day}, ${date.year}` : value;
}

// A formatted date without its year ("Thu, Nov 12"), where the page says which.
export const withoutYear = (text: string) => text.replace(/, \d{4}$/, "");

// The calendar date of "now" in New York ("2026-12-11").
export const businessToday = (now = new Date()) => wallClock(now).date;

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

// The numbers of one formatted text, "12/11/2026, 18:05:00". A list asks for the
// date of each of its rows, and formatToParts takes about twice as long.
function wallClock(instant: Date) {
  const [month, day, year, hour, minute, second] = parts.format(instant).match(/\d+/g)!;
  return {
    date: `${year}-${month}-${day}`,
    time: `${hour}:${minute}`,
    utcMs: Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)),
  };
}

// The calendar date `days` after a "YYYY-MM-DD" date. Calendar arithmetic, so a
// New York day that is 23 or 25 hours long still moves exactly one date.
export function addLocalDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

const DAY_MS = 24 * 60 * 60_000;

// Every UTC instant that shows as this New York wall-clock date ("2026-10-30") and
// time ("18:30"), earliest first: none for a time skipped when clocks spring
// forward (or an impossible date), two for a time repeated when they fall back.
function businessInstants(date: string, time: string): number[] {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offset = (ms: number) => wallClock(new Date(ms)).utcMs - ms;
  // A wall-clock time can only take the offset in force a day before or after it.
  const candidates = [...new Set([offset(asUtc - DAY_MS), offset(asUtc + DAY_MS)])]
    .map((value) => asUtc - value)
    .filter((instant) => {
      const shown = wallClock(new Date(instant));
      return shown.date === date && shown.time === time;
    });
  return candidates.sort((a, b) => a - b);
}

// Whether a New York wall-clock date and time happens at all (March 8, 2026 02:30
// doesn't: clocks jump from 02:00 to 03:00).
export const isBusinessTime = (date: string, time: string) =>
  businessInstants(date, time).length > 0;

// The UTC instant for a New York wall-clock date ("2026-10-30") and time ("18:30").
// A time that happens twice when clocks fall back takes its first (daylight time)
// occurrence. Throws for a time that doesn't happen; check isBusinessTime first
// when the time comes from a person.
export function businessTimeToUtc(date: string, time: string): Date {
  const [first] = businessInstants(date, time);
  if (first === undefined)
    throw new RangeError(`${date} ${time} doesn't exist in ${BUSINESS_TIME_ZONE}.`);
  return new Date(first);
}

// The New York wall-clock date and time of a UTC instant.
export function utcToBusinessTime(instant: Date) {
  const { date, time } = wallClock(instant);
  return { date, time };
}

// A time typed into a time box as a stored "HH:mm" wall time, or null
// when it can't be read. Understands "7" and "19" (24-hour), "7pm", "7 p.m.",
// "7:30 PM", "730pm", "19:30", "noon" and "midnight".
// The times a time box suggests: every interval minutes from
// 12:00 AM, as stored HH:mm values.
export function timeSuggestions(intervalMinutes: number): string[] {
  const step = Math.max(1, Math.min(60, Math.round(intervalMinutes) || 15));
  const times: string[] = [];
  for (let minutes = 0; minutes < 24 * 60; minutes += step)
    times.push(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
  return times;
}

// A time box is an hour box (1-12), a minute box and AM | PM. These
// turn a stored "HH:mm" into those parts and back. The stored value never
// changes shape, so the calendar, Google Calendar sync and DST stay as they are.
export type TimeParts = { hour: string; minute: string; period: "AM" | "PM" | "" };

export function splitTime(value: string | null | undefined): TimeParts {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return { hour: "", minute: "", period: "" };
  const hour = Number(match[1]);
  return { hour: String(hour % 12 || 12), minute: match[2], period: hour < 12 ? "AM" : "PM" };
}

// Which part of a typed time is wrong: "hour" (not 1-12), "minute" (not
// 00-59), or null when the part is fine or still empty.
export function badTimePart(parts: TimeParts): "hour" | "minute" | null {
  const hour = parts.hour.trim();
  const minute = parts.minute.trim();
  if (hour && (!/^\d{1,2}$/.test(hour) || Number(hour) < 1 || Number(hour) > 12)) return "hour";
  if (minute && (!/^\d{1,2}$/.test(minute) || Number(minute) > 59)) return "minute";
  return null;
}

// The stored "HH:mm" for complete parts, "" when every part is empty, and null
// when a part is missing or wrong. 12 AM is 00:00 and 12 PM is 12:00.
export function joinTime(parts: TimeParts): string | null {
  const hour = parts.hour.trim();
  const minute = parts.minute.trim();
  if (!hour && !minute && !parts.period) return "";
  if (!hour || !minute || !parts.period || badTimePart(parts)) return null;
  const hours = (Number(hour) % 12) + (parts.period === "PM" ? 12 : 0);
  return `${String(hours).padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

// The minutes a minute box suggests: every interval minutes from :00, with the
// business's interval clamped to 5-30 so the list stays short
// (15 gives 00, 15, 30, 45). Any other minute can still be typed.
export function minuteSuggestions(intervalMinutes: number): string[] {
  const step = Math.max(5, Math.min(30, Math.round(intervalMinutes) || 15));
  const minutes: string[] = [];
  for (let minute = 0; minute < 60; minute += step) minutes.push(String(minute).padStart(2, "0"));
  return minutes;
}

export function parseTimeText(text: string): string | null {
  const value = text.trim().toLowerCase().replace(/\s+/g, " ").replace(/\./g, "");
  if (value === "noon") return "12:00";
  if (value === "midnight") return "00:00";
  const match = /^(\d{1,2})(?::?(\d{2}))? ?(am|pm|a|p)?$/.exec(value);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? "0");
  const period = match[3]?.[0];
  if (minute > 59) return null;
  if (period) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (period === "p" ? 12 : 0);
  } else if (hour > 23) return null;
  // A bare 1–11 with no AM/PM is an evening time (events run evenings):
  // "7" and "7:30" are 7 and 7:30 PM. A leading zero ("07:30") or 0 and
  // 12–23 keep the 24-hour clock; mornings are typed with "am".
  else if (hour >= 1 && hour <= 11 && !match[1].startsWith("0")) hour += 12;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
