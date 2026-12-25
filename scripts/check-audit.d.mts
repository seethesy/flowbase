export interface Advisory {
  id: string;
  package: string;
  severity: string;
  title: string;
  url?: string;
  nodes: string[];
}
export interface AllowlistEntry {
  id: string;
  package: string;
  path: string;
  reason: string;
  review: string;
}
export interface AuditResult {
  blocking: Advisory[];
  allowed: Advisory[];
  expired: (Advisory & { review: string })[];
  unused: AllowlistEntry[];
}
export const ALLOWLIST: string;
export function blockingAdvisories(report: unknown): Advisory[];
export function validateAllowlist(allowlist: AllowlistEntry[]): void;
export function checkAudit(report: unknown, allowlist: AllowlistEntry[], today: string): AuditResult;
export type AuditMode = "enforce" | "skip" | "report";
export type AuditState = { answered: false } | { answered: true; open: number; critical: number; high: number; expired: number };
export const LOCKFILE: string;
export function auditMode(run: { ci: boolean; event?: string; lockChanged: boolean | null }): AuditMode;
export function auditState(result: AuditResult): AuditState;
export function auditText(state: AuditState | null): string;
export function audit(options: { mode: AuditMode; fetchReport: () => unknown; allowlist: AllowlistEntry[]; today: string }): {
  exitCode: number;
  lines: string[];
  annotations: string[];
  state: AuditState | null;
};
