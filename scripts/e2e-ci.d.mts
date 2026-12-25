import type { TestTiming, TimingRecord } from "./e2e-timings.mjs";
export type NamedTest = TestTiming & { spec: string };
export const DEFAULT_LIMIT_MINUTES: number;
export function limitMinutes(value: string | undefined): number;
export type PlaywrightRun = { shard: string | undefined; args: string[]; repeat?: boolean };
export function playwrightRuns(args: string[], options?: { shard?: string; lanePasses?: number }): PlaywrightRun[];
export function readOutcome(record: TimingRecord | null): { failed: NamedTest[]; cutOff: NamedTest[]; notRun: number; keep: boolean };
export function limitAnnotation(options: { minutes: number; cutOff: NamedTest[]; notRun: number }): string;
export function laneFailure(options: { failed: NamedTest[]; repeat?: boolean }): { annotation: string; summary: string };
