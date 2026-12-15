// Types for scripts/backup-run.mjs, so tests can import it.
type Env = Record<string, string | undefined>;
export function expectedCounts(directory?: URL): { tables: number; migrations: number };
export function reportBody(env: Env, now?: Date): {
  runId: string;
  startedAt: string | undefined;
  finishedAt: string;
  status: "passed" | "failed";
  dumpBytes: number;
  restore: "passed" | "failed" | "skipped";
  tables: number | null;
  expectedTables: number | null;
  migrations: number | null;
  expectedMigrations: number | null;
  filesCopied: number;
  filesFailed: number;
  error: string;
};
export function sendReport(
  env: Env,
  fetcher?: (url: string, init: RequestInit) => Promise<Response>,
): Promise<string | null>;
