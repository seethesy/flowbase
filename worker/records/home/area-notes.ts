import { eq, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { areaNoteKeys, type AreaNote, type AreaNoteInput, type AreaNoteKey } from "../../../shared/area-notes";
import type { DbLike } from "../../db/client";
import { areaNotes, users } from "../../db/schema";

// Shared area notes (FLOW-341 A2): read and saved by anyone who sees the tab.

export async function getAreaNote(db: DbLike, key: AreaNoteKey): Promise<AreaNote> {
  const [row] = await db
    .select({ body: areaNotes.body, updatedAt: areaNotes.updatedAt, updatedByName: users.name })
    .from(areaNotes)
    .leftJoin(users, eq(users.id, areaNotes.updatedBy))
    .where(eq(areaNotes.key, key));
  return {
    key,
    body: row?.body ?? "",
    updatedAt: row ? row.updatedAt.toISOString() : null,
    updatedByName: row?.updatedByName ?? null,
  };
}

// Marketing › Notes' "Tab notes" (FLOW-853): every note with text, in the
// tabs' order. A tab with no text (or never saved) is left out.
export async function listAreaNotes(db: DbLike): Promise<AreaNote[]> {
  const rows = await db
    .select({ key: areaNotes.key, body: areaNotes.body, updatedAt: areaNotes.updatedAt, updatedByName: users.name })
    .from(areaNotes)
    .leftJoin(users, eq(users.id, areaNotes.updatedBy))
    .where(ne(sql`btrim(${areaNotes.body})`, ""));
  return rows
    .map((row) => ({ key: row.key, body: row.body, updatedAt: row.updatedAt.toISOString(), updatedByName: row.updatedByName ?? null }))
    .sort((a, b) => areaNoteKeys.indexOf(a.key) - areaNoteKeys.indexOf(b.key));
}

export async function saveAreaNote(db: DbLike, actor: Actor, key: AreaNoteKey, input: AreaNoteInput): Promise<AreaNote> {
  await db
    .insert(areaNotes)
    .values({ key, body: input.body, createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoUpdate({
      target: areaNotes.key,
      set: { body: input.body, updatedBy: actor.userId, updatedAt: sql`now()` },
    });
  return getAreaNote(db, key);
}
