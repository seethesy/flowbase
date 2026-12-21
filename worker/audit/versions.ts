import { and, desc, eq, sql } from "drizzle-orm";
import { id } from "../../shared/schema-primitives";
import {
  groupSittings,
  VERSION_PAGE_SIZE,
  type VersionContent,
  type VersionEntry,
  type VersionRow,
} from "../../shared/version-history";
import type { DbLike } from "../db/client";
import { auditLog, users } from "../db/schema";
import { ApiError, notFound } from "../hono";
import type { Page } from "../records/core/paging";

// A note's version history (shared/version-history.ts groups its saved rows
// into sittings), from either place its versions are kept: a Company note's
// audit rows, read here, or a personal note's own rows
// (worker/records/notes/personal-versions.ts). Only the rows' kinds and times
// are read for the list; a version's text is read when it is opened.

const CHUNK = 200;
const invalidCursor = () => new ApiError(400, "INVALID_REQUEST", "That page of results is no longer valid. Reload the list.");

// Reads a note's rows older than `from` (a row's id), newest first.
export type ReadVersionRows = (from: string | undefined, limit: number) => Promise<VersionRow[]>;

// One page of entries (VERSION_PAGE_SIZE), newest first. The cursor is the
// oldest row of the page's last entry: an entry is complete once the next one
// has started, so rows are read in chunks until one more entry shows.
export async function pageVersions(read: ReadVersionRows, cursor?: string): Promise<Page<VersionEntry>> {
  if (cursor !== undefined && !id.safeParse(cursor).success) throw invalidCursor();
  const rows: VersionRow[] = [];
  let from = cursor;
  for (;;) {
    const chunk = await read(from, CHUNK);
    rows.push(...chunk);
    if (chunk.length < CHUNK || groupSittings(rows).length > VERSION_PAGE_SIZE) break;
    from = chunk[chunk.length - 1].id;
  }
  const entries = groupSittings(rows);
  const kept = entries.slice(0, VERSION_PAGE_SIZE);
  if (entries.length <= VERSION_PAGE_SIZE) return { rows: kept, next: null };
  const used = kept.reduce((total, entry) => total + entry.saves, 0);
  return { rows: kept, next: rows[used - 1].id };
}

const changedText = sql`(${auditLog.changes} -> 'content') is not null`;
const ofNote = (noteId: string) => and(eq(auditLog.entityType, "notes_doc"), eq(auditLog.entityId, noteId));

// A Company note's saved versions, from the audit rows that changed its text.
export const auditVersionRows = (db: DbLike, noteId: string): ReadVersionRows => async (from, limit) => {
  const rows = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      at: auditLog.createdAt,
      actorId: auditLog.createdBy,
      actorName: sql<string | null>`coalesce(nullif(${users.name}, ''), ${users.email})`,
      restoredFrom: sql<string | null>`${auditLog.changes} -> 'restoredFrom' ->> 'after'`,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.createdBy))
    .where(and(
      ofNote(noteId),
      changedText,
      from ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (select created_at, id from audit_log where id = ${from})` : undefined,
    ))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
  return rows.map(({ action, at, ...row }) => ({
    ...row,
    at: at.toISOString(),
    kind: action === "create" ? "create" : row.restoredFrom ? "restore" : "edit",
  }));
};

// The text a Company note had after one of its audit rows (a version's id).
export async function readAuditVersion(db: DbLike, noteId: string, versionId: string): Promise<VersionContent> {
  if (!id.safeParse(versionId).success) throw notFound("Version");
  const [row] = await db
    .select({ id: auditLog.id, at: auditLog.createdAt, content: sql<unknown>`${auditLog.changes} -> 'content' -> 'after'` })
    .from(auditLog)
    .where(and(eq(auditLog.id, versionId), ofNote(noteId), changedText));
  if (!row) throw notFound("Version");
  return { id: row.id, at: row.at.toISOString(), content: row.content ?? null };
}
