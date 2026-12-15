import type { S3Client, S3ListEntry } from "./s3.ts";

// Nightly backup of uploaded files, run by the ops backup job through
// scripts/backup-files.mjs, never by the Worker. Copies every object in the
// production files bucket that is new or changed since the last run to the
// off-site bucket under `files/<key>`. It never deletes: a file deleted in
// Flowbase stays in the backup until the off-site bucket's own lock and lifecycle
// rule expire it. Imports name the .ts file because Node runs this module directly.

export const FILES_BACKUP_PREFIX = "files/";

export type FilesBackupReport = {
  seen: number;
  copied: number;
  skipped: number;
  failed: { key: string; reason: string }[];
};

// A plain single-part upload's ETag is the MD5 of its bytes, on Supabase Storage
// and the off-site bucket alike. A multipart ETag ("<md5>-<parts>") or none at all can't be
// compared across the two, so size alone decides then.
const MD5_ETAG = /^[0-9a-f]{32}$/i;
export function unchanged(source: S3ListEntry, backup: S3ListEntry | undefined) {
  if (!backup || backup.size !== source.size) return false;
  if (source.etag && backup.etag && MD5_ETAG.test(source.etag) && MD5_ETAG.test(backup.etag))
    return source.etag.toLowerCase() === backup.etag.toLowerCase();
  return true;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : "unknown error");

export async function backupFiles(options: {
  source: S3Client;
  target: S3Client;
  prefix?: string;
  progress?: (line: string) => void;
}): Promise<FilesBackupReport> {
  const { source, target, prefix = FILES_BACKUP_PREFIX } = options;
  const report: FilesBackupReport = { seen: 0, copied: 0, skipped: 0, failed: [] };

  // What the backup already holds, from one listing of the prefix.
  const backedUp = new Map<string, S3ListEntry>();
  let token: string | undefined;
  do {
    const page = await target.list(token, prefix);
    token = page.next;
    for (const entry of page.objects) backedUp.set(entry.key, entry);
  } while (token);

  // One source listing page at a time, one object's bytes at a time.
  do {
    const page = await source.list(token);
    token = page.next;
    for (const entry of page.objects) {
      report.seen += 1;
      if (unchanged(entry, backedUp.get(prefix + entry.key))) {
        report.skipped += 1;
        continue;
      }
      try {
        const object = await source.get(entry.key);
        if (!object) throw new Error("disappeared from the source while copying");
        await target.put(prefix + entry.key, object.bytes, object.contentType);
        report.copied += 1;
      } catch (error) {
        report.failed.push({ key: entry.key, reason: reason(error) });
        options.progress?.(`Failed: ${entry.key} (${reason(error)})`);
      }
    }
  } while (token);
  return report;
}

export function formatFilesReport(report: FilesBackupReport): string {
  const lines = [
    `Files: ${report.seen} seen, ${report.copied} copied, ${report.skipped} unchanged, ${report.failed.length} failed.`,
  ];
  for (const { key, reason: why } of report.failed) lines.push(`  failed: ${key} (${why})`);
  return lines.join("\n");
}
