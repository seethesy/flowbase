// Types for scripts/check-migration-order.mjs, so tests can import it.
export type JournalEntry = { idx: number; version: string; when: number; tag: string; breakpoints: boolean };
export type Journal = { version: string; dialect: string; entries: JournalEntry[] };
export function migrationName(tag: string): string;
export function brokenEntries(head: Journal, files: string[]): string[];
export function changedMainEntries(base: Journal, head: Journal): string[];
export function outOfOrderMigrations(base: Journal, head: Journal): string[];
export function migrationProblems(base: Journal | null, head: Journal, files: string[]): string[];
