import { and, desc, eq, inArray, isNotNull, not, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  eventActivityFields,
  eventBookkeepingFields,
  type EventActivity,
  type EventActivityFilter,
  type EventActivityKind,
} from "../../../shared/event-activity";
import { canSeePayments } from "../../../shared/visibility";
import type { DbLike } from "../../db/client";
import {
  auditLog,
  eventShifts,
  eventStaffSlots,
  eventStatusHistory,
  eventTimelineEntries,
  kitchenBeoEdits,
  kitchenMenuLines,
  kitchenMenus,
  payments,
  paymentScheduleItems,
  recipes,
  users,
  type AuditChanges,
} from "../../db/schema";
import { indexBy, keyset, type Page, type PageRequest } from "../core/paging";
import { fileEntries, filesOn } from "../documents/file-entries";
import { findVisibleEvent } from "./events";

// The event page's History: the audit rows of the event, its menu, its
// staffing, its timeline, its payments and its files with its status changes, as
// one list, newest first.

const pageRows = 30;

type AuditRow = typeof auditLog.$inferSelect;
type StatusRow = typeof eventStatusHistory.$inferSelect;
type Row = { id: string; at: Date; actorName: string | null; actorEmail: string | null } & (
  | { from: "audit"; entry: AuditRow }
  | { from: "status"; entry: StatusRow }
);

const recordOf = {
  event: "event",
  kitchen_menu_line: "dish",
  kitchen_beo: "kitchen_beo",
  event_shift: "shift",
  event_staff_slot: "position",
  event_timeline_entry: "timeline",
  payment: "payment",
  payment_schedule_item: "scheduled_payment",
  attachment: "file",
} as const;
type ActivityEntity = keyof typeof recordOf;
const kindOfEntity: Record<Exclude<ActivityEntity, "event">, EventActivityKind> = {
  kitchen_menu_line: "menu",
  kitchen_beo: "menu",
  event_shift: "staffing",
  event_staff_slot: "staffing",
  event_timeline_entry: "details",
  payment: "payments",
  payment_schedule_item: "payments",
  attachment: "files",
};

const only = (changes: AuditChanges, fields: readonly string[]) => {
  const keys = Object.keys(changes);
  return keys.length > 0 && keys.every((key) => fields.includes(key));
};
const eventKind = (changes: AuditChanges): EventActivityKind =>
  (Object.keys(eventActivityFields) as (keyof typeof eventActivityFields)[]).find((kind) => only(changes, eventActivityFields[kind])) ?? "details";
const onlySql = (fields: readonly string[]): SQL =>
  sql`(${auditLog.changes} <> '{}'::jsonb and ${auditLog.changes} - ${sql`array[${sql.join(fields.map((field) => sql`${field}`), sql`, `)}]::text[]`} = '{}'::jsonb)`;

const without = (changes: AuditChanges, fields: readonly string[]): AuditChanges =>
  Object.fromEntries(Object.entries(changes).filter(([key]) => !fields.includes(key)));

export async function eventActivity(
  db: DbLike,
  actor: Actor,
  eventId: string,
  filter: EventActivityFilter = "all",
  request: PageRequest = {},
): Promise<Page<EventActivity>> {
  const event = await findVisibleEvent(db, actor, eventId);
  const money = canSeePayments(actor, event);
  if (filter === "payments" && !money) return { rows: [], next: null };
  const page = { ...request, limit: request.limit ?? pageRows };

  // The event's rows by the ids they have or had: a menu item deleted for good
  // is found by the entry that deleted it.
  const shiftIds = db.select({ id: eventShifts.id }).from(eventShifts).where(eq(eventShifts.eventId, eventId));
  const ids: Record<Exclude<ActivityEntity, "event">, SQL | undefined> = {
    kitchen_menu_line: or(
      inArray(auditLog.entityId, db.select({ id: kitchenMenuLines.id }).from(kitchenMenuLines)
        .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId)).where(eq(kitchenMenus.eventId, eventId))),
      sql`${auditLog.entityId}::text in (select jsonb_array_elements_text(gone.changes->'deletedDishIds'->'after') from audit_log gone
        where gone.entity_type = 'event' and gone.entity_id = ${eventId} and gone.changes ? 'deletedDishIds')`,
    ),
    kitchen_beo: inArray(auditLog.entityId, db.select({ id: kitchenBeoEdits.id }).from(kitchenBeoEdits).where(eq(kitchenBeoEdits.eventId, eventId))),
    event_shift: inArray(auditLog.entityId, shiftIds),
    event_staff_slot: inArray(auditLog.entityId, db.select({ id: eventStaffSlots.id }).from(eventStaffSlots).where(inArray(eventStaffSlots.shiftId, shiftIds))),
    event_timeline_entry: inArray(auditLog.entityId, db.select({ id: eventTimelineEntries.id }).from(eventTimelineEntries).where(eq(eventTimelineEntries.eventId, eventId))),
    payment: inArray(auditLog.entityId, db.select({ id: payments.id }).from(payments).where(eq(payments.eventId, eventId))),
    payment_schedule_item: inArray(auditLog.entityId, db.select({ id: paymentScheduleItems.id }).from(paymentScheduleItems).where(eq(paymentScheduleItems.eventId, eventId))),
    attachment: filesOn(actor, eventId),
  };
  const others = Object.values(eventActivityFields).filter((fields) => fields.length).map(onlySql);
  const eventRows = and(
    eq(auditLog.entityType, "event"),
    eq(auditLog.entityId, eventId),
    filter === "all" ? undefined
      : filter === "details" ? not(or(...others)!)
      : eventActivityFields[filter].length ? onlySql(eventActivityFields[filter]) : sql`false`,
  );
  const entities = (Object.keys(kindOfEntity) as (keyof typeof kindOfEntity)[]).filter((entity) =>
    (filter === "all" || kindOfEntity[entity] === filter) && (money || kindOfEntity[entity] !== "payments"));

  const auditPaging = keyset<Row>([
    { column: auditLog.createdAt, type: "timestamp", desc: true, of: (row) => row.at },
    { column: auditLog.id, type: "uuid", desc: true, of: (row) => row.id },
  ], page);
  const statusPaging = keyset<Row>([
    { column: eventStatusHistory.createdAt, type: "timestamp", desc: true, of: (row) => row.at },
    { column: eventStatusHistory.id, type: "uuid", desc: true, of: (row) => row.id },
  ], page);
  const [audits, statuses, statusTimes] = await Promise.all([
    db.select({ entry: auditLog, actorName: users.name, actorEmail: users.email }).from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.createdBy))
      .where(and(or(eventRows, ...entities.map((entity) => and(eq(auditLog.entityType, entity), ids[entity]))), auditPaging.where))
      .orderBy(...auditPaging.orderBy).limit(auditPaging.limit),
    filter === "all" || filter === "details"
      ? db.select({ entry: eventStatusHistory, actorName: users.name, actorEmail: users.email }).from(eventStatusHistory)
          .leftJoin(users, eq(users.id, eventStatusHistory.createdBy))
          // The status an event was made with is on the entry that made it.
          .where(and(eq(eventStatusHistory.eventId, eventId), isNotNull(eventStatusHistory.fromStatus), statusPaging.where))
          .orderBy(...statusPaging.orderBy).limit(statusPaging.limit)
      : [],
    db.select({ at: eventStatusHistory.createdAt }).from(eventStatusHistory).where(eq(eventStatusHistory.eventId, eventId)),
  ]);
  const rows: Row[] = [
    ...audits.map((row): Row => ({ id: row.entry.id, at: row.entry.createdAt, from: "audit", ...row })),
    ...statuses.map((row): Row => ({ id: row.entry.id, at: row.entry.createdAt, from: "status", ...row })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1)).slice(0, auditPaging.limit);
  // A status change writes an audit row in the same save; the status entry
  // already says it, with its reason.
  const changedStatusAt = new Set(statusTimes.map((row) => row.at.getTime()));

  return auditPaging.page(rows, async (kept) => {
    const auditRows = kept.flatMap((row) => (row.from === "audit" ? [row.entry] : []));
    const [names, files] = await Promise.all([
      namesOf(db, auditRows),
      fileEntries(db, actor, eventId, auditRows.filter((entry) => entry.entityType === "attachment")),
    ]);
    return kept.flatMap((row): EventActivity[] => {
      const base = {
        id: row.id,
        actorId: row.entry.createdBy,
        actorName: row.actorName || row.actorEmail || null,
        at: row.at.toISOString(),
      };
      if (row.from === "status")
        return [{
          ...base, kind: "details", record: "status", action: "update", subject: "", amountCents: null,
          automatic: !row.entry.manual || !row.entry.createdBy, reason: row.entry.reason,
          changes: { status: { before: row.entry.fromStatus, after: row.entry.toStatus } },
        }];
      const { entry } = row;
      const entity = entry.entityType as ActivityEntity;
      const shared = { ...base, record: recordOf[entity], action: entry.action, automatic: !entry.createdBy, reason: "" };
      if (entity === "event") {
        let changes = without(entry.changes, [...eventBookkeepingFields, "deletedDishIds"]);
        if (!money) changes = without(changes, eventActivityFields.payments);
        if (entry.action === "create") changes = Object.fromEntries(Object.entries(changes).filter(([key]) => key === "status"));
        else if (changedStatusAt.has(entry.createdAt.getTime())) changes = without(changes, ["status"]);
        // The list of salespeople covers the lead one.
        if (changes.salespeople) changes = without(changes, ["assignedSalespersonId"]);
        if (entry.action === "update" && !Object.keys(changes).length) return [];
        return [{ ...shared, kind: eventKind(entry.changes), subject: "", amountCents: null, changes }];
      }
      const file = files.get(entry.id);
      if (file) return [{ ...shared, kind: "files", subject: "", amountCents: null, file, changes: {} }];
      const { subject, amountCents } = names.about(entry);
      return [{ ...shared, kind: kindOfEntity[entity], subject, amountCents,
        changes: entry.action === "update" ? names.readable(entry) : {} }];
    });
  });
}

// What the entries' rows are called, and their changes with ids read as names.
async function namesOf(db: DbLike, entries: AuditRow[]) {
  const idsOf = (entity: ActivityEntity) => [...new Set(entries.filter((entry) => entry.entityType === entity).map((entry) => entry.entityId))];
  const people = entries.flatMap((entry) => ["assigneeId", "assigneeIds"].flatMap((key) =>
    [entry.changes[key]?.before, entry.changes[key]?.after].flat().filter((value): value is string => typeof value === "string" && value !== "")));
  const none = <T>(): T[] => [];
  const dishIds = idsOf("kitchen_menu_line");
  const [dishes, made, slots, shifts, timeline, paid, scheduled, users_] = await Promise.all([
    dishIds.length ? db.select({ id: kitchenMenuLines.id, name: recipes.name }).from(kitchenMenuLines)
      .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId)).where(inArray(kitchenMenuLines.id, dishIds)) : none<{ id: string; name: string }>(),
    // A dish deleted for good keeps the name it was added under.
    dishIds.length ? db.select({ id: auditLog.entityId, changes: auditLog.changes }).from(auditLog)
      .where(and(eq(auditLog.entityType, "kitchen_menu_line"), eq(auditLog.action, "create"), inArray(auditLog.entityId, dishIds)))
      .orderBy(desc(auditLog.createdAt)) : none<{ id: string; changes: AuditChanges }>(),
    idsOf("event_staff_slot").length ? db.select({ id: eventStaffSlots.id, position: eventStaffSlots.position }).from(eventStaffSlots)
      .where(inArray(eventStaffSlots.id, idsOf("event_staff_slot"))) : none<{ id: string; position: string }>(),
    idsOf("event_shift").length ? db.select({ id: eventShifts.id, kind: eventShifts.kind }).from(eventShifts)
      .where(inArray(eventShifts.id, idsOf("event_shift"))) : none<{ id: string; kind: string }>(),
    idsOf("event_timeline_entry").length ? db.select({ id: eventTimelineEntries.id, activity: eventTimelineEntries.activity }).from(eventTimelineEntries)
      .where(inArray(eventTimelineEntries.id, idsOf("event_timeline_entry"))) : none<{ id: string; activity: string }>(),
    idsOf("payment").length ? db.select({ id: payments.id, amountCents: payments.amountCents }).from(payments)
      .where(inArray(payments.id, idsOf("payment"))) : none<{ id: string; amountCents: number }>(),
    idsOf("payment_schedule_item").length ? db.select({ id: paymentScheduleItems.id, label: paymentScheduleItems.label, kind: paymentScheduleItems.kind, amountCents: paymentScheduleItems.amountCents })
      .from(paymentScheduleItems).where(inArray(paymentScheduleItems.id, idsOf("payment_schedule_item"))) : none<{ id: string; label: string; kind: string; amountCents: number }>(),
    people.length ? db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, [...new Set(people)]))
      : none<{ id: string; name: string | null; email: string }>(),
  ]);
  const dish = indexBy(dishes, (row) => row.id);
  const madeAs = indexBy(made, (row) => row.id);
  const slot = indexBy(slots, (row) => row.id);
  const shift = indexBy(shifts, (row) => row.id);
  const planned = indexBy(timeline, (row) => row.id);
  const payment = indexBy(paid, (row) => row.id);
  const item = indexBy(scheduled, (row) => row.id);
  const person = new Map(users_.map((row) => [row.id, row.name || row.email]));
  const nameOf = (value: unknown) => (typeof value === "string" ? person.get(value) ?? null : null);

  return {
    about(entry: AuditRow): { subject: string; amountCents: number | null } {
      switch (entry.entityType as ActivityEntity) {
        case "kitchen_menu_line":
          return { subject: dish.get(entry.entityId)?.name ?? String(madeAs.get(entry.entityId)?.changes.recipe?.after ?? ""), amountCents: null };
        case "event_staff_slot":
          return { subject: slot.get(entry.entityId)?.position ?? "", amountCents: null };
        case "event_shift":
          return { subject: shift.get(entry.entityId)?.kind ?? "", amountCents: null };
        case "event_timeline_entry":
          return { subject: planned.get(entry.entityId)?.activity ?? "", amountCents: null };
        case "payment":
          return { subject: "", amountCents: payment.get(entry.entityId)?.amountCents ?? null };
        case "payment_schedule_item": {
          const found = item.get(entry.entityId);
          return { subject: found?.label || found?.kind || "", amountCents: found?.amountCents ?? null };
        }
        case "event":
        case "kitchen_beo": // its changes name what they are of
        case "attachment": // its file says it all
        default:
          return { subject: "", amountCents: null };
      }
    },
    readable(entry: AuditRow): AuditChanges {
      const { assigneeId, personName, assigneeIds, who, whoUserId, whoRole, whoVendorId, ...changes } = entry.changes;
      // Who a timeline entry names is kept in four fields: one change, said
      // without its values.
      const named = who ?? whoUserId ?? whoRole ?? whoVendorId;
      if (named) changes.who = named;
      // The role's person, whether a staff member or a typed name.
      if (assigneeId || personName)
        changes.person = {
          before: nameOf(assigneeId?.before) ?? (personName?.before || null),
          after: nameOf(assigneeId?.after) ?? (personName?.after || null),
        };
      if (assigneeIds) {
        const list = (value: unknown) => (Array.isArray(value) ? value.flatMap((id) => nameOf(id) ?? []) : []);
        changes.people = { before: list(assigneeIds.before), after: list(assigneeIds.after) };
      }
      return without(changes, ["eventId", "shiftId", "proposalId", "sourceKey"]);
    },
  };
}
