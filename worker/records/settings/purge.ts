import { sql } from "drizzle-orm";
import type { DbLike } from "../../db/client";
import { pictureKey } from "../../attachments/picture-key";
import {
  attachmentTypes, clearedLists, clears, cycles, idLists, labelOf, owns, payTables, purgeTables, references, type Link,
} from "./purge-rules";

// Permanent delete: an archived record's row goes for good,
// with the rows it owns (an event's proposals, BEO, pull list, payments, …) and
// every file stored for them. A record another record still points to (a live
// task, a client's events, a recipe on a menu) is refused with the reason.
// purge-rules.ts says which column has which outcome.
//
// This is the one place records are hard-deleted; archived list values and
// skills are too, in their own modules (ADR-04's soft delete otherwise holds).
// The database's own foreign keys are the safety net: one the rules don't own
// makes the delete fail and the record is skipped, never orphaned (a few child
// tables cascade, and go with their parent). The audit log and the deletions row
// are kept.

type Rows = { id: string }[];
const ident = (name: string) => sql.identifier(name);

// Every row the root owns, table by table (the root's table first).
async function collect(db: DbLike, table: string, id: string) {
  const found = new Map<string, Set<string>>([[table, new Set([id])]]);
  const queue: [string, string[]][] = [[table, [id]]];
  while (queue.length) {
    const [parent, ids] = queue.shift()!;
    for (const link of owns[parent] ?? []) {
      const rows = (await db.execute(
        sql`select id from ${ident(link.table)} where ${ident(link.column)} = any(${uuids(ids)}) ${onlyWhen(link)}`,
      )) as unknown as Rows;
      const known = found.get(link.table) ?? new Set<string>();
      const fresh = rows.map((row) => row.id).filter((each) => !known.has(each));
      if (!fresh.length) continue;
      for (const each of fresh) known.add(each);
      found.set(link.table, known);
      queue.push([link.table, fresh]);
    }
  }
  if (table === "users") for (const pay of payTables) {
    const rows = (await db.execute(sql`select id from ${ident(pay)} where lower(btrim(staff_full_name)) = (
      select ${fullName("person")} from users person where person.id = ${id} and not exists (
        select 1 from users other where other.id <> person.id and ${fullName("other")} = ${fullName("person")}))`)) as unknown as Rows;
    if (rows.length) found.set(pay, new Set([...(found.get(pay) ?? []), ...rows.map((row) => row.id)]));
  }
  const files = await attachmentsOf(db, found);
  if (files.length) found.set("attachments", new Set(files));
  return found;
}

// A person's full name as pay is kept under it (staffFullName in staff.ts).
const fullName = (alias: string) => sql`lower(btrim(coalesce(nullif(${ident(alias)}.name, ''), ${ident(alias)}.email)))`;
const onlyWhen = (link: Link) => (link.when ? sql`and (${sql.raw(link.when)})` : sql``);

// The files of the rows: attachments on any of them (or a proposal's generated
// documents, or the PDF a BEO keeps in Documents, which has the BEO's id, with the
// older files of its event that were archived with it).
async function attachmentsOf(db: DbLike, found: Map<string, Set<string>>) {
  const attachmentIds: string[] = [];
  for (const [owner, ids] of found) {
    const types = attachmentTypes[owner];
    const byDocument = owner === "proposals";
    const byId = owner === "beos";
    if (!types && !byDocument && !byId) continue;
    const rows = (await db.execute(sql`select id from attachments where
      ${types ? sql`(record_type in (${sql.join(types.map((type) => sql`${type}`), sql`, `)}) and record_id = any(${uuids(ids)}))` : sql`false`}
      ${byDocument ? sql`or document_id = any(${uuids(ids)})` : sql``}
      ${byId ? sql`or (doc_type = 'beo' and (id = any(${uuids(ids)}) or exists (select 1 from beos
        where beos.id = any(${uuids(ids)}) and beos.event_id = attachments.document_id and beos.archived_at = attachments.archived_at)))` : sql``}`)) as unknown as Rows;
    attachmentIds.push(...rows.map((row) => row.id));
  }
  return attachmentIds;
}

const uuids = (ids: Iterable<string>) => sql`array[${sql.join([...ids].map((each) => sql`${each}::uuid`), sql`, `)}]`;

// Why the root can't go: a live row outside the purge still points at it.
async function blockedBy(db: DbLike, found: Map<string, Set<string>>) {
  for (const [table, ids] of found)
    for (const ref of references[table] ?? []) {
      const own = found.get(ref.table);
      const rows = (await db.execute(sql`select id from ${ident(ref.table)}
        where ${ident(ref.column)} = any(${uuids(ids)})
        ${ref.nullable ? sql`and archived_at is null` : sql``}
        ${own ? sql`and not (id = any(${uuids(own)}))` : sql``} limit 1`)) as unknown as Rows;
      if (rows.length) return `is still used by ${ref.label}`;
    }
  for (const [table, ids] of found)
    for (const list of idLists[table] ?? []) {
      const own = found.get(list.table);
      const rows = (await db.execute(sql`select id from ${ident(list.table)} where ${holdsAny(list, ids)}
        ${list.path ? sql`and archived_at is null` : sql``}
        ${own ? sql`and not (id = any(${uuids(own)}))` : sql``} limit 1`)) as unknown as Rows;
      if (rows.length) return `is still used by ${list.label}`;
    }
  return null;
}

// Rows whose JSON column has one of the ids in it, wherever it sits.
const holdsAny = (list: Link, ids: Set<string>) =>
  sql`(${sql.join([...ids].map((id) => sql`strpos(${ident(list.column)}::text, ${id}) > 0`), sql` or `)})`;

// Takes the ids out of a JSON column's array of ids at `path`.
const dropFromList = (list: Link & { path: readonly string[] }, ids: Set<string>) => {
  const column = ident(list.column);
  const path = sql`array[${sql.join(list.path.map((key) => sql`${key}`), sql`, `)}]::text[]`;
  const gone = sql`array[${sql.join([...ids].map((id) => sql`${id}`), sql`, `)}]::text[]`;
  const kept = list.path.length
    ? sql`jsonb_set(${column}, ${path}, (${column} #> ${path}) - ${gone})`
    : sql`${column} - ${gone}`;
  return sql`update ${ident(list.table)} set ${column} = ${kept} where ${holdsAny(list, ids)}
    and jsonb_typeof(${column} #> ${path}) = 'array'`;
};

// The foreign-key violation's referencing table, from the driver's error.
const referencingTable = (error: unknown): string | null => {
  for (let cause = error; cause; cause = (cause as { cause?: unknown }).cause) {
    const found = cause as { code?: string; detail?: string };
    if (found.code === "23503") return /from table "([^"]+)"/.exec(found.detail ?? "")?.[1] ?? "";
  }
  return null;
};

// Deletes the root row and every row it owns inside the caller's transaction,
// returning the storage keys to delete once it commits. Throws PurgeBlocked,
// with the reason, when something outside it still points at it.
export async function purgeRows(tx: DbLike, table: string, id: string): Promise<string[]> {
  const found = await collect(tx, table, id);
  const blocked = await blockedBy(tx, found);
  if (blocked) throw new PurgeBlocked(blocked);
  // Detach archived rows outside the purge that point at it without a key.
  for (const [owner, ids] of found)
    for (const ref of references[owner] ?? [])
      if (ref.nullable)
        await tx.execute(sql`update ${ident(ref.table)} set ${ident(ref.column)} = null where ${ident(ref.column)} = any(${uuids(ids)})`);
  for (const [owner, ids] of found) {
    for (const link of clears[owner] ?? []) {
      const own = found.get(link.table);
      await tx.execute(sql`update ${ident(link.table)} set ${ident(link.column)} = null ${link.also ? sql.raw(`, ${link.also}`) : sql``}
        where ${ident(link.column)} = any(${uuids(ids)}) ${own ? sql`and not (id = any(${uuids(own)}))` : sql``}`);
    }
    for (const list of [...(idLists[owner] ?? []), ...(clearedLists[owner] ?? [])])
      if (list.path) await tx.execute(dropFromList({ ...list, path: list.path }, ids));
  }
  // Files: the attachments', proposal versions' stored .docx and PDF, the PDFs
  // sent for signature, and a person's profile picture.
  const keys = new Set<string>();
  const files = found.get("attachments");
  if (files) {
    const rows = (await tx.execute(sql`select variants from attachments where id = any(${uuids(files)})`)) as unknown as { variants: { key: string }[] }[];
    for (const row of rows) for (const variant of row.variants) keys.add(variant.key);
  }
  const versions = found.get("proposal_versions");
  if (versions) {
    const rows = (await tx.execute(sql`select docx, pdf from proposal_versions where id = any(${uuids(versions)})`)) as unknown as
      { docx: { key: string } | null; pdf: { key: string } | null }[];
    for (const row of rows) for (const stored of [row.docx, row.pdf]) if (stored) keys.add(stored.key);
  }
  const signatures = found.get("proposal_signatures");
  if (signatures) {
    const rows = (await tx.execute(sql`select file from proposal_signatures where id = any(${uuids(signatures)})`)) as unknown as { file: { key: string } }[];
    for (const row of rows) keys.add(row.file.key);
  }
  const people = found.get("users");
  if (people) {
    const rows = (await tx.execute(sql`select id, picture_id from users where id = any(${uuids(people)}) and picture_id is not null`)) as unknown as
      { id: string; picture_id: string }[];
    for (const row of rows) keys.add(pictureKey(row.id, row.picture_id));
  }
  for (const link of cycles) {
    const ids = found.get(link.table);
    if (ids) await tx.execute(sql`update ${ident(link.table)} set ${ident(link.column)} = null where id = any(${uuids(ids)})`);
  }
  // The database deletes a stock movement only with the item named here, once
  // that item is archived, and only in this transaction.
  if (purgeTables.inventory_item.includes(table)) await tx.execute(sql`select set_config('flowbase.purged_item', ${id}, true)`);
  // Rows go children first: a table whose delete still hits a key is retried
  // after the others; if a pass makes no progress, something outside the purge
  // points at it and the whole purge is refused.
  let pending = [...found.keys()].reverse();
  let lastTable = "";
  while (pending.length) {
    const left: string[] = [];
    for (const each of pending) {
      try {
        await tx.transaction(async (step) => {
          await step.execute(sql`delete from ${ident(each)} where id = any(${uuids(found.get(each)!)})`);
        });
      } catch (error) {
        const from = referencingTable(error);
        if (from === null) throw error;
        lastTable = from;
        left.push(each);
      }
    }
    if (left.length === pending.length) {
      throw new PurgeBlocked(`is still used by ${labelOf(lastTable)}`);
    }
    pending = left;
  }
  return [...keys];
}

// Raised inside the purge's transaction so it rolls back; the caller skips the record.
export class PurgeBlocked extends Error {}
