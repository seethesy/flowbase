import type { BusinessDefaults } from "../../../shared/settings";

// Company settings › Connections › Usage's limits: storage is entered in GB
// and stored in bytes (1 GB = 1024³ bytes, so 100 GB is 107,374,182,400); the
// other limits are counts with their unit beside the box.
export type LimitKey = keyof BusinessDefaults["freeTierLimits"];
export const GB = 1024 ** 3;
export const limitFields: readonly { key: LimitKey; label: string; unit: string; gb: boolean }[] = [
  { key: "workerRequests", label: "Worker Requests", unit: "per day", gb: false },
  { key: "dbQueries", label: "Database Queries", unit: "per day", gb: false },
  { key: "storageBytes", label: "Supabase Storage", unit: "GB", gb: true },
  { key: "supabaseBytes", label: "Supabase Database", unit: "GB", gb: true },
  { key: "githubMinutes", label: "GitHub Actions Minutes", unit: "per month", gb: false },
];

// What a limit's box shows: GB with up to two decimals, or the count.
export const limitText = (field: { gb: boolean }, value: number) =>
  field.gb ? String(Math.round((value / GB) * 100) / 100) : String(value);

// The stored value for a box's text, or null when it isn't a positive number.
export function limitValue(field: { gb: boolean }, text: string): number | null {
  const number = Number(text.trim());
  if (text.trim() === "" || !Number.isFinite(number) || number <= 0) return null;
  const value = Math.round(field.gb ? number * GB : number);
  return value > 0 ? value : null;
}
