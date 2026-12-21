import type { Actor } from "../../../shared/access";
import { sameRichText } from "../../../shared/rich-text-plain";
import type { VersionKind } from "../../../shared/version-history";
import { writeAudit, writeBareAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { notesDocs, noteVersions } from "../../db/schema";

// The stored note and the one way a change to it is recorded, whatever its
// space.

export type NoteRow = typeof notesDocs.$inferSelect;
// Whose change it is; null for one Flowbase makes on its own.
export type NoteAuthor = Pick<Actor, "userId"> | null;

const snapshot = (row: NoteRow) => ({
  title: row.title, pinned: row.pinned, editRoles: row.editRoles, source: row.source,
  content: row.content, archivedAt: row.archivedAt?.toISOString() ?? null,
});

// A save of the text, or a change that leaves it as it was: the title, the pin
// and the edit roles ("settings"), or deleting the note and bringing it back.
type NoteChangeKind = VersionKind | "settings" | "archive" | "unarchive";
const auditAction = (kind: NoteChangeKind) =>
  kind === "create" || kind === "archive" ? kind : kind === "unarchive" ? ("restore" as const) : ("update" as const);

// A Company note's audit rows hold what changed, and its history is read from
// them. A personal note's say only that something happened: its versions are
// kept apart, where only its author reads them (note_versions).
export async function recordNoteChange(
  tx: DbLike,
  by: NoteAuthor,
  change: { before: NoteRow | null; after: NoteRow; kind: NoteChangeKind; restoredFrom?: string },
) {
  const { before, after, kind, restoredFrom } = change;
  const entry = { entityType: "notes_doc" as const, entityId: after.id, action: auditAction(kind) };
  if (after.space === "company") {
    await writeAudit(tx, by, {
      ...entry,
      before: before && { ...snapshot(before), ...(restoredFrom && { restoredFrom: null }) },
      after: { ...snapshot(after), ...(restoredFrom && { restoredFrom }) },
    });
    return;
  }
  const saved = kind === "create" || kind === "edit" || kind === "restore";
  if (saved && before && sameRichText(before.content, after.content)) return;
  await writeBareAudit(tx, by, entry);
  if (saved)
    await tx.insert(noteVersions).values({
      noteId: after.id,
      kind,
      content: after.content,
      restoredFrom: restoredFrom ? new Date(restoredFrom) : null,
      createdBy: by?.userId ?? null,
      updatedBy: by?.userId ?? null,
    });
}
