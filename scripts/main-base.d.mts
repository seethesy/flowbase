// Types for scripts/main-base.mjs, so tests can import it.
export function mainRef(cwd?: string): string | null;
export function findMainBase(cwd?: string): { commit: string; where: string; missing?: undefined } | { missing: string; commit?: undefined };
export function mainBase(
  check: string,
  options?: { cwd?: string; env?: Record<string, string | undefined>; log?: (text: string) => void },
): string | null;
export function fileAt(commit: string, path: string, cwd?: string): string;
