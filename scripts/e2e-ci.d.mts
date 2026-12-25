import type { TestTiming, TimingRecord } from "./e2e-timings.mjs";
export type NamedTest = TestTiming & { spec: string };
export const DEFAULT_LIMIT_MINUTES: number;
export function limitMinutes(value: string | undefined): number;
export function readOutcome(record: TimingRecord | null): { cutOff: NamedTest[]; notRun: number; keep: boolean };
export function limitAnnotation(options: { minutes: number; cutOff: NamedTest[]; notRun: number }): string;
