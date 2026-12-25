import { and, asc, eq, inArray, not, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { AttachmentRecordType } from "../../../shared/attachments";
import type { FileChange, FileEntry } from "../../../shared/file-history";
import type { DbLike } from "../../db/client";
import { auditLog } from "../../db/schema";
import { can, type Action } from "../../policy";
import { fileField, type FileFacts, type FilePlace } from "../../attachments/file-history";
import { fileParents } from "../../attachments/visible-files";

// The files in a History (worker/attachments/file-history.ts writes them): which
// entries someone may see, and each entry in the words the screens use.
type AuditRow = typeof auditLog.$inferSelect;

export const fileFacts = (entry: Pick<AuditRow, "changes">) => entry.changes.file.after as FileFacts;

// Who may read records of each kind, for a file whose record is gone for good
// and for the kinds whose own lookup lets everyone through.
const recordRead: Record<Exclude<AttachmentRecordType, "document">, Action> = {
  client: "clients.read",
  lead: "leads.read",
  vendor: "vendors.read",
  venue: "venues.read",
  event: "events.read",
  inventory_item: "inventory.read",
  recipe: "recipes.read",
  task: "tasks.read",
  sop: "sops.read",
  beo_area: "events.read",
  help_guide: "auth.read",
};
const seesFiles = (actor: Actor) => can(actor, "attachments.read");

// Whether the actor may see a file's entry: they may open the record it was on,
// or read records of its kind once that one is deleted for good; and for
// anything but photos and videos, they read Documents. `places`: every place that
// will be asked about, looked up together.
export async function fileVisibility(db: DbLike, actor: Actor, places: FilePlace[]) {
  const parentOf = await fileParents(db, actor, places);
  const place = (at: FilePlace) =>
    (at.recordType === "document" || can(actor, recordRead[at.recordType as keyof typeof recordRead])) && parentOf(at) !== "closed";
  return {
    place,
    file: (facts: FileFacts) => (facts.kind !== "document" || seesFiles(actor)) && place(facts),
  };
}

// The files an event's or a lead's own History lists, for someone who may open
// it. Files added together are the newest one's entry.
const shownOn = (actor: Actor, recordId: string, changes: SQL) => and(
  sql`${changes}->'file'->'after'->'on' @> ${JSON.stringify([recordId])}::jsonb`,
  seesFiles(actor) ? undefined : sql`${changes}->'file'->'after'->>'kind' <> 'document'`,
)!;
export const filesOn = (actor: Actor, recordId: string): SQL => and(
  eq(auditLog.entityType, "attachment"),
  shownOn(actor, recordId, sql`${auditLog.changes}`),
  or(
    not(eq(auditLog.action, "create")),
    sql`not exists (select 1 from audit_log newer where newer.entity_type = 'attachment' and newer.action = 'create'
      and newer.changes->'file'->'after'->>'recordId' = ${fileField("recordId")}
      and newer.changes->'batch'->>'after' = ${auditLog.changes}->'batch'->>'after'
      and (newer.created_at, newer.id) > (${auditLog.createdAt}, ${auditLog.id})
      and ${shownOn(actor, recordId, sql`newer.changes`)})`,
  ),
)!;

function changeOf({ action, changes }: AuditRow): FileChange {
  if (action !== "update") return ({ create: "added", archive: "deleted", restore: "restored" } as const)[action];
  return changes.version ? "replaced" : changes.place ? "moved" : changes.caption ? "captioned" : "renamed";
}

// Each file entry as the History of `recordId` says it, by the audit row's id.
export async function fileEntries(db: DbLike, actor: Actor, recordId: string, rows: AuditRow[]): Promise<Map<string, FileEntry>> {
  const moves = rows.flatMap(({ changes: { place } }) => (place ? [place.before as FilePlace, place.after as FilePlace] : []));
  const visible = await fileVisibility(db, actor, moves);
  const batches = [...new Set(rows.flatMap((row) => (row.action === "create" ? [String(row.changes.batch.after)] : [])))];
  const added = batches.length
    ? await db.select().from(auditLog).where(and(
      eq(auditLog.entityType, "attachment"), eq(auditLog.action, "create"),
      inArray(fileField("recordId"), [...new Set(rows.map((row) => fileFacts(row).recordId))]),
      inArray(sql`${auditLog.changes}->'batch'->>'after'`, batches),
      shownOn(actor, recordId, sql`${auditLog.changes}`),
    )).orderBy(asc(auditLog.createdAt), asc(auditLog.id))
    : [];
  const placed = (place: unknown) => (visible.place(place as FilePlace) ? (place as FilePlace).recordName : null);
  return new Map(rows.map((row): [string, FileEntry] => {
    const { name, caption, place, batch } = row.changes;
    const files = batch ? added.filter((each) => each.changes.batch.after === batch.after).map(fileFacts) : [fileFacts(row)];
    const [{ kind }] = files;
    const renamed = name ?? caption;
    return [row.id, {
      change: changeOf(row),
      kind: files.every((file) => file.kind === kind) ? kind : "document",
      names: files.map((file) => file.name),
      renamed: renamed ? { before: String(renamed.before ?? ""), after: String(renamed.after ?? "") } : null,
      moved: place ? { from: placed(place.before), to: placed(place.after) } : null,
    }];
  }));
}
