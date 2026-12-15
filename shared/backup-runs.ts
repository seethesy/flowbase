import { z } from "zod";

// What the nightly backup job (scripts/backup.sh) posts to
// POST /api/ingest/backup-runs after each run: timings, sizes, counts and the
// restore check's result, never business data. and read the
// stored runs. Strict: an unknown field is refused, so the job can't send more
// than this by accident.
export const backupRunStatuses = ["passed", "failed"] as const;
// "skipped": there was no dump to check (pg_dump failed).
export const backupRestoreResults = ["passed", "failed", "skipped"] as const;

const count = z.number().int().nonnegative();

export const backupRunSchema = z
  .object({
    runId: z.uuid(),
    startedAt: z.iso.datetime({ offset: true }),
    finishedAt: z.iso.datetime({ offset: true }),
    // Every step passed: dump, restore check, encryption, both uploads, files.
    status: z.enum(backupRunStatuses),
    // Size of the plain dump in bytes, 0 when pg_dump failed.
    dumpBytes: count,
    restore: z.enum(backupRestoreResults),
    // What the throwaway restore holds, and what the checked-out commit expects.
    tables: count.nullable(),
    expectedTables: count.nullable(),
    migrations: count.nullable(),
    expectedMigrations: count.nullable(),
    // Uploaded files copied off-site by this run, and copies that failed.
    filesCopied: count,
    filesFailed: count,
    // Step names and short reasons only; empty when the run passed.
    error: z.string().max(1000),
  })
  .strict();
export type BackupRun = z.infer<typeof backupRunSchema>;
