// Shared freshness (ADR-11). After a write commits, the Worker sends
// a "changed" ping on one Supabase Realtime broadcast channel. The ping carries
// no record data; each open screen refetches what it shows through the API,
// which applies the reader's own access rules. The channel is private:
// a browser joins it with its staff session's access token, the
// policies on realtime.messages (drizzle/0142) let only active staff listen and
// nobody send, and only the Worker's secret key broadcasts.
export const CHANGES_CHANNEL = "flowbase-changes";
export const CHANGED_EVENT = "changed";
// While Realtime is unavailable, visible screens refetch on this interval.
export const POLL_FALLBACK_MS = 30_000;

// The parts of the app a write can change. A ping names the areas
// its write changed, and an open screen refetches only the data under them.
export const changeAreas = [
  "leads",
  "clients",
  "events",
  // An event's pull list lines (a check, a line's details), so a
  // check refetches only the screens that show pull lines.
  "pull-lists",
  "proposals",
  "approvals",
  "sales",
  "communications",
  "inventory",
  "vendors",
  "kitchen",
  "tasks",
  "production",
  "documents",
  // Notes docs, wherever they show.
  "notes",
  // An event's or a lead's Company notes, which their lists and the kitchen
  // event menu show too: a note saves as it is typed, so its ping refetches
  // only the screens that show it.
  "record-notes",
  // The Marketing heading's own records: designs, orders, influencers, socials
  // and its tabs' notes.
  "marketing",
  "staff",
  "time",
  // Pay rates and the pay schedule, worked hours and payroll.
  "pay",
  "users",
  "settings",
  "layout",
  "copy",
] as const;
export type ChangeArea = (typeof changeAreas)[number];
export const isChangeArea = (value: unknown): value is ChangeArea =>
  typeof value === "string" && (changeAreas as readonly string[]).includes(value);

// The only payload a ping may carry: when the write committed, the names of the
// areas it changed, and the random id of the browser tab that saved (
// that tab already shows its own change, so it skips the refetch). Never record
// ids, names or other fields — every signed-in staff member hears every ping,
// whatever they may read. (A change to something only one person may know of,
// their personal note, is pinged on that person's own topic instead.) A ping without `areas` (an older Worker, or a write no
// area covers) means "anything may have changed".
export type ChangedPing = { at: string; areas?: ChangeArea[]; origin?: string };

// Each browser tab sends a random id of its own with its API requests
// (src/services/auth.ts), and the Worker hands it on in the write's ping. It
// names a tab, not a person or a record.
export const CLIENT_HEADER = "X-Flowbase-Client";
export const isClientId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value);

// The Worker answers a write with the areas it changed, so the browser that
// saved marks only those cached screens stale. Empty: nothing shared changed.
// Absent: unknown, so everything is marked stale.
export const CHANGED_AREAS_HEADER = "X-Changed-Areas";

// The areas a ping or header names, or null when it names none (anything may
// have changed). Unknown names are dropped, so a newer Worker's area never
// breaks an older browser; a list with only unknown names counts as none.
export function parseAreas(value: unknown): ChangeArea[] | null {
  const list =
    typeof value === "string"
      ? value.split(",").map((area) => area.trim()).filter(Boolean)
      : value;
  if (!Array.isArray(list)) return null;
  const known = list.filter(isChangeArea);
  return known.length || list.length === 0 ? [...new Set(known)] : null;
}
