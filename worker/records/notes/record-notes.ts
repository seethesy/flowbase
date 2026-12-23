import { and, asc, count, desc, eq, inArray, isNull, max, sql, type SQL } from "drizzle-orm";
import type { JSONContent } from "@tiptap/core";
import { notesAsOne, type NoteRecordKind } from "../../../shared/notes";
import { isRichTextEmpty, sameRichText } from "../../../shared/rich-text-plain";
import type { DbLike } from "../../db/client";
import { leads, notesDocs } from "../../db/schema";
import { recordNoteChange, type NoteAuthor } from "./note-store";

// An event's and a lead's Company notes, as the rest of the app reads and
// writes them. Everything here leaves personal notes out: they reach only their
// author, through the notes API.

const live = and(eq(notesDocs.space, "company"), isNull(notesDocs.archivedAt));
const hasText = sql`jsonb_path_exists(${notesDocs.content}, '$.**.text ? (@ like_regex "[^ \\t\\n]")')`;

// Each event's Company notes as one text, in the order they were made; an event
// with no written note has no entry.
export async function eventNotesText(db: DbLike, eventIds: string[]): Promise<Map<string, JSONContent>> {
  if (!eventIds.length) return new Map();
  const rows = await db
    .select({ eventId: notesDocs.eventId, title: notesDocs.title, content: notesDocs.content })
    .from(notesDocs)
    .where(and(live, inArray(notesDocs.eventId, eventIds)))
    .orderBy(asc(notesDocs.createdAt), asc(notesDocs.id));
  return new Map(eventIds.flatMap((id) => {
    const text = notesAsOne(rows.filter((row) => row.eventId === id));
    return text ? [[id, text] as const] : [];
  }));
}

// How many written Company notes an event has, and when one last changed.
export async function eventNotesSummary(db: DbLike, eventId: string): Promise<{ count: number; updatedAt: string | null }> {
  const [row] = await db
    .select({ count: count(), updatedAt: max(notesDocs.updatedAt) })
    .from(notesDocs)
    .where(and(live, eq(notesDocs.eventId, eventId), hasText));
  return { count: row.count, updatedAt: row.updatedAt?.toISOString() ?? null };
}

// Each lead's most recently changed Company note that has text.
export async function latestLeadNotes(db: DbLike, leadIds: string[]): Promise<Map<string, JSONContent>> {
  if (!leadIds.length) return new Map();
  const rows = await db
    .selectDistinctOn([notesDocs.leadId], { leadId: notesDocs.leadId, content: notesDocs.content })
    .from(notesDocs)
    .where(and(live, inArray(notesDocs.leadId, leadIds), hasText))
    .orderBy(notesDocs.leadId, desc(notesDocs.updatedAt), desc(notesDocs.id));
  return new Map(rows.map((row) => [row.leadId!, row.content]));
}
// The same note's stored text, to sort the Leads table by.
export const latestLeadNoteSql: SQL = sql`(select ${notesDocs.content}::text from ${notesDocs}
  where ${notesDocs.leadId} = ${leads.id} and ${live} and ${hasText}
  order by ${notesDocs.updatedAt} desc, ${notesDocs.id} desc limit 1)`;

// The note a record's form, intake and importer write: one per record, made
// with the first text they bring and marked by its source.
// Proposals have no such writer.
const firstNote = {
  event: { title: "Event notes", at: (eventId: string) => ({ eventId }) },
  lead: { title: "Lead notes", at: (leadId: string) => ({ leadId }) },
} satisfies Partial<Record<NoteRecordKind, unknown>>;
type FirstNoteKind = keyof typeof firstNote;
const firstNoteSource = (kind: FirstNoteKind, recordId: string) => `${kind}:${recordId}`;

// Whether writeFirstNote would change anything. Blank text never does, and
// neither does any text once someone has deleted the note.
export async function firstNoteDiffers(db: DbLike, kind: FirstNoteKind, recordId: string, content: JSONContent | null): Promise<boolean> {
  if (isRichTextEmpty(content)) return false;
  const [note] = await db.select().from(notesDocs).where(eq(notesDocs.source, firstNoteSource(kind, recordId)));
  return !note || (!note.archivedAt && !sameRichText(note.content, content));
}

export async function writeFirstNote(tx: DbLike, by: NoteAuthor, kind: FirstNoteKind, recordId: string, content: JSONContent | null | undefined) {
  if (!content || isRichTextEmpty(content)) return;
  const source = firstNoteSource(kind, recordId);
  const userId = by?.userId ?? null;
  const [made] = await tx.insert(notesDocs)
    .values({ title: firstNote[kind].title, content, source, ...firstNote[kind].at(recordId), createdBy: userId, updatedBy: userId })
    .onConflictDoNothing({ target: notesDocs.source })
    .returning();
  if (made) return recordNoteChange(tx, by, { before: null, after: made, kind: "create" });
  const [current] = await tx.select().from(notesDocs).where(eq(notesDocs.source, source)).for("update");
  if (!current || current.archivedAt || sameRichText(current.content, content)) return;
  const [updated] = await tx.update(notesDocs).set({ content, updatedBy: userId }).where(eq(notesDocs.id, current.id)).returning();
  await recordNoteChange(tx, by, { before: current, after: updated, kind: "edit" });
}
