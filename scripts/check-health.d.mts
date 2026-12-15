// Types for scripts/check-health.mjs, so tests can import it.
export const DEFAULT_URL: string;
export function checkHealth(options?: {
  url?: string;
  attempts?: number;
  delayMs?: number;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<unknown>;
  log?: (line: string) => void;
}): Promise<{ ok: boolean; attempts: number; status: string }>;
