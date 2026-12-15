// Types for scripts/verify.mjs, so tests can import it.
import type { TimingManifest } from "./e2e-shards.mjs";
import type { AreaMap } from "./select-e2e.mjs";
import type { Plan, TestSource } from "./select-tests.mjs";
export type Check = { name: string; phase: 1 | 2; command: string; args: string[] };
export type CheckResult = Check & { ok: boolean; seconds: number; output: string; log: string | null };
export function changedFiles(options?: { base?: string; cwd?: string }): { mergeBase: string; files: string[] };
export function verifyChecks(
  changed: string[],
  options: { tests: TestSource[]; map: AreaMap; specs: string[]; manifest: TimingManifest; exists?: (path: string) => boolean },
): { checks: Check[]; skipped: string[]; plan: Plan | null };
export function stateDir(cwd?: string): string;
export function passKey(cwd?: string): string | null;
export function hasPassed(kind: string, cwd?: string): boolean;
export function recordPass(kind: string, cwd?: string): void;
export function plain(text: string): string;
export function clip(text: string, max?: number): string;
export function run(check: Pick<Check, "name" | "command" | "args">, options?: { cwd?: string; logDir?: string; env?: NodeJS.ProcessEnv }): Promise<CheckResult>;
export function line(result: { ok: boolean; name: string; seconds: number }): string;
export function verify(options?: { base?: string; cwd?: string; out?: (text: string) => void }): Promise<{ ok: boolean; failed: string[] }>;
