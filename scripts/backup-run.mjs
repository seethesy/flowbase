// Helpers for the nightly backup (scripts/backup.sh), so the shell script needs no
// jq. Never prints or sends business data.
//
//   node scripts/backup-run.mjs expected
//     Prints "<tables> <migrations>": the public tables in the committed Drizzle
//     snapshot and the migrations in drizzle/meta/_journal.json of this checkout,
//     which the restore check compares the restored dump with.
//   node scripts/backup-run.mjs report
//     Posts this run to Flowbase (POST /api/ingest/backup-runs) from the RUN_*
//     variables backup.sh sets. Never fails the backup: a missing setting or a
//     failed call prints a warning and exits 0.
import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const meta = new URL("../drizzle/meta/", import.meta.url);

export function expectedCounts(directory = meta) {
  const journal = JSON.parse(readFileSync(new URL("_journal.json", directory), "utf8"));
  const snapshots = readdirSync(directory)
    .filter((name) => /^\d+_snapshot\.json$/.test(name))
    .sort((a, b) => Number(a.split("_")[0]) - Number(b.split("_")[0]));
  const latest = snapshots.at(-1);
  if (!latest) throw new Error("No Drizzle snapshot found");
  const snapshot = JSON.parse(readFileSync(new URL(latest, directory), "utf8"));
  const tables = Object.keys(snapshot.tables ?? {}).filter((name) => name.startsWith("public.")).length;
  return { tables, migrations: journal.entries.length };
}

const count = (value) => (value === undefined || value === "" ? null : Number(value));

// The backup-runs body (shared/backup-runs.ts) from backup.sh's RUN_* variables.
export function reportBody(env, now = new Date()) {
  return {
    runId: env.RUN_ID || randomUUID(),
    startedAt: env.RUN_STARTED_AT,
    finishedAt: now.toISOString(),
    status: env.RUN_STATUS === "passed" ? "passed" : "failed",
    dumpBytes: count(env.RUN_DUMP_BYTES) ?? 0,
    restore: ["passed", "failed", "skipped"].includes(env.RUN_RESTORE) ? env.RUN_RESTORE : "failed",
    tables: count(env.RUN_TABLES),
    expectedTables: count(env.RUN_EXPECTED_TABLES),
    migrations: count(env.RUN_MIGRATIONS),
    expectedMigrations: count(env.RUN_EXPECTED_MIGRATIONS),
    filesCopied: count(env.RUN_FILES_COPIED) ?? 0,
    filesFailed: count(env.RUN_FILES_FAILED) ?? 0,
    error: (env.RUN_ERROR ?? "").slice(0, 1000),
  };
}

// Returns the warning to print, or null when Flowbase accepted the report.
export async function sendReport(env, fetcher = fetch) {
  const token = env.INGEST_TOKEN_BACKUP?.trim();
  if (!token) return "INGEST_TOKEN_BACKUP is not set; this run was not reported to Flowbase.";
  // The production address unless FLOWBASE_URL overrides it.
  const base = (env.FLOWBASE_URL?.trim() || "https://acecrm.cloud").replace(/\/+$/, "");
  try {
    const response = await fetcher(`${base}/api/ingest/backup-runs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(reportBody(env)),
      signal: AbortSignal.timeout(30_000),
    });
    if (response.ok) return null;
    return `Flowbase refused the backup report (${response.status}); the backup itself is unaffected.`;
  } catch (error) {
    const why = error instanceof Error ? error.name : "unknown error";
    return `Could not reach Flowbase to report this run (${why}); the backup itself is unaffected.`;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const command = process.argv[2];
  if (command === "expected") {
    const { tables, migrations } = expectedCounts();
    console.log(`${tables} ${migrations}`);
  } else if (command === "report") {
    const warning = await sendReport(process.env);
    console.log(warning ? `Warning: ${warning}` : "Reported this run to Flowbase.");
  } else {
    console.error("Usage: node scripts/backup-run.mjs expected|report");
    process.exit(2);
  }
}
