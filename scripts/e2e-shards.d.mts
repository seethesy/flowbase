export type WeightSplit = { shards: { shard: number; specs: string[]; weight: number }[]; oversized: string[] };
export type Shard = { shard: number; specs: string[]; tests: number };
export type Split = { shards: Shard[]; oversized: string[] };
export function countTests(source: string): number;
export function testCounts(specs: string[], root?: string): Map<string, number>;
export function splitByWeight(files: string[], count: number, weights: Map<string, number>): WeightSplit;
export function splitSpecs(specs: string[], count: number, counts?: Map<string, number>): Split;
export function formatSplit(split: Split): string;
