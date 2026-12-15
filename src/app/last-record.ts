// The editor's Page menu opens a record page (an event, a
// client…) on the record this person viewed last on this device, else the
// newest one. Kept per browser; storage can be unavailable (private mode).

export const recordKinds = ["events", "clients", "venues", "vendors", "staff", "inventory", "proposals"] as const;
export type RecordPageKind = (typeof recordKinds)[number];

const KEY = "flowbase.last-records";
const RECORD_PATH = new RegExp(`^/(${recordKinds.join("|")})/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:/|$)`, "i");

function read(): Partial<Record<RecordPageKind, string>> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Partial<Record<RecordPageKind, string>>) : {};
  } catch {
    return {};
  }
}

// The record a path shows, if it is a record page.
export function recordOf(pathname: string): { kind: RecordPageKind; id: string } | null {
  const match = RECORD_PATH.exec(pathname);
  return match ? { kind: match[1].toLowerCase() as RecordPageKind, id: match[2].toLowerCase() } : null;
}

export function rememberRecord(pathname: string) {
  const record = recordOf(pathname);
  if (!record) return;
  const stored = read();
  if (stored[record.kind] === record.id) return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...stored, [record.kind]: record.id }));
  } catch {
    // Not remembered; the newest record opens instead.
  }
}

export const lastRecord = (kind: RecordPageKind): string | null => read()[kind] ?? null;
