import { useEffect, useState } from "react";
import { useAuth } from "../../app/auth";

// Rows per page: every list table offers 10, 25, 50 or 100 rows,
// 25 by default, remembered per person and per table on this device.
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

export const pageSizeKey = (userId: string, tableKey: string) => `flowbase.page-size.${userId}.${tableKey}`;

// Carry over the lead table's old per-person choice once for each
// overview. The new key always takes precedence after a person changes it.
export function migrateLeadPageSize(userId: string, tableKey: string) {
  try {
    const key = pageSizeKey(userId, tableKey);
    if (localStorage.getItem(key) !== null) return;
    const old = Number(localStorage.getItem(`flowbase.leads.page-size.${userId}`));
    if ((PAGE_SIZES as readonly number[]).includes(old)) localStorage.setItem(key, String(old));
  } catch {
    // Storage may be unavailable; the default still works.
  }
}

// The stored choice, or the default when there is none (or it isn't one of the
// sizes): the table's own default an Admin set in live edit, else 25.
export function readPageSize(userId: string, tableKey: string, fallback?: number): number {
  const base = fallback && (PAGE_SIZES as readonly number[]).includes(fallback) ? fallback : DEFAULT_PAGE_SIZE;
  try {
    const stored = Number(localStorage.getItem(pageSizeKey(userId, tableKey)));
    return (PAGE_SIZES as readonly number[]).includes(stored) ? stored : base;
  } catch {
    return base;
  }
}

export function writePageSize(userId: string, tableKey: string, size: number) {
  try {
    localStorage.setItem(pageSizeKey(userId, tableKey), String(size));
  } catch {
    // Storage full or blocked: the choice lasts until the page reloads.
  }
}

// The viewer's page size for one table, and a setter that remembers it.
export function usePageSize(tableKey: string, legacyLead = false, fallback?: number): [number, (size: number) => void] {
  const userId = useAuth()?.user.id ?? "anonymous";
  const read = () => {
    if (legacyLead) migrateLeadPageSize(userId, tableKey);
    return readPageSize(userId, tableKey, fallback);
  };
  const [size, setSize] = useState(read);
  useEffect(() => {
    if (legacyLead) migrateLeadPageSize(userId, tableKey);
    setSize(readPageSize(userId, tableKey, fallback));
  }, [userId, tableKey, legacyLead, fallback]);
  return [
    size,
    (next: number) => {
      setSize(next);
      writePageSize(userId, tableKey, next);
    },
  ];
}
