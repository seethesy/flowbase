// Nightly backup of uploaded files: copies new and changed objects in
// the production files bucket to the off-site R2 bucket under files/<key>, and
// never deletes. scripts/backup.sh runs it after the database backup; see
// docs/restore.md. Needs Node 22.18 or newer, which runs the TypeScript modules
// it imports directly (no npm install in the ops job).
//
// Usage: node scripts/backup-files.mjs [--summary <file>]
// --summary writes {"seen","copied","skipped","failed"} counts as JSON there.
//
// Environment:
//   SUPABASE_S3_ENDPOINT, SUPABASE_S3_REGION                 the production Storage S3 endpoint
//   SUPABASE_S3_ACCESS_KEY_ID, SUPABASE_S3_SECRET_ACCESS_KEY  a key that can read the files bucket
//   FILES_BUCKET                                             default files
//   OFFSITE_R2_ACCOUNT_ID, OFFSITE_R2_ACCESS_KEY_ID, OFFSITE_R2_SECRET_ACCESS_KEY
//   OFFSITE_BUCKET                                           default flowbase-backups
// Exits 1 when a setting is missing, a listing fails, or any file failed to copy.
import { writeFileSync } from "node:fs";
import { s3Client } from "../worker/attachments/s3.ts";
import { backupFiles, formatFilesReport } from "../worker/attachments/files-backup.ts";

function required(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function filesBackupTargets(env) {
  return {
    source: {
      endpoint: required(env, "SUPABASE_S3_ENDPOINT"),
      region: required(env, "SUPABASE_S3_REGION"),
      bucket: env.FILES_BUCKET?.trim() || "files",
      accessKeyId: required(env, "SUPABASE_S3_ACCESS_KEY_ID"),
      secretAccessKey: required(env, "SUPABASE_S3_SECRET_ACCESS_KEY"),
    },
    target: {
      endpoint: `https://${required(env, "OFFSITE_R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
      region: "auto",
      bucket: env.OFFSITE_BUCKET?.trim() || "flowbase-backups",
      accessKeyId: required(env, "OFFSITE_R2_ACCESS_KEY_ID"),
      secretAccessKey: required(env, "OFFSITE_R2_SECRET_ACCESS_KEY"),
    },
  };
}

const args = process.argv.slice(2);
const summaryAt = args.indexOf("--summary");
const summaryFile = summaryAt === -1 ? undefined : args[summaryAt + 1];
let exitCode = 1;
try {
  const { source, target } = filesBackupTargets(process.env);
  const report = await backupFiles({
    source: s3Client(source),
    target: s3Client(target),
    progress: (line) => console.log(line),
  });
  console.log(formatFilesReport(report));
  if (summaryFile)
    writeFileSync(summaryFile, JSON.stringify({
      seen: report.seen, copied: report.copied, skipped: report.skipped, failed: report.failed.length,
    }));
  exitCode = report.failed.length ? 1 : 0;
} catch (error) {
  console.error(`File backup failed: ${error instanceof Error ? error.message : "unknown error"}`);
}
process.exit(exitCode);
