export type AreaMap = {
  smoke: string[];
  core: string[];
  skip: string[];
  full: string[];
  areas: Record<string, { paths: string[]; specs: string[] }>;
};
export type ShardEntry = { shard: number; specs: string; tests: number };
export type Selection = { mode: "skip" | "selected" | "full"; specs: string[]; shards: ShardEntry[] };
export const FULL_SHARDS: number;
export const TESTS_PER_SHARD: number;
export const MAX_SELECTED_SHARDS: number;
export function shardCount(tests: number): number;
export function shardMatrix(specs: string[], count: number, counts?: Map<string, number>): ShardEntry[];
export function fullSuite(specs: string[], counts?: Map<string, number>, count?: number): Selection;
export function globToRegExp(glob: string): RegExp;
export function listSpecs(root?: string): string[];
export function selectSpecs(changed: string[], map: AreaMap, options: { draft: boolean; specs: string[]; counts?: Map<string, number> }): Selection;
export function readMap(root?: string): AreaMap;
