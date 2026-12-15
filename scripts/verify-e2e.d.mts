// Types for scripts/verify-e2e.mjs, so tests can import it.
import type { AreaMap } from "./select-e2e.mjs";
export const CI_DATABASE_URL: string;
export const POSTGRES_HELP: string;
export function localSelection(changed: string[], map: AreaMap, specs: string[]): { specs: string[]; broad: string[] };
export function database(env?: NodeJS.ProcessEnv): Promise<{ ok: true; url: string } | { ok: false; message: string }>;
export function chromium(env?: NodeJS.ProcessEnv): { ok: true; env: Record<string, string>; note?: string } | { ok: false; message: string };
export function needsBuild(): boolean;
export function failures(output: string): string;
export function verifyE2e(options?: { base?: string; list?: boolean; out?: (text: string) => void }): Promise<{ ok: boolean; specs: string[]; failed?: string[] }>;
