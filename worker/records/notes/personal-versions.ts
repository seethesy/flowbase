import { and, desc, eq, sql } from "drizzle-orm";
import { id } from "../../../shared/schema-primitives";
import type { VersionContent } from "../../../shared/version-history";
import type { ReadVersionRows } from "../../audit/versions";
import type { DbLike } from "../../db/client";
import { noteVersions, users } from "../../db/schema";
import { notFound } from "../../hono";

// A personal note's saved versions. The caller has checked that the reader is
// the note's author: nobody else reads these rows.

export const personalVersionRows = (db: DbLike, noteId: string): ReadVersionRows => async (from, limit) => {
  const rows = await db
    .select({
      id: noteVersions.id,
      kind: noteVersions.kind,
      at: noteVersions.createdAt,
      actorId: noteVersions.createdBy,
      actorName: sql<string | null>`coalesce(nullif(${users.name}, ''), ${users.email})`,
      restoredFrom: noteVersions.restoredFrom,
    })
    .from(noteVersions)
    .leftJoin(users, eq(users.id, noteVersions.createdBy))
    .where(and(
      eq(noteVersions.noteId, noteId),
      from ? sql`(${noteVersions.createdAt}, ${noteVersions.id}) < (select created_at, id from note_versions where id = ${from})` : undefined,
    ))
    .orderBy(desc(noteVersions.createdAt), desc(noteVersions.id))
    .limit(limit);
  return rows.map((row) => ({ ...row, at: row.at.toISOString(), restoredFrom: row.restoredFrom?.toISOString() ?? null }));
};

export async function readPersonalVersion(db: DbLike, noteId: string, versionId: string): Promise<VersionContent> {
  if (!id.safeParse(versionId).success) throw notFound("Version");
  const [row] = await db
    .select({ id: noteVersions.id, at: noteVersions.createdAt, content: noteVersions.content })
    .from(noteVersions)
    .where(and(eq(noteVersions.id, versionId), eq(noteVersions.noteId, noteId)));
  if (!row) throw notFound("Version");
  return { id: row.id, at: row.at.toISOString(), content: row.content };
}
