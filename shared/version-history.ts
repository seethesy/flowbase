import { z } from "zod";
import { id, timestamp } from "./schema-primitives";
import { businessToday, formatBusinessDate, formatBusinessInstant, utcToBusinessTime } from "./time";

// A note's version history. Every save of its text keeps the text it left: a
// Company note's in its audit rows, a personal note's in rows of its own that
// only its author reads. Consecutive saves by the same person with no gap over
// 30 minutes are one sitting, and the sitting's version is the text at its end.
// The note's creation and each restore are entries of their own. A rename, a
// pin or a delete changes no text, so it isn't a version.

export const SITTING_GAP_MS = 30 * 60_000;
// Entries per page of a history list.
export const VERSION_PAGE_SIZE = 20;

export const versionKinds = ["create", "edit", "restore"] as const;
export type VersionKind = (typeof versionKinds)[number];

// One saved row, as the history reads it.
export type VersionRow = {
  id: string;
  at: string;
  actorId: string | null;
  actorName: string | null;
  kind: VersionKind;
  // The time of the version a restore brought back.
  restoredFrom?: string | null;
};

export const versionEntrySchema = z.object({
  // The newest row of the entry: its version's id.
  id,
  kind: z.enum(versionKinds),
  actorId: id.nullable(),
  actorName: z.string().nullable(),
  // The first and last save of the sitting (the same for a single change).
  from: timestamp,
  to: timestamp,
  saves: z.number().int().positive(),
  restoredFrom: timestamp.nullable(),
});
export type VersionEntry = z.infer<typeof versionEntrySchema>;

// One version's text, read-only. Null: the note was empty.
export const versionContentSchema = z.object({ id, at: timestamp, content: z.unknown() });
export type VersionContent = z.infer<typeof versionContentSchema>;

// Restoring a version saves it as a new save, version-checked like any save.
export const versionRestoreSchema = z
  .object({ updatedAt: timestamp, force: z.boolean().optional() })
  .strict();
export type VersionRestore = z.infer<typeof versionRestoreSchema>;

const joins = (newer: VersionRow, older: VersionRow) =>
  newer.kind === "edit" && older.kind === "edit" && newer.actorId === older.actorId &&
  Date.parse(newer.at) - Date.parse(older.at) <= SITTING_GAP_MS;

// Rows newest first, grouped into entries newest first. Only an unbroken run of
// one person's edits joins.
export function groupSittings(rows: VersionRow[]): VersionEntry[] {
  const entries: VersionEntry[] = [];
  let previous: VersionRow | null = null;
  for (const row of rows) {
    const last = entries[entries.length - 1];
    if (last && previous && joins(previous, row)) {
      last.from = row.at;
      last.saves += 1;
    } else {
      entries.push({
        id: row.id, kind: row.kind, actorId: row.actorId, actorName: row.actorName,
        from: row.at, to: row.at, saves: 1, restoredFrom: row.restoredFrom ?? null,
      });
    }
    previous = row;
  }
  return entries;
}

// A day as the notes screens name it: "Today", "Dec 14", or "Dec 14, 2025" in
// another year. New York time, as everywhere.
const dayOf = (value: string) => utcToBusinessTime(new Date(value)).date;
function noteDay(value: string, now: Date): string {
  const today = businessToday(now);
  if (dayOf(value) === today) return "Today";
  const date = formatBusinessDate(value);
  return dayOf(value).slice(0, 4) === today.slice(0, 4) ? date.replace(/, \d{4}$/, "") : date;
}

// When a note last changed, in a list: "2:14 PM" today, else the day.
export const noteChangedAt = (value: string, now = new Date()): string =>
  dayOf(value) === businessToday(now) ? formatBusinessInstant(value) : noteDay(value, now);

// The footer's "Saved at …": "2:14 PM" today, else "10:40 AM, Dec 14".
export const noteSavedAt = (value: string, now = new Date()): string =>
  dayOf(value) === businessToday(now) ? formatBusinessInstant(value) : `${formatBusinessInstant(value)}, ${noteDay(value, now)}`;

// One moment of a note's history: "Today, 2:14 PM" or "Dec 14, 10:40 AM".
export const versionTime = (value: string, now = new Date()): string => `${noteDay(value, now)}, ${formatBusinessInstant(value)}`;

// A sitting's span: "Today, 2:02 – 2:14 PM", one time for a single save, both
// days when it crosses midnight.
export function sittingTime(entry: Pick<VersionEntry, "from" | "to">, now = new Date()): string {
  if (dayOf(entry.from) !== dayOf(entry.to)) return `${versionTime(entry.from, now)} – ${versionTime(entry.to, now)}`;
  const [start, end] = [formatBusinessInstant(entry.from), formatBusinessInstant(entry.to)];
  if (start === end) return versionTime(entry.from, now);
  // One AM or PM when both times share it.
  const from = start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start;
  return `${noteDay(entry.from, now)}, ${from} – ${end}`;
}
