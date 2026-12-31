import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { recentChangeAction, recentChangeKinds, type RecentChange, type RecentChangeKind } from "../../../shared/recent-changes";
import { listLabels } from "../../../shared/settings";
import { redactFieldHistory } from "../../../shared/visibility";
import type { DbLike } from "../../db/client";
import { auditLog, listValues, roleRecords, settings, users, type AuditChanges } from "../../db/schema";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { can } from "../../policy";
import { fileFacts, fileVisibility } from "../documents/file-entries";

// Company settings › History's Recent changes, read from the audit log. What an
// entry is about and who made it are worked out in the query, so a search covers
// the whole list. Someone deleted for good is named from the deletion they left.

const settingSubjects: Record<string, string> = {
  company: "Company profile",
  socials: "Marketing social links",
  usage: "App analytics collection",
  targets: "Analytics targets",
  automated_emails: "Automated emails",
};
const deletedForGood = sql`jsonb_exists(${auditLog.changes}, 'deletedPermanently')`;

// The entries of each kind: the skills and skill categories deleted for good are
// among the lists.
const entriesOf: Record<RecentChangeKind, SQL> = {
  settings: eq(auditLog.entityType, "setting"),
  lists: or(
    eq(auditLog.entityType, "list_value"),
    and(inArray(auditLog.entityType, ["skill", "skill_category"]), deletedForGood),
  )!,
  accounts: eq(auditLog.entityType, "user"),
  pay: inArray(auditLog.entityType, ["position_pay", "staff_rate", "pay_schedule", "payroll", "hours_entry", "event_hours", "staff_pay_exception"]),
  // Deleted or restored where no event's or lead's History says so.
  files: and(
    eq(auditLog.entityType, "attachment"), inArray(auditLog.action, ["archive", "restore"]),
    sql`${auditLog.changes}->'file'->'after'->'on' = '[]'::jsonb`,
  )!,
};
const kindOf: Record<RecentChange["entityType"], RecentChangeKind> = {
  setting: "settings", list_value: "lists", skill: "lists", skill_category: "lists", user: "accounts",
  attachment: "files", position_pay: "pay", staff_rate: "pay", pay_schedule: "pay", payroll: "pay",
  hours_entry: "pay", event_hours: "pay", staff_pay_exception: "pay",
};

const words = (value: SQL, labels: Record<string, string>) =>
  sql`case ${value} ${sql.join(Object.entries(labels).map(([key, label]) => sql`when ${key}::text then ${label}::text`), sql` `)} end`;
// A list value deleted since is named from its delete's own entry.
const listValueField = (field: "listKey" | "label") => sql`coalesce(${listValues[field]}, (
  select gone.changes->${sql.raw(`'${field}'`)}->>'before' from audit_log gone where gone.entity_type = 'list_value'
    and gone.entity_id = ${auditLog.entityId} and jsonb_exists(gone.changes, 'deletedPermanently') limit 1))`;
const personName = (id: SQL | typeof auditLog.entityId | typeof auditLog.createdBy) => sql`coalesce(
  (select coalesce(nullif(btrim(person.name), ''), nullif(person.email, '')) from users person where person.id = ${id}),
  (select nullif(gone.name, '') from deletions gone where gone.entity_type = 'staff_member' and gone.entity_id = ${id}
    order by gone.deleted_at desc limit 1))`;
const rateOf = (field: SQL) => sql`(select ${field} from staff_rates rate where rate.id = ${auditLog.entityId})`;
const ratePerson = rateOf(sql`rate.user_id`);
// Whose hours, card or exception an entry is about, and the day or the event.
const hoursOf = (field: SQL) => sql`(select ${field} from hours_entries hours where hours.id = ${auditLog.entityId})`;
const cardOf = (field: SQL) => sql`(select ${field} from event_hours card where card.id = ${auditLog.entityId})`;
const exceptionOf = (field: SQL) => sql`(select ${field} from staff_pay_exceptions exception where exception.id = ${auditLog.entityId})`;
const subject = sql<string>`case ${auditLog.entityType}
  when 'setting' then coalesce(${words(sql`${settings.key}`, settingSubjects)}, 'Defaults')
  when 'list_value' then coalesce(${words(listValueField("listKey"), listLabels)} || ': ' || ${listValueField("label")}, 'List value')
  when 'skill' then 'Skills: ' || coalesce(${auditLog.changes}->'name'->>'before', '')
  when 'skill_category' then 'Skill Categories: ' || coalesce(${auditLog.changes}->'name'->>'before', '')
  when 'position_pay' then 'Position Pay Rate: ' || coalesce(${listValues.label}, 'Deleted position')
  when 'staff_rate' then 'Staff Pay Rate: ' || coalesce(${personName(ratePerson)}, ${rateOf(sql`nullif(rate.staff_name, '')`)}, 'Unknown person')
  when 'pay_schedule' then 'Pay Schedule'
  when 'payroll' then 'Payroll: ' || coalesce((select to_char(run.start_date, 'Mon FMDD, YYYY') || ' – ' || to_char(run.end_date, 'Mon FMDD, YYYY')
    from payrolls run where run.id = ${auditLog.entityId}), 'Deleted period')
  when 'hours_entry' then 'Hours: ' || coalesce(${personName(hoursOf(sql`hours.user_id`))}, ${hoursOf(sql`nullif(hours.person_name, '')`)}, 'Unknown person')
    || coalesce(', ' || ${hoursOf(sql`to_char(hours.work_date, 'Mon FMDD, YYYY')`)}, '')
  when 'event_hours' then 'Event Hours: ' || coalesce(${personName(cardOf(sql`card.user_id`))}, ${cardOf(sql`nullif(card.person_name, '')`)}, 'Unknown person')
    || coalesce(', ' || (select event.title from events event where event.id = ${cardOf(sql`card.event_id`)}), '')
  when 'staff_pay_exception' then 'Pay Exception: ' || coalesce(${personName(exceptionOf(sql`exception.user_id`))}, ${exceptionOf(sql`nullif(exception.staff_full_name, '')`)}, 'Unknown person')
  when 'attachment' then 'File: ' || (${auditLog.changes}->'file'->'after'->>'name')
  else 'Staff: ' || coalesce(${personName(auditLog.entityId)}, ${auditLog.changes}->'name'->>'after', ${auditLog.changes}->'name'->>'before', 'Unknown person')
end`;
const actorName = sql<string>`coalesce(${personName(auditLog.createdBy)}, 'System')`;

// Of a file, what its line says: what it is and the record it was on.
const fileShown = (changes: AuditChanges) => {
  const { kind, recordType, recordName } = fileFacts({ changes });
  return { kind, recordType, recordName };
};

export type RecentChangesFilter = { kind?: RecentChangeKind; search?: string };

export async function recentChanges(
  db: DbLike,
  actor: Actor,
  { kind, search = "" }: RecentChangesFilter = {},
  request: PageRequest = {},
): Promise<Page<RecentChange>> {
  const paging = keyset<{ entry: typeof auditLog.$inferSelect; subject: string; actorName: string }>([
    { column: auditLog.createdAt, type: "timestamp", desc: true, of: (row) => row.entry.createdAt },
    { column: auditLog.id, type: "uuid", desc: true, of: (row) => row.entry.id },
  ], request);
  const term = search.trim().toLowerCase();
  // Pay is only for people with the Staff Pay area; for anyone else it isn't there.
  const kinds = recentChangeKinds.filter((each) => (!kind || each === kind) && (each !== "pay" || can(actor, "staff.pay.read")));
  const rows = await db
    .select({ entry: auditLog, subject, actorName })
    .from(auditLog)
    .leftJoin(settings, eq(settings.id, auditLog.entityId))
    .leftJoin(listValues, eq(listValues.id, auditLog.entityId))
    .where(and(
      kinds.length ? or(...kinds.map((each) => entriesOf[each])) : sql`false`,
      term ? sql`(strpos(lower(${subject}), ${term}) > 0 or strpos(lower(${actorName}), ${term}) > 0)` : undefined,
      paging.where,
    ))
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  // An entry that is only about fields the reader may not see on the person's own
  // page, or about a file they may not see, is left out, so a page can be shorter
  // than its limit while more remain.
  return paging.page(rows, async (kept) => {
    const named = await namesIn(db, kept.map((row) => row.entry));
    const ofFiles = kept.filter(({ entry }) => entry.entityType === "attachment").map(({ entry }) => ({ id: entry.id, facts: fileFacts(entry) }));
    const files = await fileVisibility(db, actor, ofFiles.map(({ facts }) => facts));
    const hidden = new Set(ofFiles.filter(({ facts }) => !files.file(facts)).map(({ id }) => id));
    return kept.flatMap(({ entry, ...row }): RecentChange[] => {
      if (hidden.has(entry.id)) return [];
      const entityType = entry.entityType as RecentChange["entityType"];
      const seen = entityType === "user" ? redactFieldHistory(actor, "staff_member", entry.changes) : entry.changes;
      if (entry.action === "update" && !Object.keys(seen).length) return [];
      const changes = entityType === "attachment" ? { file: { before: null, after: fileShown(entry.changes) } } : named(entityType, seen);
      return [{
        id: entry.id,
        kind: kindOf[entityType],
        entityType,
        entityId: entry.entityId,
        subject: row.subject,
        action: recentChangeAction({ entityType, action: entry.action, changes }),
        actorId: entry.createdBy,
        actorName: row.actorName,
        at: entry.createdAt.toISOString(),
        changes,
      }];
    });
  });
}

// Roles and people are stored by key and id: the entries' changes with their names.
async function namesIn(db: DbLike, entries: (typeof auditLog.$inferSelect)[]) {
  const roles = entries.some((entry) => entry.entityType === "user" && entry.changes.role)
    ? new Map((await db.select({ key: roleRecords.key, label: roleRecords.label }).from(roleRecords)).map((role) => [role.key, role.label]))
    : new Map<string, string>();
  type Managers = { mode?: string; userIds?: string[] } | null;
  const managers = entries.flatMap((entry) => entry.entityType === "setting" && entry.changes.defaultTaskManagers
    ? [entry.changes.defaultTaskManagers.before, entry.changes.defaultTaskManagers.after].flatMap((value) => (value as Managers)?.userIds ?? []) : []);
  const people = managers.length
    ? new Map((await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, managers)))
      .map((person) => [person.id, person.name || person.email]))
    : new Map<string, string>();
  const role = (value: unknown) => (typeof value === "string" ? roles.get(value) ?? value : value);
  const named = (value: unknown) => (value as Managers)?.userIds
    ? { ...(value as object), userIds: (value as { userIds: string[] }).userIds.map((id) => people.get(id) ?? "Someone who was removed") }
    : value;
  const both = (change: AuditChanges[string], of: (value: unknown) => unknown) => ({ before: of(change.before), after: of(change.after) });
  return (entityType: RecentChange["entityType"], changes: AuditChanges): AuditChanges => ({
    ...changes,
    ...(entityType === "user" && changes.role && { role: both(changes.role, role) }),
    ...(entityType === "setting" && changes.defaultTaskManagers && { defaultTaskManagers: both(changes.defaultTaskManagers, named) }),
  });
}
