import { and, asc, count, desc, eq, inArray, isNull, max, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { JSONContent } from "@tiptap/core";
import { notesAsOne, type NoteRecordKind } from "../../../shared/notes";
import { isRichTextEmpty, paragraphsDoc, richTextPlain, sameRichText } from "../../../shared/rich-text-plain";
import type { DbLike } from "../../db/client";
import { leads, notesDocs } from "../../db/schema";
import { recordNoteChange, type NoteAuthor } from "./note-store";

// A record's and a person's Company notes, as the rest of the app reads and
// writes them. Everything here leaves personal notes out: they reach only
// their author, through the notes API.

const live = and(eq(notesDocs.space, "company"), isNull(notesDocs.archivedAt));
const hasText = sql`jsonb_path_exists(${notesDocs.content}, '$.**.text ? (@ like_regex "[^ \\t\\n]")')`;

// Each record's Company notes as one text, in the order they were made; a
// record with no written note has no entry.
type RecordColumn = (typeof notesDocs)["eventId" | "staffId" | "taskId" | "influencerId" | "clientId" | "vendorId" | "itemId"];
async function notesText(db: DbLike, column: RecordColumn, ids: string[]): Promise<Map<string, JSONContent>> {
  if (!ids.length) return new Map();
  const rows = await db
    .select({ recordId: column, title: notesDocs.title, content: notesDocs.content })
    .from(notesDocs)
    .where(and(live, inArray(column, ids)))
    .orderBy(asc(notesDocs.createdAt), asc(notesDocs.id));
  const byRecord = new Map<string, typeof rows>();
  for (const row of rows) byRecord.set(row.recordId!, [...(byRecord.get(row.recordId!) ?? []), row]);
  return new Map([...byRecord].flatMap(([id, notes]) => {
    const text = notesAsOne(notes);
    return text ? [[id, text] as const] : [];
  }));
}
export const eventNotesText = (db: DbLike, eventIds: string[]) => notesText(db, notesDocs.eventId, eventIds);
// About each person, for the Staff directory and exports. The caller keeps it
// to those who may read notes about staff (staff_notes, shared/visibility.ts).
export const staffNotesText = (db: DbLike, staffIds: string[]) => notesText(db, notesDocs.staffId, staffIds);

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

// The records whose tables, exports, previews and searches read their Company
// notes as plain text.
const notedRecords = {
  task: notesDocs.taskId,
  influencer: notesDocs.influencerId,
  client: notesDocs.clientId,
  vendor: notesDocs.vendorId,
  item: notesDocs.itemId,
} satisfies Partial<Record<NoteRecordKind, RecordColumn>>;
export type NotedRecord = keyof typeof notedRecords;

// Each record's Company notes as one plain text, in the order they were made:
// a lone note as it reads, several under their titles. A record with no
// written note has no entry.
export async function recordNotesText(db: DbLike, kind: NotedRecord, recordIds: string[]): Promise<Map<string, string>> {
  const texts = await notesText(db, notedRecords[kind], recordIds);
  return new Map([...texts].map(([id, text]) => [id, richTextPlain(text)]));
}
export const recordNotesOf = async (db: DbLike, kind: NotedRecord, recordId: string) =>
  (await recordNotesText(db, kind, [recordId])).get(recordId) ?? "";

// A note's text as `richTextPlain` reads it: one line per paragraph, heading
// or code block, in the note's order, each the text of its inline nodes run
// together (bold in the middle of a word leaves no gap) with a hard break as
// a new line. The note is read in one pass, its blocks and their inline nodes
// in the note's order, and as one array: the planner counts a set-returning
// path query as a thousand rows and an array's elements as a hundred, and
// nested ones multiply, enough to send a five-row list's search to the JIT
// compiler.
const noteLinesSql = sql`(select coalesce(string_agg(
      case part.node ->> 'type' when 'text' then coalesce(part.node ->> 'text', '') when 'hardBreak' then E'\\n'
        else case when part.ord = 1 then '' else E'\\n' end end, '' order by part.ord), '')
    from jsonb_array_elements(jsonb_path_query_array(${notesDocs.content},
      'strict $.** ? (@.type == "paragraph" || @.type == "heading" || @.type == "codeBlock" || @.type == "text" || @.type == "hardBreak")'))
      with ordinality as part(node, ord))`;

// A record's Company notes as the one text `recordNotesText` gives ("" with
// none), for a list's search and a card's filter, so a search finds what the
// screens show: a lone note as it reads, several under their titles, a note
// with nothing but spaces left out. `record` is the record's id in the outer
// query.
export const recordNotesSql = (kind: NotedRecord, record: AnyColumn | SQL): SQL => {
  const text = sql`coalesce((select regexp_replace(string_agg(written.body, E'\\n' order by written.made, written.id), '^\\s+|\\s+$', '', 'g') from (
      select ${notesDocs.createdAt} as made, ${notesDocs.id} as id,
        case when count(*) over () > 1 then ${notesDocs.title} || E'\\n' else '' end || body.text as body
      from ${notesDocs} cross join lateral ${noteLinesSql} as body(text)
      where ${notedRecords[kind]} = ${record} and ${live} and body.text ~ '\\S'
    ) written), '')`;
  // Kept whole inside another fragment: a select list over one table writes a
  // fragment's own columns without their table, and `record` would then name
  // the note's column instead of the outer query's.
  return sql`${text}`;
};

// The note a record's form, intake and importer write: one per record, made
// with the first text they bring and marked by its source.
// Proposals and people have no such writer.
const firstNote = {
  event: { title: "Event notes", at: (eventId: string) => ({ eventId }) },
  lead: { title: "Lead notes", at: (leadId: string) => ({ leadId }) },
  task: { title: "Task notes", at: (taskId: string) => ({ taskId }) },
  influencer: { title: "Influencer notes", at: (influencerId: string) => ({ influencerId }) },
  client: { title: "Client notes", at: (clientId: string) => ({ clientId }) },
  vendor: { title: "Vendor notes", at: (vendorId: string) => ({ vendorId }) },
  item: { title: "Item notes", at: (itemId: string) => ({ itemId }) },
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

// Plain text a form or an importer brings, one paragraph per line.
export const writeFirstNoteText = (tx: DbLike, by: NoteAuthor, kind: FirstNoteKind, recordId: string, text: string | null | undefined) =>
  writeFirstNote(tx, by, kind, recordId, paragraphsDoc(text));
