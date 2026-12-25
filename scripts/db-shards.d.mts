export type TimingManifest = { runs: string[]; seconds: Record<string, number> };
export type DbShard = { shard: number; specs: string[]; seconds: number };
export type DbSplit = { shards: DbShard[]; median: number; missing: string[]; stale: string[]; oversized: string[] };
export const DB_MANIFEST: string;
export const DEFAULT_SECONDS: number;
export function listDbTests(root?: string): string[];
export function readDbManifest(root?: string): TimingManifest;
export function weigh(files: string[], manifest: TimingManifest): {
  weights: Map<string, number>;
  median: number;
  missing: string[];
  stale: string[];
};
export function splitDbTests(count: number, files?: string[], manifest?: TimingManifest): DbSplit;
export function formatSplit(split: DbSplit): string;
