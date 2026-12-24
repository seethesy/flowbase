// Types for scripts/check-backup-age.mjs, so tests can import it.
export type BackupVerdict = { ok: boolean; message: string };
export const MAX_AGE_HOURS: number;
export const RUNS_URL: string;
export function ageText(ms: number): string;
export function judgeBackup(runs: unknown, now: number): BackupVerdict;
export function checkBackupAge(options?: {
  token?: string;
  now?: number;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}): Promise<BackupVerdict>;
