// Types for scripts/renumber-migrations.mjs, so tests can import it.
import type { Journal, JournalEntry } from "./check-migration-order.mjs";
export class Stop extends Error {}
export type Snapshot = { id: string; prevId: string; version: string; dialect: string; tables: Record<string, unknown>; [key: string]: unknown };
export type Plan = {
  list: JournalEntry[];
  moved: { from: string; to: string }[];
  sharedTables: string[];
  journal: Journal;
  snapshot: Snapshot;
  snapshotPath: string;
};
export type Renumbered = Plan & { merging: boolean; changed: boolean; mentions: string[] };
export function statements(sql: string): string[];
export function additions(sqls: string[]): string[];
export function touchedTables(sqls: string[]): Set<string>;
export function mergeData(base: unknown, ours: unknown, theirs: unknown, conflicts: string[], path?: string[]): unknown;
export function plan(headCommit: string, otherCommit: string, cwd?: string, ref?: string | null): Plan;
export function renumber(cwd?: string): Renumbered;
export function report(result: Renumbered): string;
